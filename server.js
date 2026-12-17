// Portal de Pedidos — lets human collaborators send task requests to Yoda
// without a Paperclip login. Zero dependencies (Node 18+).
//
// The Paperclip API key never leaves this server. Collaborators authenticate
// with a shared access code, and each request gets a private tracking token
// so people only see the requests they created.

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { clientIp, parseTrustProxy } = require("./lib/client-ip");

loadDotEnv(path.join(__dirname, ".env"));

const config = {
  port: Number(process.env.PORT || 3200),
  paperclipUrl: (process.env.PAPERCLIP_URL || "http://localhost:3100").replace(/\/+$/, "").replace(/\/api$/, ""),
  apiKey: process.env.PAPERCLIP_PORTAL_API_KEY || "",
  companyId: process.env.PAPERCLIP_COMPANY_ID || "",
  yodaAgentId: process.env.YODA_AGENT_ID || "",
  projectId: process.env.PAPERCLIP_PROJECT_ID || "",
  accessCode: process.env.PORTAL_ACCESS_CODE || "",
  // Portal do PO (briefings)
  publicUrl: (process.env.PORTAL_PUBLIC_URL || `http://localhost:${Number(process.env.PORT || 3200)}`).replace(/\/+$/, ""),
  poEmail: (process.env.PO_EMAIL || "patrick.ueda@indico.net.br").trim().toLowerCase(),
  poName: process.env.PO_NAME || "Patrick Ueda",
  allowedDomains: (process.env.ALLOWED_EMAIL_DOMAINS || "indico.net.br").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean),
  briefingProjectId: process.env.PAPERCLIP_BRIEFING_PROJECT_ID || "",
  syncIntervalMs: Number(process.env.BRIEFING_SYNC_INTERVAL_MS || 300000),
  mailNotifyAuthor: process.env.MAIL_NOTIFY_AUTHOR === "true",
  // Análise pelo Gemini (opcional): sem a chave a análise fica escondida e as rotas respondem 503.
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiBaseUrl: process.env.GEMINI_BASE_URL || "",
  iaModel: process.env.IA_MODEL || "gemini-2.5-pro",
  iaLimiteHora: Number(process.env.IA_LIMITE_HORA || 20),
  // Cópia dos briefings no Google Drive: conta de serviço (JSON ou arquivo) + pasta de destino. Só no servidor.
  googleServiceAccountJson: process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "",
  googleServiceAccountFile: process.env.GOOGLE_SERVICE_ACCOUNT_FILE || "",
  googleDriveFolderId: process.env.GOOGLE_DRIVE_FOLDER_ID || "",
  googleDriveApiBase: process.env.GOOGLE_DRIVE_API_BASE || "", // só para testes (Drive simulado)
  googleTokenUrl: process.env.GOOGLE_TOKEN_URL || "", // só para testes
  driveRetryIntervalMs: Number(process.env.DRIVE_RETRY_INTERVAL_MS || 300000),
  writeLimit: Number(process.env.BRIEFING_WRITE_LIMIT || 120),
  authLinkLimit: Number(process.env.AUTH_LINK_LIMIT || 5),
  // Ligar só com proxy reverso/tunnel na frente: os limites passam a usar o IP real do cliente.
  // Valores: true/N (N proxies que acrescentam ao X-Forwarded-For) ou cloudflare.
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  smtp: {
    host: process.env.SMTP_HOST || "",
    port: Number(process.env.SMTP_PORT || 465),
    user: process.env.SMTP_USER || "",
    pass: process.env.SMTP_PASS || "",
    from: process.env.MAIL_FROM || "",
    timeoutMs: Number(process.env.SMTP_TIMEOUT_MS || 10000),
  },
};

