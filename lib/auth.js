/*
 * Autenticação do Indico Hub: e-mail e senha, sessão por cookie, papéis e ferramentas.
 *
 * - Só entra quem foi convidado pelo admin e criou a senha pelo link do convite. Não há cadastro
 *   aberto nem lista de domínios: quem pode entrar é quem está em `usuarios` e está ativo.
 * - A senha é guardada só como scrypt (lib/senha.js). A resposta ao login errado é sempre a
 *   mesma ("E-mail ou senha incorretos.") e leva o mesmo tempo com e sem conta.
 * - A sessão é um cookie HttpOnly + SameSite=Lax (Secure quando a URL pública é https), guardada
 *   como sha256, com validade de 7 dias. Ela aponta para o id do usuário: desativar a pessoa ou
 *   trocar a senha derruba as sessões.
 * - Tokens de convite e de redefinição de senha ficam só como sha256, com validade e uso único.
 * - Papéis e ferramentas são lidos do usuário a cada requisição, nunca guardados no cliente:
 *     admin  = papel "admin" (gerencia pessoas e acessos)
 *     po     = tem a ferramenta "po"
 *     ferramentas = lista do catálogo (lib/ferramentas.js) liberada pelo admin
 *   `papeis` ("autor", "funcionario", "po", "admin") continua existindo para as telas antigas.
 * - CSRF: toda escrita com cookie exige o cabeçalho Origin igual à URL pública do portal.
 */

const crypto = require("node:crypto");
const senhaLib = require("./senha");
const { clientIp } = require("./client-ip");

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CONVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const REDEFINIR_TTL_MS = 60 * 60 * 1000;
const LIMIT_WINDOW_MS = 15 * 60 * 1000;
const COOKIE = "hub_sess";
const EMAIL_RE = /^[^\s@,;<>"']+@[^\s@,;<>"']+\.[^\s@,;<>"']+$/;

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

function normalizeEmail(value) {
  const e = typeof value === "string" ? value.trim().toLowerCase() : "";
  return e.length <= 200 && EMAIL_RE.test(e) ? e : "";
}

// Visão da sessão usada por todas as rotas. `funcionario` e `papeis` mantêm as telas antigas.
function viewOf(u) {
  const ferramentas = Array.isArray(u.ferramentas) ? u.ferramentas : [];
  const isAdmin = u.papel === "admin";
  const isPO = ferramentas.includes("po");
  return {
    id: u.id, email: u.email, nome: u.nome, papel: u.papel || "usuario", equipe: u.equipe || "",
    ferramentas, isAdmin, isPO,
    papeis: ["autor", "funcionario", ...(isPO ? ["po"] : []), ...(isAdmin ? ["admin"] : [])],
    funcionario: { id: u.id, nome: u.nome, email: u.email, equipe: u.equipe || "" },
  };
}

