// Indico Hub — a plataforma interna da Indico: um login (e-mail e senha, por convite do admin),
// um lobby em que cada pessoa escolhe a ferramenta que vai usar e acompanha as demandas
// atribuídas a ela, e uma área de administração em que o admin define quem acessa o quê.
//
// Ferramentas de hoje (lib/ferramentas.js): Indico Briefing (/briefing), Pedidos ao Yoda
// (/pedidos) e Portal do PO (/po). Zero dependências de produção além do nodemailer opcional.
//
// A chave do Paperclip e a chave do disparador de e-mail nunca saem deste servidor.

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
  // Chave de board (de pessoa) do Paperclip. O Paperclip exige que escritas feitas com chave de AGENTE venham de
  // uma "run" ativa do agente, e o Hub não roda como agente: sem esta chave, comentários e respostas às perguntas
  // do Yoda voltam 403/422. Com ela, essas escritas saem em nome do board; criar tarefas segue com a chave do agente.
  boardApiKey: process.env.PAPERCLIP_BOARD_API_KEY || "",
  companyId: process.env.PAPERCLIP_COMPANY_ID || "",
  yodaAgentId: process.env.YODA_AGENT_ID || "",
  projectId: process.env.PAPERCLIP_PROJECT_ID || "",
  // Indico Hub
  publicUrl: (process.env.PORTAL_PUBLIC_URL || `http://localhost:${Number(process.env.PORT || 3200)}`).replace(/\/+$/, ""),
  hubAdminEmail: (process.env.HUB_ADMIN_EMAIL || "").trim().toLowerCase(),
  hubAdminName: process.env.HUB_ADMIN_NAME || "",
  // Opcional: quem é o PO. Se definido, a pessoa ganha a ferramenta "po" na subida (o admin também pode dar pelo /admin).
  poEmail: (process.env.PO_EMAIL || "").trim().toLowerCase(),
  poName: process.env.PO_NAME || "",
  authLimit: Number(process.env.AUTH_LIMIT || process.env.AUTH_LINK_LIMIT || 10),
  // Briefings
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
  // Ligar só com proxy reverso/tunnel na frente: os limites passam a usar o IP real do cliente.
  // Valores: true/N (N proxies que acrescentam ao X-Forwarded-For) ou cloudflare.
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  // E-mail: o disparador Indico vence; depois SMTP; sem nada, modo simulado (data/outbox.jsonl).
  disparador: {
    url: process.env.DISPARADOR_URL || require("./lib/disparador").DEFAULT_URL,
    apiKey: process.env.DISPARADOR_API_KEY || "",
    auth: process.env.DISPARADOR_AUTH || "bearer",
    from: process.env.DISPARADOR_FROM || "",
    timeoutMs: Number(process.env.DISPARADOR_TIMEOUT_MS || 10000),
  },
  smtp: {
    host: process.env.SMTP_HOST || "",
    port: Number(process.env.SMTP_PORT || 465),
    user: process.env.SMTP_USER || "",
    pass: process.env.SMTP_PASS || "",
    from: process.env.MAIL_FROM || "",
    timeoutMs: Number(process.env.SMTP_TIMEOUT_MS || 10000),
  },
};

// O Hub sobe mesmo sem o Paperclip: login, convites e administração não dependem dele. Só as
// chamadas ao Paperclip (Pedidos ao Yoda, tarefas dos briefings) respondem 503 até a configuração entrar.
const missing = ["apiKey", "companyId", "yodaAgentId"].filter((k) => !config[k]);
const paperclipConfigurado = missing.length === 0;
if (!paperclipConfigurado) {
  console.warn(`Paperclip não configurado (falta ${missing.join(", ")}; veja .env.example): Pedidos ao Yoda e tarefas dos briefings ficam indisponíveis até isso entrar no .env.`);
}
if (process.env.PORTAL_ACCESS_CODE) console.warn("PORTAL_ACCESS_CODE não é mais usado: os Pedidos ao Yoda agora exigem login no Indico Hub.");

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

// ---------- storage (pedidos ao Yoda) ----------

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

// Escritas em nome de uma pessoa (comentários e respostas/decisões nos cards de uma tarefa) usam a chave de board
// quando ela existe; o resto (criar tarefa, anexos, leituras) usa a chave do agente Portal de Pedidos.
const ESCRITA_DE_PESSOA = /^\/issues\/[0-9a-f-]{36}\/(comments|interactions\/[0-9a-f-]{36}\/(respond|accept|reject))$/i;
function chavePara(method, apiPath) {
  return config.boardApiKey && method !== "GET" && ESCRITA_DE_PESSOA.test(apiPath) ? config.boardApiKey : config.apiKey;
}

