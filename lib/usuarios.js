/*
 * Pessoas e acessos do Indico Hub (área do admin) e convites.
 *
 * - O admin convida por e-mail escolhendo papel (admin ou usuário), ferramentas e equipe. O
 *   convite sai pelo canal de e-mail configurado (disparador Indico; ver lib/mailer.js) com um
 *   link de uso único em que a pessoa cria a senha. Falha de envio fica registrada em
 *   `usuario.convite.erro`, e o admin pode reenviar.
 * - Níveis de acesso = lista de ferramentas (lib/ferramentas.js) + papel. O servidor confere em
 *   cada rota; a tela só reflete.
 * - Proteções: ninguém tira o próprio papel de admin nem se desativa; o último admin ativo não
 *   pode ser rebaixado nem desativado. Desativar derruba as sessões da pessoa.
 * - Bootstrap: na subida, HUB_ADMIN_EMAIL vira (ou continua) admin ativo e, se ainda não tem
 *   senha, recebe o convite. PO_EMAIL, se definido, ganha a ferramenta "po" (criando a pessoa se
 *   preciso). Assim o primeiro acesso não depende de ninguém já estar dentro.
 */

const crypto = require("node:crypto");
const emails = require("./emails");
const ferramentasLib = require("./ferramentas");

const PAPEIS = new Set(["admin", "usuario"]);
const EQUIPES = require("./equipes").IDS;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