const missing = ["apiKey", "companyId", "yodaAgentId", "accessCode"].filter((k) => !config[k]);
if (missing.length) {
  console.error(`Configuração incompleta: ${missing.join(", ")}. Veja .env.example.`);
  process.exit(1);
}

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "requests.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const PRIORITIES = new Set(["low", "medium", "high", "critical"]);
const STATUS_LABELS = {
  backlog: "Na fila",
  todo: "Recebido",
  in_progress: "Em andamento",
  in_review: "Em revisão",
  blocked: "Aguardando informação",
  done: "Concluído",
  cancelled: "Cancelado",
};

// ---------- storage ----------

function loadStore() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    return { requests: {} };
  }
}

function saveStore(store) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

function safeEqual(a, b) {
  const ha = Buffer.from(sha256(String(a)));
  const hb = Buffer.from(sha256(String(b)));
  return crypto.timingSafeEqual(ha, hb);
}

// ---------- Paperclip client ----------

async function paperclip(method, apiPath, body) {
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  let res;
  try {
    res = await fetch(`${config.paperclipUrl}/api${apiPath}`, {
      method,
      signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        ...(body && !isForm ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
    });
  } catch (err) {
    // Invalid key characters or Paperclip offline.
    console.error(`Paperclip ${method} ${apiPath} falhou: ${err.message}`);
    throw new HttpError(502, "O Paperclip não respondeu como esperado. Tente novamente em instantes.");
  }
  const text = await res.text();
  if (!res.ok) {
    console.error(`Paperclip ${method} ${apiPath} -> ${res.status}: ${text.slice(0, 500)}`);
    throw new HttpError(502, "O Paperclip não respondeu como esperado. Tente novamente em instantes.");
  }
  return text ? JSON.parse(text) : null;
}

// Binary download from Paperclip (used for deliverables). Only called with validated IDs.
async function paperclipRaw(method, apiPath) {
  let res;
  try {
    res = await fetch(`${config.paperclipUrl}/api${apiPath}`, { method, headers: { Authorization: `Bearer ${config.apiKey}` }, signal: AbortSignal.timeout(30000) });
  } catch (err) {
    console.error(`Paperclip ${method} ${apiPath} falhou: ${err.message}`);
    throw new HttpError(502, "O Paperclip não respondeu como esperado. Tente novamente em instantes.");
  }
  if (!res.ok) {
    console.error(`Paperclip ${method} ${apiPath} -> ${res.status}`);
    throw new HttpError(res.status === 404 ? 404 : 502, res.status === 404 ? "Entrega não encontrada." : "O Paperclip não respondeu como esperado. Tente novamente em instantes.");
  }
  return res;
}

// ---------- HTTP helpers ----------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw new HttpError(413, "Pedido grande demais.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "JSON inválido.");
  }
}

function requireAccess(req) {
  const code = req.headers["x-portal-code"];
  if (!code || !safeEqual(code, config.accessCode)) {
    throw new HttpError(401, "Código de acesso inválido.");
  }
}

function text(value, field, max, required = true) {
  const v = typeof value === "string" ? value.trim() : "";
  if (required && !v) throw new HttpError(400, `Preencha o campo "${field}".`);
  if (v.length > max) throw new HttpError(400, `O campo "${field}" passou de ${max} caracteres.`);
  return v;
}

// Naive in-memory rate limit: 20 writes per IP per 10 minutes.
const hits = new Map();
function rateLimit(req) {
  const ip = clientIp(req, config.trustProxy);
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (recent.length >= 20) throw new HttpError(429, "Muitos envios seguidos. Aguarde alguns minutos.");
  recent.push(now);
  hits.set(ip, recent);
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, times] of hits) if (!times.some((t) => now - t < 10 * 60 * 1000)) hits.delete(ip);
}, 10 * 60 * 1000).unref();

function findRequest(id, token) {
  const entry = loadStore().requests[id];
  if (!entry || !token || !safeEqual(sha256(token), entry.tokenHash)) {
    throw new HttpError(404, "Pedido não encontrado.");
  }
  return entry;
}

// ---------- handlers ----------