function create({ store, config, HttpError }) {
  const secure = config.publicUrl.startsWith("https:");
  const origins = new Set([new URL(config.publicUrl).origin]);
  if (!secure) {
    origins.add(`http://localhost:${config.port}`);
    origins.add(`http://127.0.0.1:${config.port}`);
  }

  // ---- limite de tentativas (login, "esqueci a senha"): N a cada 15 min, por IP e por IP+e-mail ----
  const attempts = new Map();
  function limited(key) {
    const now = Date.now();
    const recent = (attempts.get(key) || []).filter((t) => now - t < LIMIT_WINDOW_MS);
    if (recent.length >= (config.authLimit || 10)) { attempts.set(key, recent); return true; }
    recent.push(now);
    attempts.set(key, recent);
    return false;
  }
  function throttle(req, email) {
    const ip = clientIp(req, config.trustProxy);
    if (limited(`ip:${ip}`) || (email && limited(`ipem:${ip}|${email}`))) throw new HttpError(429, "Muitas tentativas. Aguarde alguns minutos e tente de novo.");
  }

  const userByEmail = (db, email) => Object.values(db.usuarios).find((u) => u.email === email) || null;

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

  // Cria a sessão dentro de um mutate já aberto e devolve o cabeçalho Set-Cookie.
  function openSession(db, usuarioId) {
    const sess = crypto.randomBytes(32).toString("base64url");
    db.sessoes[sha256(sess)] = { usuarioId, expiraEm: new Date(Date.now() + SESSION_TTL_MS).toISOString(), criadoEm: new Date().toISOString() };
    const u = db.usuarios[usuarioId];
    if (u) u.ultimoAcessoEm = new Date().toISOString();
    return cookieHeader(sess, SESSION_TTL_MS / 1000);
  }

  function dropSessionsOf(db, usuarioId) {
    for (const [k, s] of Object.entries(db.sessoes)) if (s.usuarioId === usuarioId) delete db.sessoes[k];
  }

  // ---- login ----
  function login(req, body) {
    const email = normalizeEmail(body && body.email);
    const senha = body && typeof body.senha === "string" ? body.senha : "";
    throttle(req, email);
    if (!email || !senha) throw new HttpError(400, "Informe o e-mail e a senha.");
    return store.mutate((db) => {
      const u = userByEmail(db, email);
      const ok = senhaLib.verify(senha, u && u.ativo ? u.senhaHash : null);
      if (!ok || !u || !u.ativo) throw new HttpError(401, "E-mail ou senha incorretos.");
      return { cookie: openSession(db, u.id), user: viewOf(u) };
    });
  }

  // Devolve a visão do usuário da sessão, ou null.
  function sessionFrom(req) {
    const token = readCookie(req);
    if (!token) return null;
    const db = store.load();
    const s = db.sessoes[sha256(token)];
    if (!s || new Date(s.expiraEm) < new Date()) return null;
    const u = db.usuarios[s.usuarioId];
    if (!u || !u.ativo || !u.senhaHash) return null;
    return viewOf(u);
  }

  function requireSession(req) {
    const s = sessionFrom(req);
    if (!s) throw new HttpError(401, "Entre no Indico Hub para continuar.");
    return s;
  }

  function requireTool(req, toolId) {
    const s = requireSession(req);
    if (!s.ferramentas.includes(toolId)) throw new HttpError(403, "Você não tem acesso a esta ferramenta. Peça ao administrador do Hub.");
    return s;
  }

  function requireAdmin(req) {
    const s = requireSession(req);
    if (!s.isAdmin) throw new HttpError(403, "Acesso restrito aos administradores do Hub.");
    return s;
  }

  const requirePO = (req) => {
    const s = requireSession(req);
    if (!s.isPO) throw new HttpError(403, "Acesso restrito ao PO.");
    return s;
  };
  // Qualquer pessoa ativa do Hub pode receber briefings direcionados.
  const requireFuncionario = requireSession;

  function logout(req) {
    const token = readCookie(req);
    if (token) store.mutate((db) => { delete db.sessoes[sha256(token)]; });
    return cookieHeader("", 0);
  }

  // ---- tokens de convite e redefinição (uso único, guardados como hash) ----
  // Emite dentro de um mutate aberto; apaga os tokens anteriores do mesmo tipo da pessoa.
  function issueToken(db, { tipo, usuarioId }) {
    for (const [k, t] of Object.entries(db.tokens)) if (t.tipo === tipo && t.usuarioId === usuarioId) delete db.tokens[k];
    const raw = crypto.randomBytes(32).toString("base64url");
    const ttl = tipo === "convite" ? CONVITE_TTL_MS : REDEFINIR_TTL_MS;
    const expiraEm = new Date(Date.now() + ttl).toISOString();
    db.tokens[sha256(raw)] = { tipo, usuarioId, expiraEm, criadoEm: new Date().toISOString() };
    return { raw, expiraEm };
  }

  // Lê sem consumir: devolve { usuario, hash } ou null.
  function peekToken(db, raw, tipo) {
    if (typeof raw !== "string" || raw.length < 20 || raw.length > 100) return null;
    const hash = sha256(raw);
    const t = db.tokens[hash];
    if (!t || t.tipo !== tipo || new Date(t.expiraEm) < new Date()) return null;
    const u = db.usuarios[t.usuarioId];
    if (!u || !u.ativo) return null;
    return { usuario: u, hash };
  }

  // Consome o token e define a senha; derruba as outras sessões e abre uma nova.
  function redeemToken(raw, tipo, senha) {
    const bad = senhaLib.validate(senha);
    if (bad) throw new HttpError(400, bad);
    return store.mutate((db) => {
      const t = peekToken(db, raw, tipo);
      if (!t) throw new HttpError(410, tipo === "convite" ? "Este convite venceu ou já foi usado. Peça ao administrador um convite novo." : "Este link venceu ou já foi usado. Peça um novo em \"Esqueci minha senha\".");
      delete db.tokens[t.hash];
      t.usuario.senhaHash = senhaLib.hash(senha);
      t.usuario.senhaDefinidaEm = new Date().toISOString();
      t.usuario.convite = null;
      dropSessionsOf(db, t.usuario.id);
      return { cookie: openSession(db, t.usuario.id), user: viewOf(t.usuario) };
    });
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
        for (const [k, v] of Object.entries(db.tokens)) if (new Date(v.expiraEm) < now) delete db.tokens[k];
      });
    } catch (err) { console.error("Limpeza de sessões falhou."); }
    const t = Date.now();
    for (const [k, times] of attempts) if (!times.some((x) => t - x < LIMIT_WINDOW_MS)) attempts.delete(k);
  }, 60 * 60 * 1000);
  timer.unref();

  return {
    login, logout, sessionFrom, requireSession, requireTool, requireAdmin, requirePO, requireFuncionario,
    checkWrite, cookieHeader, normalizeEmail, throttle, userByEmail,
    issueToken, peekToken, redeemToken, dropSessionsOf, viewOf,
  };
}

module.exports = { create, sha256, normalizeEmail, viewOf };