function create({ store, auth, mailer, config, HttpError, sendJson, readJson }) {
  const nowIso = () => new Date().toISOString();

  const text = (value, field, min, max) => {
    const v = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
    if (v.length < min) throw new HttpError(400, `Preencha o campo "${field}".`);
    if (v.length > max) throw new HttpError(400, `O campo "${field}" passou de ${max} caracteres.`);
    return v;
  };
  const parsePapel = (v) => {
    if (v === undefined) return undefined;
    if (!PAPEIS.has(v)) throw new HttpError(400, "Papel inválido (admin ou usuario).");
    return v;
  };
  const parseEquipe = (v) => {
    if (v === undefined) return undefined;
    if (v === null || v === "") return "";
    if (!EQUIPES.has(v)) throw new HttpError(400, "Equipe inválida.");
    return v;
  };

  const view = (u) => ({
    id: u.id, nome: u.nome, email: u.email, papel: u.papel || "usuario", ferramentas: u.ferramentas || [], equipe: u.equipe || "",
    ativo: u.ativo !== false, criadoEm: u.criadoEm, ultimoAcessoEm: u.ultimoAcessoEm || null, senhaDefinida: Boolean(u.senhaHash),
    convite: u.convite ? { enviadoEm: u.convite.enviadoEm || null, expiraEm: u.convite.expiraEm || null, erro: u.convite.erro || null, linkGeradoEm: u.convite.linkGeradoEm || null } : null,
    linkRedefinicao: u.linkRedefinicao ? { geradoEm: u.linkRedefinicao.geradoEm, por: u.linkRedefinicao.por || null } : null,
  });

  // Compat com as telas do PO: lista de pessoas que podem receber briefings.
  const funcView = (u) => ({ id: u.id, nome: u.nome, email: u.email, ativo: u.ativo !== false, equipe: u.equipe || "", criadoEm: u.criadoEm });
  const ativos = (db) => Object.values(db.usuarios).filter((u) => u.ativo !== false).sort((a, b) => a.nome.localeCompare(b.nome, "pt"));

  const adminsAtivos = (db) => Object.values(db.usuarios).filter((u) => u.papel === "admin" && u.ativo !== false);

  // ---------------------------------------------------------------- convites

  // Emite o token e envia o e-mail. Grava o resultado em `usuario.convite` (nunca o token).
  async function sendInvite(id, { por } = {}) {
    const issued = store.mutate((db) => {
      const u = db.usuarios[id];
      if (!u) throw new HttpError(404, "Pessoa não encontrada.");
      if (!u.ativo) throw new HttpError(409, "Esta pessoa está desativada.");
      if (u.senhaHash) throw new HttpError(409, "Esta pessoa já criou a senha. Se ela esqueceu, deve usar \"Esqueci minha senha\" na tela de entrada.");
      const { raw, expiraEm } = auth.issueToken(db, { tipo: "convite", usuarioId: id });
      u.convite = { enviadoEm: null, expiraEm, erro: null, por: por || null };
      return { raw, expiraEm, u: { nome: u.nome, email: u.email, ferramentas: u.ferramentas || [] } };
    });
    const link = `${config.publicUrl}/convite?t=${issued.raw}`;
    const mail = emails.conviteMail({ nome: issued.u.nome, link, convidadoPor: por || null, ferramentas: ferramentasLib.publicList(issued.u.ferramentas) });
    const sent = await mailer.send({ to: issued.u.email, ...mail });
    store.mutate((db) => {
      const u = db.usuarios[id];
      if (u && u.convite) { u.convite.enviadoEm = sent.ok ? nowIso() : null; u.convite.erro = sent.ok ? null : sent.error || "Falha no envio do e-mail."; u.convite.mensagemId = sent.id || null; }
    });
    if (!sent.ok) console.error(`Convite não enviado para ${issued.u.email}: ${sent.error || "falha no envio"}`);
    return { sent, link };
  }

  // ---------------------------------------------------------------- admin

  function list(req, res) {
    const items = Object.values(store.load().usuarios).map(view).sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
    sendJson(res, 200, { items, ferramentas: ferramentasLib.publicList(ferramentasLib.FERRAMENTAS.map((f) => f.id)) });
  }

  async function createUser(req, res, session) {
    auth.checkWrite(req);
    const body = await readJson(req);
    const nome = text(body.nome, "Nome", 1, 120);
    const email = auth.normalizeEmail(body.email);
    if (!email) throw new HttpError(400, "Informe um e-mail válido.");
    const papel = parsePapel(body.papel) || "usuario";
    const ferramentas = ferramentasLib.parseFerramentas(body.ferramentas, HttpError) || [...ferramentasLib.PADRAO];
    const equipe = parseEquipe(body.equipe) || "";
    const u = store.mutate((db) => {
      if (auth.userByEmail(db, email)) throw new HttpError(409, "Já existe uma pessoa com este e-mail.");
      const created = { id: crypto.randomUUID(), nome, email, papel, ferramentas, equipe, ativo: true, senhaHash: null, convite: null, criadoEm: nowIso(), criadoPor: session.email, ultimoAcessoEm: null };
      db.usuarios[created.id] = created;
      return created;
    });
    const enviar = body.enviarConvite !== false;
    if (enviar) await sendInvite(u.id, { por: session.nome });
    sendJson(res, 201, view(store.load().usuarios[u.id]));
  }

  async function patchUser(req, res, session, id) {
    auth.checkWrite(req);
    const body = await readJson(req);
    const u = store.mutate((db) => {
      const cur = db.usuarios[id];
      if (!cur) throw new HttpError(404, "Pessoa não encontrada.");
      const self = cur.id === session.id;
      if (body.nome !== undefined) cur.nome = text(body.nome, "Nome", 1, 120);
      if (body.email !== undefined) {
        const email = auth.normalizeEmail(body.email);
        if (!email) throw new HttpError(400, "Informe um e-mail válido.");
        const other = auth.userByEmail(db, email);
        if (other && other.id !== id) throw new HttpError(409, "Já existe uma pessoa com este e-mail.");
        cur.email = email;
      }
      const papel = parsePapel(body.papel);
      if (papel !== undefined && papel !== cur.papel) {
        if (self) throw new HttpError(409, "Você não pode mudar o seu próprio papel.");
        if (cur.papel === "admin" && adminsAtivos(db).length <= 1) throw new HttpError(409, "Este é o último administrador ativo. Promova outra pessoa antes.");
        cur.papel = papel;
      }
      const ferramentas = ferramentasLib.parseFerramentas(body.ferramentas, HttpError);
      if (ferramentas !== undefined) cur.ferramentas = ferramentas;
      const equipe = parseEquipe(body.equipe);
      if (equipe !== undefined) cur.equipe = equipe;
      if (body.ativo !== undefined) {
        if (typeof body.ativo !== "boolean") throw new HttpError(400, "Valor inválido para ativo.");
        if (!body.ativo && self) throw new HttpError(409, "Você não pode desativar a si mesmo.");
        if (!body.ativo && cur.ativo !== false && cur.papel === "admin" && adminsAtivos(db).length <= 1) throw new HttpError(409, "Este é o último administrador ativo. Promova outra pessoa antes.");
        if (!body.ativo && cur.ativo !== false) auth.dropSessionsOf(db, cur.id);
        cur.ativo = body.ativo;
      }
      cur.atualizadoEm = nowIso();
      return cur;
    });
    sendJson(res, 200, view(u));
  }

  // Gera o link de convite (sem senha ainda) ou de redefinição (já tem senha) e o devolve UMA vez, para o
  // admin passar à pessoa por outro canal quando o e-mail não chega. Só o hash fica guardado; o link anterior
  // do mesmo tipo (inclusive o do último e-mail) deixa de valer. Fica registrado quem gerou e quando.
  function gerarLink(req, res, session, id) {
    auth.checkWrite(req);
    const out = store.mutate((db) => {
      const u = db.usuarios[id];
      if (!u) throw new HttpError(404, "Pessoa não encontrada.");
      if (!u.ativo) throw new HttpError(409, "Esta pessoa está desativada.");
      const tipo = u.senhaHash ? "redefinir" : "convite";
      const { raw, expiraEm } = auth.issueToken(db, { tipo, usuarioId: id });
      if (tipo === "convite") u.convite = { ...(u.convite || {}), expiraEm, erro: null, linkGeradoEm: nowIso(), por: session.nome };
      else u.linkRedefinicao = { geradoEm: nowIso(), por: session.nome };
      return { tipo, expiraEm, link: `${config.publicUrl}/${tipo}?t=${raw}`, usuario: view(u) };
    });
    console.log(`Admin ${session.nome} gerou link de ${out.tipo} para a pessoa ${id}.`);
    sendJson(res, 200, out);
  }

  async function resendInvite(req, res, session, id) {
    auth.checkWrite(req);
    const { sent } = await sendInvite(id, { por: session.nome });
    sendJson(res, 200, { ...view(store.load().usuarios[id]), enviado: sent.ok });
  }

  // ---------------------------------------------------------------- bootstrap

  async function bootstrap() {
    const adminEmail = auth.normalizeEmail(config.hubAdminEmail);
    const poEmail = auth.normalizeEmail(config.poEmail);
    const pending = [];
    store.mutate((db) => {
      const ensure = (email, nome, patch) => {
        let u = auth.userByEmail(db, email);
        if (!u) {
          u = { id: crypto.randomUUID(), nome, email, papel: "usuario", ferramentas: [...ferramentasLib.PADRAO], equipe: "", ativo: true, senhaHash: null, convite: null, criadoEm: nowIso(), criadoPor: "configuracao", ultimoAcessoEm: null };
          db.usuarios[u.id] = u;
        }
        patch(u);
        if (!u.senhaHash && !(u.convite && u.convite.enviadoEm && new Date(u.convite.expiraEm) > new Date())) pending.push(u.id);
        return u;
      };
      if (adminEmail) ensure(adminEmail, config.hubAdminName || "Administrador", (u) => { u.papel = "admin"; u.ativo = true; });
      if (poEmail) ensure(poEmail, config.poName || "PO", (u) => { u.ativo = true; if (!(u.ferramentas || []).includes("po")) u.ferramentas = ferramentasLib.parseFerramentas([...(u.ferramentas || []), "po"], HttpError); });
    });
    for (const id of [...new Set(pending)]) {
      const u = store.load().usuarios[id];
      try {
        const { sent, link } = await sendInvite(id, { por: null });
        // Sem canal de e-mail (ou se ele falhou) o link vai para o console: é a única porta de entrada do primeiro admin.
        if (!sent.ok || sent.simulated) console.log(`Convite de primeiro acesso para ${u.email}: ${link}`);
        else console.log(`Convite de primeiro acesso enviado para ${u.email}.`);
      } catch (err) {
        console.error(`Convite de primeiro acesso para ${u.email} não emitido: ${err.message}`);
      }
    }
  }

  // ---------------------------------------------------------------- roteamento

  async function handle(req, res, url) {
    const p = url.pathname;
    const m = req.method;
    if (!p.startsWith("/api/admin/")) return false;
    const session = auth.requireAdmin(req);
    let x;
    if (p === "/api/admin/usuarios") {
      if (m === "GET") return list(req, res), true;
      if (m === "POST") return await createUser(req, res, session), true;
    }
    if ((x = p.match(new RegExp(`^/api/admin/usuarios/(${UUID})$`, "i"))) && m === "PATCH") return await patchUser(req, res, session, x[1]), true;
    if ((x = p.match(new RegExp(`^/api/admin/usuarios/(${UUID})/convite$`, "i"))) && m === "POST") return await resendInvite(req, res, session, x[1]), true;
    if ((x = p.match(new RegExp(`^/api/admin/usuarios/(${UUID})/link$`, "i"))) && m === "POST") return gerarLink(req, res, session, x[1]), true;
    if (p === "/api/admin/ferramentas" && m === "GET") return sendJson(res, 200, { items: ferramentasLib.publicList(ferramentasLib.FERRAMENTAS.map((f) => f.id)) }), true;
    throw new HttpError(404, "Rota não encontrada.");
  }

  return { handle, bootstrap, sendInvite, view, funcView, ativos };
}

module.exports = { create };