async function paperclip(method, apiPath, body) {
  if (!paperclipConfigurado) throw new HttpError(503, "O Paperclip ainda não está configurado neste Hub. Avise a administração.");
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  let res;
  try {
    res = await fetch(`${config.paperclipUrl}/api${apiPath}`, {
      method,
      signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: `Bearer ${chavePara(method, apiPath)}`,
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
    // 401/403: a chave do Hub foi recusada. Isso não se resolve tentando de novo, e a tela precisa dizer isso.
    if (res.status === 401) throw new HttpError(502, "O Paperclip recusou a chave deste Hub. A administração precisa gerar uma chave nova e atualizá-la no servidor.");
    if (res.status === 403 || res.status === 422) {
      let code = ""; try { code = JSON.parse(text).code || ""; } catch { /* corpo sem JSON */ }
      if (/run/i.test(code) || /run/i.test(text)) throw new HttpError(502, "O Paperclip só aceita esta ação em nome de uma pessoa. A administração precisa configurar a chave de board do Paperclip no servidor (PAPERCLIP_BOARD_API_KEY).");
      if (res.status === 403) throw new HttpError(502, "O Paperclip não permitiu esta ação para a chave deste Hub.");
    }
    throw new HttpError(502, "O Paperclip não respondeu como esperado. Tente novamente em instantes.");
  }
  if (!text) return null;
  try { return JSON.parse(text); } catch {
    // 200 com corpo que não é JSON (ex.: página HTML): antes isso estourava sem deixar rastro no log.
    console.error(`Paperclip ${method} ${apiPath} -> ${res.status} com corpo inesperado: ${text.slice(0, 200).replace(/\s+/g, " ")}`);
    throw new HttpError(502, "O Paperclip não respondeu como esperado. Tente novamente em instantes.");
  }
}

// Binary download from Paperclip (used for deliverables). Only called with validated IDs.
async function paperclipRaw(method, apiPath) {
  if (!paperclipConfigurado) throw new HttpError(503, "O Paperclip ainda não está configurado neste Hub. Avise a administração.");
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
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("shape");
    return v;
  } catch {
    throw new HttpError(400, "JSON inválido.");
  }
}

// ---------- Indico Hub: usuários, sessões, ferramentas ----------

const portalStore = require("./lib/store").create(DATA_DIR);
const portalMailer = require("./lib/mailer").create({ config, dir: DATA_DIR });
const hubAuth = require("./lib/auth").create({ store: portalStore, config, HttpError });
const usuarios = require("./lib/usuarios").create({ store: portalStore, auth: hubAuth, mailer: portalMailer, config, HttpError, sendJson, readJson });

// Pedidos ao Yoda: sessão do Hub com a ferramenta "pedidos"; toda escrita passa pela checagem de
// Origin (CSRF), com Content-Type JSON ou octet-stream (upload).
function requireAccess(req) {
  const session = hubAuth.requireTool(req, "pedidos");
  if (req.method !== "GET") {
    const ct = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    hubAuth.checkWrite(req, { upload: ct === "application/octet-stream" });
  }
  return session;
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

// Um pedido é de quem o criou: entra quem está na sessão dona do pedido OU quem tem o token
// privado (links antigos / "Meus pedidos" guardados no navegador).
function findRequest(id, token, req) {
  const entry = loadStore().requests[id];
  if (!entry) throw new HttpError(404, "Pedido não encontrado.");
  if (token && safeEqual(sha256(token), entry.tokenHash)) return entry;
  const session = req ? hubAuth.sessionFrom(req) : null;
  if (session && entry.usuarioId && entry.usuarioId === session.id) return entry;
  throw new HttpError(404, "Pedido não encontrado.");
}

// ---------- handlers (pedidos ao Yoda) ----------

async function createRequest(req, res) {
  const session = requireAccess(req);
  rateLimit(req);
  const body = await readJson(req);
  const name = text(body.name, "Seu nome", 120, false) || session.nome;
  const email = text(body.email, "E-mail", 200, false) || session.email;
  const title = text(body.title, "Título", 200);
  const description = text(body.description, "Descrição", 10000);
  const priority = PRIORITIES.has(body.priority) ? body.priority : "medium";

  const issue = await paperclip("POST", `/companies/${config.companyId}/issues`, {
    title,
    description: [
      description,
      "",
      "---",
      `Pedido enviado pelo Indico Hub por **${name}**${email ? ` (${email})` : ""}.`,
      "Responda nos comentários desta tarefa — a pessoa acompanha as respostas pelo Hub.",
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
    title: issue.title,
    priority,
    name,
    email,
    usuarioId: session.id,
    createdAt: new Date().toISOString(),
  };
  saveStore(store);

  sendJson(res, 201, { id: issue.id, identifier: issue.identifier, title: issue.title, token });
}

// Pedidos feitos pela pessoa da sessão (em qualquer navegador).
function listMyRequests(req, res) {
  const session = requireAccess(req);
  const items = Object.entries(loadStore().requests)
    .filter(([, r]) => r.usuarioId === session.id)
    .map(([id, r]) => ({ id, identifier: r.identifier, title: r.title || r.identifier, priority: r.priority || null, createdAt: r.createdAt }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  // Briefings desta pessoa que o PO direcionou ao Yoda: viram tarefa dele no Paperclip, então também
  // são "pedidos ao Yoda" e aparecem na mesma lista (o acompanhamento detalhado fica em Meus envios).
  const { ANDAMENTO_LABEL } = require("./lib/briefing-views");
  const briefings = Object.values(portalStore.load().briefings || {})
    .filter((b) => b.autor && b.autor.email === session.email && b.estado === "aprovado" && b.direcionamento?.responsavel?.tipo === "yoda")
    .map((b) => ({
      id: b.id, protocolo: b.protocolo, titulo: b.titulo, identifier: b.paperclip?.identifier || null,
      andamento: b.andamento || "a_fazer", andamentoLabel: ANDAMENTO_LABEL[b.andamento] || "A fazer",
      erro: b.paperclip?.erro || null, inicio: b.direcionamento.inicio || null, prazo: b.direcionamento.prazo || null,
    }))
    .sort((a, b) => String(b.prazo).localeCompare(String(a.prazo)));
  sendJson(res, 200, { items, briefings });
}

async function getRequest(req, res, id, url) {
  requireAccess(req);
  const entry = findRequest(id, url.searchParams.get("token"), req);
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
  const entry = findRequest(id, url.searchParams.get("token"), req);
  const body = await readJson(req);
  const message = text(body.message, "Mensagem", 10000);
  await paperclip("POST", `/issues/${id}/comments`, {
    body: `**[Portal] ${entry.name} escreveu:**\n\n${message}`,
  });
  sendJson(res, 201, { ok: true });
}

// Páginas do Hub (lobby, entrada, convite, redefinição e admin) e das ferramentas.
const PAGES = {
  "/": "hub.html", "/entrar": "hub.html", "/convite": "hub.html", "/redefinir": "hub.html", "/esqueci": "hub.html",
  "/admin": "admin.html",
  "/pedidos": "pedidos.html",
  "/briefing": "briefing.html", "/po": "po.html", "/meus-briefings": "meus-briefings.html",
};

function serveStatic(res, urlPath) {
  const file = PAGES[urlPath] || urlPath.slice(1);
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

// ---------- Indico Briefing / Portal do PO ----------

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
const briefings = require("./lib/briefings").create({ store: portalStore, auth: hubAuth, mailer: portalMailer, yoda, config, HttpError, sendJson, projetos: briefingProjetos, ia, drive });

const hub = require("./lib/hub").create({
  store: portalStore, auth: hubAuth, usuarios, mailer: portalMailer, config, HttpError, sendJson, readJson,
  recursos: () => ({ ia: Boolean(ia && ia.enabled), drive: Boolean(drive && drive.enabled), email: portalMailer.modo }),
  requestsStore: loadStore,
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://portal.local");
  try {
    if (await hub.handle(req, res, url)) return;
    if (await usuarios.handle(req, res, url)) return;
    if (await briefings.handle(req, res, url)) return;
    if (req.method === "GET" && url.pathname === "/api/requests/meus") return listMyRequests(req, res);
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
    if (req.method === "GET" && url.pathname === "/equipes.js") { res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" }); return res.end(require("./lib/equipes").script()); }
    if (req.method === "GET") return serveStatic(res, url.pathname);
    throw new HttpError(405, "Método não permitido.");
  } catch (err) {
    if (!(err instanceof HttpError)) console.error(err);
    sendJson(res, err.status || 500, { error: err instanceof HttpError ? err.message : "Erro interno." });
  }
});

server.listen(config.port, async () => {
  console.log(`Indico Hub rodando em http://localhost:${config.port}`);
  console.log(`E-mail: ${portalMailer.modo === "disparador" ? "disparador Indico" : portalMailer.modo === "smtp" ? "SMTP" : "modo simulado (data/outbox.jsonl)"}.`);
  if (config.disparador.apiKey && !config.disparador.from) console.warn("DISPARADOR_API_KEY está definida, mas DISPARADOR_FROM não: a API exige remetente, então os e-mails continuam em modo simulado.");
  try { await usuarios.bootstrap(); } catch (err) { console.error(`Bootstrap do admin falhou: ${err.message}`); }
  if (!config.hubAdminEmail && !Object.values(portalStore.load().usuarios).some((u) => u.papel === "admin")) {
    console.warn("Nenhum administrador: defina HUB_ADMIN_EMAIL no .env para criar o primeiro acesso.");
  }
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