async function createRequest(req, res) {
  requireAccess(req);
  rateLimit(req);
  const body = await readJson(req);
  const name = text(body.name, "Seu nome", 120);
  const email = text(body.email, "E-mail", 200, false);
  const title = text(body.title, "Título", 200);
  const description = text(body.description, "Descrição", 10000);
  const priority = PRIORITIES.has(body.priority) ? body.priority : "medium";

  const issue = await paperclip("POST", `/companies/${config.companyId}/issues`, {
    title,
    description: [
      description,
      "",
      "---",
      `Pedido enviado pelo Portal de Pedidos por **${name}**${email ? ` (${email})` : ""}.`,
      "Responda nos comentários desta tarefa — a pessoa acompanha as respostas pelo portal.",
    ].join("\n"),
    assigneeAgentId: config.yodaAgentId,
    status: "todo",
    priority,
    ...(config.projectId ? { projectId: config.projectId } : {}),
  });

  const token = crypto.randomBytes(24).toString("base64url");
  const store = loadStore();
  store.requests[issue.id] = {
    tokenHash: sha256(token),
    identifier: issue.identifier,
    name,
    email,
    createdAt: new Date().toISOString(),
  };
  saveStore(store);

  sendJson(res, 201, { id: issue.id, identifier: issue.identifier, title: issue.title, token });
}

async function getRequest(req, res, id, url) {
  requireAccess(req);
  const entry = findRequest(id, url.searchParams.get("token"));
  const [issue, comments, waiting] = await Promise.all([
    paperclip("GET", `/issues/${id}`),
    paperclip("GET", `/issues/${id}/comments`),
    perguntas.waitingCount(id),
  ]);

  const visible = (Array.isArray(comments) ? comments : [])
    .filter((c) => !c.deleted && c.authorType !== "system" && c.body)
    .map((c) => {
      const fromPortal = typeof c.body === "string" && c.body.startsWith("**[Portal]");
      return {
        author: fromPortal ? entry.name : c.authorAgentId === config.yodaAgentId ? "Yoda" : "Equipe",
        mine: fromPortal,
        body: fromPortal ? c.body.replace(/^\*\*\[Portal\][^*]*\*\*\s*/, "") : c.body,
        createdAt: c.createdAt,
      };
    })
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  sendJson(res, 200, {
    id,
    identifier: issue.identifier,
    title: issue.title,
    status: issue.status,
    statusLabel: STATUS_LABELS[issue.status] || issue.status,
    priority: issue.priority,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
    waitingCount: waiting,
    comments: visible,
  });
}

async function addComment(req, res, id, url) {
  requireAccess(req);
  rateLimit(req);
  const entry = findRequest(id, url.searchParams.get("token"));
  const body = await readJson(req);
  const message = text(body.message, "Mensagem", 10000);
  await paperclip("POST", `/issues/${id}/comments`, {
    body: `**[Portal] ${entry.name} escreveu:**\n\n${message}`,
  });
  sendJson(res, 201, { ok: true });
}

const PAGES = { "/briefing": "briefing.html", "/po": "po.html", "/meus-briefings": "meus-briefings.html" };

