/*
 * Login sem senha (link mágico por e-mail), sessão por cookie e papéis.
 *
 * - O link vale 15 min, funciona uma vez e é guardado só como sha256. A resposta de /api/auth/link
 *   é sempre a mesma, para ninguém descobrir quais e-mails existem.
 * - A sessão é um cookie HttpOnly + SameSite=Lax (Secure quando a URL pública é https), guardada
 *   como sha256, com validade de 7 dias.
 * - Papéis são calculados a cada requisição, nunca guardados no cliente:
 *     po          = e-mail igual a PO_EMAIL
 *     funcionario = e-mail de um funcionário ativo
 *     autor       = qualquer sessão válida
 * - CSRF: toda escrita com cookie exige o cabeçalho Origin igual à URL pública do portal.
 */

const crypto = require("node:crypto");
const emails = require("./emails");
const { clientIp } = require("./client-ip");

const LINK_TTL_MS = 15 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE = "portal_sess";
const NEXT_ALLOWED = new Set(["/briefing", "/po", "/meus-briefings"]);
const EMAIL_RE = /^[^\s@,;<>"']+@[^\s@,;<>"']+\.[^\s@,;<>"']+$/;

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

function normalizeEmail(value) {
  const e = typeof value === "string" ? value.trim().toLowerCase() : "";
  return e.length <= 200 && EMAIL_RE.test(e) ? e : "";
}

function prettyName(email) {
  return email.split("@")[0].split(/[._-]+/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join(" ");
}

function create({ store, mailer, config, HttpError }) {
  const secure = config.publicUrl.startsWith("https:");
  const origins = new Set([new URL(config.publicUrl).origin]);
  if (!secure) {
    origins.add(`http://localhost:${config.port}`);
    origins.add(`http://127.0.0.1:${config.port}`);
  }

  // ---- limite de pedidos de link: 5 a cada 15 min, por IP e por e-mail ----
  const attempts = new Map();
  function limited(key) {
    const now = Date.now();
    const recent = (attempts.get(key) || []).filter((t) => now - t < LINK_TTL_MS);
    if (recent.length >= (config.authLinkLimit || 5)) { attempts.set(key, recent); return true; }
    recent.push(now);
    attempts.set(key, recent);
    return false;
  }

  function allowedToLogin(db, email) {
    if (email === config.poEmail) return true;
    const domain = email.split("@")[1];
    if (config.allowedDomains.includes(domain)) return true;
    return Object.values(db.funcionarios).some((f) => f.ativo && f.email === email);
  }

  function safeNext(next) {
    if (typeof next !== "string") return "/briefing";
    const [pathPart] = next.split(/[?#]/);
    return NEXT_ALLOWED.has(pathPart) ? pathPart : "/briefing";
  }

  async function requestLink(req, body) {
    const email = normalizeEmail(body && body.email);
    const ip = clientIp(req, config.trustProxy);
    // O limite por e-mail é por IP+e-mail: assim ninguém trava o login do PO pedindo links em nome dele.
    if (limited(`ip:${ip}`) || (email && limited(`ipem:${ip}|${email}`))) throw new HttpError(429, "Muitos pedidos de link. Aguarde alguns minutos.");
    if (!email) throw new HttpError(400, "Informe um e-mail válido.");
    const db = store.load();
    if (allowedToLogin(db, email)) {
      const token = crypto.randomBytes(32).toString("base64url");
      store.mutate((d) => {
        d.linksLogin[sha256(token)] = { email, expiraEm: new Date(Date.now() + LINK_TTL_MS).toISOString(), next: safeNext(body.next) };
      });
      const link = `${config.publicUrl}/auth/entrar?t=${token}`;
      const mail = emails.loginMail(link);
      const sent = await mailer.send({ to: email, ...mail });
      if (!sent.ok) console.error("Link de login não enviado.");
    }
    return { ok: true, message: "Se o e-mail puder entrar, você vai receber um link em instantes." };
  }

  // Consome o link; devolve { cookie, next } ou null.
  function consumeLink(token) {
    if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
    const hash = sha256(token);
    return store.mutate((db) => {
      const link = db.linksLogin[hash];
      if (!link) return null;
      delete db.linksLogin[hash];
      if (new Date(link.expiraEm) < new Date()) return null;
      const sess = crypto.randomBytes(32).toString("base64url");
      db.sessoes[sha256(sess)] = { email: link.email, expiraEm: new Date(Date.now() + SESSION_TTL_MS).toISOString() };
      return { cookie: cookieHeader(sess, SESSION_TTL_MS / 1000), next: link.next || "/briefing" };
    });
  }

  function cookieHeader(value, maxAgeSec) {
    return `${COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
  }

  function readCookie(req) {
    const raw = req.headers.cookie || "";
    for (const part of raw.split(";")) {
      const i = part.indexOf("=");
      if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return "";
  }

  // Devolve { email, nome, papeis, funcionario } ou null.
  function sessionFrom(req) {
    const token = readCookie(req);
    if (!token) return null;
    const db = store.load();
    const s = db.sessoes[sha256(token)];
    if (!s || new Date(s.expiraEm) < new Date()) return null;
    const funcionario = Object.values(db.funcionarios).find((f) => f.ativo && f.email === s.email) || null;
    const isPO = s.email === config.poEmail;
    const papeis = ["autor", ...(funcionario ? ["funcionario"] : []), ...(isPO ? ["po"] : [])];
    const nome = funcionario ? funcionario.nome : isPO ? config.poName : prettyName(s.email);
    return { email: s.email, nome, papeis, funcionario, isPO };
  }

  function requireSession(req) {
    const s = sessionFrom(req);
    if (!s) throw new HttpError(401, "Entre com o seu e-mail para continuar.");
    return s;
  }

  function requirePO(req) {
    const s = requireSession(req);
    if (!s.isPO) throw new HttpError(403, "Acesso restrito ao PO.");
    return s;
  }

  function requireFuncionario(req) {
    const s = requireSession(req);
    if (!s.funcionario) throw new HttpError(403, "Acesso restrito a funcionários.");
    return s;
  }

  function logout(req) {
    const token = readCookie(req);
    if (token) store.mutate((db) => { delete db.sessoes[sha256(token)]; });
    return cookieHeader("", 0);
  }

  // CSRF: escrita só com Origin conhecido e Content-Type JSON (ou octet-stream no upload).
  function checkWrite(req, { upload = false } = {}) {
    const origin = req.headers.origin;
    if (!origin || !origins.has(origin)) throw new HttpError(403, "Origem não permitida.");
    const ct = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    const ok = upload ? ct === "application/octet-stream" : ct === "application/json" || (!ct && !Number(req.headers["content-length"] || 0));
    if (!ok) throw new HttpError(415, "Tipo de conteúdo não permitido.");
  }

  const timer = setInterval(() => {
    const now = new Date();
    try {
      store.mutate((db) => {
        for (const [k, v] of Object.entries(db.sessoes)) if (new Date(v.expiraEm) < now) delete db.sessoes[k];
        for (const [k, v] of Object.entries(db.linksLogin)) if (new Date(v.expiraEm) < now) delete db.linksLogin[k];
      });
    } catch (err) { console.error("Limpeza de sessões falhou."); }
    const t = Date.now();
    for (const [k, times] of attempts) if (!times.some((x) => t - x < LINK_TTL_MS)) attempts.delete(k);
  }, 60 * 60 * 1000);
  timer.unref();

  return { requestLink, consumeLink, sessionFrom, requireSession, requirePO, requireFuncionario, logout, checkWrite, cookieHeader, normalizeEmail, safeNext };
}

module.exports = { create, sha256, normalizeEmail };