function serveStatic(res, urlPath) {
  const file = urlPath === "/" ? "index.html" : PAGES[urlPath] || urlPath.slice(1);
  const full = path.join(PUBLIC_DIR, file);
  if (!full.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Não encontrado");
  }
  const types = { ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ttf": "font/ttf" };
  const download = path.extname(full) === ".xlsx" ? { "Content-Disposition": 'attachment; filename="Modelo - Campos do formulario (LP).xlsx"' } : {};
  res.writeHead(200, {
    ...download,
    "Content-Type": `${types[path.extname(full)] || "application/octet-stream"}${[".png", ".ttf", ".xlsx"].includes(path.extname(full)) ? "" : "; charset=utf-8"}`,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  });
  fs.createReadStream(full).pipe(res);
}

const entregas = require("./entregas").create({
  paperclip, paperclipRaw, HttpError, sendJson, requireAccess, rateLimit, findRequest, loadStore, saveStore, config,
});

const perguntas = require("./perguntas").create({
  paperclip, HttpError, sendJson, requireAccess, rateLimit, findRequest, loadStore, saveStore, config, readJson,
});

// ---------- Portal do PO (briefings) ----------

const portalStore = require("./lib/store").create(DATA_DIR);
const portalMailer = require("./lib/mailer").create({ config, dir: DATA_DIR });
const portalAuth = require("./lib/auth").create({ store: portalStore, mailer: portalMailer, config, HttpError });
const briefingViews = require("./lib/briefing-views");
const briefingProjetos = JSON.parse(fs.readFileSync(path.join(__dirname, "config", "briefing-projetos.json"), "utf8"));
const yoda = require("./lib/yoda").create({
  store: portalStore,
  paperclip,
  config,
  buildDoc: briefingViews.renderDocMarkdown,
  filePath: (bid, aid) => path.join(DATA_DIR, "briefing-files", bid, aid),
});
const ia = require("./lib/ia").create({ config, HttpError });
const drive = require("./lib/drive").create({
  store: portalStore, config, buildDoc: briefingViews.renderDocRedigido, filePath: (bid, aid) => path.join(DATA_DIR, "briefing-files", bid, aid),
});
const briefings = require("./lib/briefings").create({ store: portalStore, auth: portalAuth, mailer: portalMailer, yoda, config, HttpError, sendJson, projetos: briefingProjetos, ia, drive });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://portal.local");
  try {
    if (await briefings.handle(req, res, url)) return;
    if (req.method === "POST" && url.pathname === "/api/session") {
      requireAccess(req);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/requests") return await createRequest(req, res);
    const match = url.pathname.match(/^\/api\/requests\/([0-9a-f-]{36})(\/comments)?$/i);
    if (match && req.method === "GET" && !match[2]) return await getRequest(req, res, match[1], url);
    if (match && req.method === "POST" && match[2]) return await addComment(req, res, match[1], url);
    const qm = url.pathname.match(/^\/api\/requests\/([0-9a-f-]{36})\/perguntas(?:\/([0-9a-f-]{36})\/responder)?$/i);
    if (qm) {
      if (!qm[2] && req.method === "GET") return await perguntas.list(req, res, qm[1], url);
      if (qm[2] && req.method === "POST") return await perguntas.answer(req, res, qm[1], qm[2], url);
    }
    const dm = url.pathname.match(/^\/api\/requests\/([0-9a-f-]{36})\/(entregas|anexos)(?:\/(file|doc)\/([A-Za-z0-9_-]{1,64}|[0-9a-f-]{36}))?$/i);
    if (dm) {
      if (dm[2] === "entregas" && !dm[3] && req.method === "GET") return await entregas.list(req, res, dm[1], url);
      if (dm[2] === "entregas" && dm[3] && req.method === "GET") return await entregas.fetchItem(req, res, dm[1], dm[3], dm[4], url);
      if (dm[2] === "anexos" && !dm[3] && req.method === "POST") return await entregas.upload(req, res, dm[1], url);
    }
    if (url.pathname.startsWith("/api/")) throw new HttpError(404, "Rota não encontrada.");
    if (req.method === "GET") return serveStatic(res, url.pathname);
    throw new HttpError(405, "Método não permitido.");
  } catch (err) {
    if (!(err instanceof HttpError)) console.error(err);
    sendJson(res, err.status || 500, { error: err instanceof HttpError ? err.message : "Erro interno." });
  }
});

server.listen(config.port, () => {
  console.log(`Portal de Pedidos rodando em http://localhost:${config.port}`);
  yoda.startPolling();
  drive.startRetrying();
  if (!drive.enabled) console.warn("Google Drive não configurado: as cópias dos briefings ficam pendentes até definir GOOGLE_DRIVE_FOLDER_ID e a conta de serviço.");
});

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
