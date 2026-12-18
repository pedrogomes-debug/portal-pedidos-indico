/*
 * Rotas do Indico Hub: entrar/sair, quem sou eu, convite (criar senha), esqueci/redefinir senha
 * e o painel do lobby (ferramentas liberadas + demandas da pessoa).
 *
 * - /api/auth/esqueci responde sempre a mesma coisa, para ninguém descobrir quais e-mails existem.
 *   Para quem ainda não criou a senha, o que sai é um convite novo (o link de convite venceu, por
 *   exemplo); para quem já tem senha, um link de redefinição de 1 hora.
 * - O painel junta o que a pessoa precisa acompanhar: briefings direcionados a ela (com prazo e
 *   atraso), briefings que ela enviou, pedidos que fez ao Yoda e, para o PO, a fila de aprovação.
 *   O andamento dos pedidos ao Yoda é lido pela tela, pedido a pedido (/api/requests/:id), para
 *   o painel não depender do Paperclip estar no ar.
 */

const emails = require("./emails");
const ferramentasLib = require("./ferramentas");
const views = require("./briefing-views");

function create({ store, auth, usuarios, mailer, config, HttpError, sendJson, readJson, recursos, requestsStore }) {
  const setCookie = (res, cookie, status, data) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Set-Cookie": cookie, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(JSON.stringify(data));
  };

  const me = (s) => ({
    id: s.id, email: s.email, nome: s.nome, papel: s.papel, admin: s.isAdmin, equipe: s.equipe,
    ferramentas: ferramentasLib.publicList(s.ferramentas), papeis: s.papeis,
    recursos: recursos ? recursos() : {},
  });

  // ---------------------------------------------------------------- conta

  async function entrar(req, res) {
    auth.checkWrite(req);
    const r = auth.login(req, await readJson(req));
    setCookie(res, r.cookie, 200, me(r.user));
  }

  function sair(req, res) {
    auth.checkWrite(req);
    setCookie(res, auth.logout(req), 200, { ok: true });
  }

  function eu(req, res) {
    sendJson(res, 200, me(auth.requireSession(req)));
  }

  function verConvite(req, res, url, tipo) {
    const t = auth.peekToken(store.load(), url.searchParams.get("t"), tipo);
    if (!t) throw new HttpError(410, tipo === "convite" ? "Este convite venceu ou já foi usado. Peça ao administrador um convite novo." : "Este link venceu ou já foi usado. Peça um novo em \"Esqueci minha senha\".");
    const u = t.usuario;
    sendJson(res, 200, { nome: u.nome, email: u.email, ferramentas: ferramentasLib.publicList(u.ferramentas || []), senhaMinima: require("./senha").MIN });
  }

  async function usarToken(req, res, tipo) {
    auth.checkWrite(req);
    const body = await readJson(req);
    const r = auth.redeemToken(body.t, tipo, body.senha);
    setCookie(res, r.cookie, 200, me(r.user));
  }

  async function esqueci(req, res) {
    auth.checkWrite(req);
    const body = await readJson(req);
    const email = auth.normalizeEmail(body.email);
    auth.throttle(req, email);
    if (!email) throw new HttpError(400, "Informe um e-mail válido.");
    const u = auth.userByEmail(store.load(), email);
    if (u && u.ativo) {
      if (!u.senhaHash) {
        try { await usuarios.sendInvite(u.id, { por: null }); } catch (err) { console.error("Reenvio de convite falhou."); }
      } else {
        const { raw } = store.mutate((db) => auth.issueToken(db, { tipo: "redefinir", usuarioId: u.id }));
        const link = `${config.publicUrl}/redefinir?t=${raw}`;
        const sent = await mailer.send({ to: u.email, ...emails.redefinirMail({ nome: u.nome, link }) });
        if (!sent.ok) console.error("E-mail de redefinição não enviado.");
      }
    }
    sendJson(res, 200, { ok: true, message: "Se este e-mail tiver conta no Hub, você vai receber um link em instantes." });
  }

  // ---------------------------------------------------------------- painel do lobby

  function painel(req, res) {
    const s = auth.requireSession(req);
    const db = store.load();
    const briefings = Object.values(db.briefings);
    const atribuidas = briefings
      .filter((b) => b.estado === "aprovado" && b.direcionamento && b.direcionamento.responsavel.tipo === "funcionario" && b.direcionamento.responsavel.funcionarioId === s.id)
      .sort((a, b) => {
        const fa = a.andamento === "concluido" ? 1 : 0, fb = b.andamento === "concluido" ? 1 : 0;
        return fa - fb || a.direcionamento.prazo.localeCompare(b.direcionamento.prazo);
      })
      .map((b) => views.summary(b, db));
    const enviadas = briefings
      .filter((b) => b.autor.email === s.email)
      .sort((a, b) => b.atualizadoEm.localeCompare(a.atualizadoEm))
      .slice(0, 20)
      .map((b) => views.summary(b, db, { autor: true }));
    let pedidos = [];
    if (s.ferramentas.includes("pedidos") && requestsStore) {
      pedidos = Object.entries(requestsStore().requests || {})
        .filter(([, r]) => r.usuarioId === s.id)
        .map(([id, r]) => ({ id, identifier: r.identifier, title: r.title || r.identifier, priority: r.priority || null, createdAt: r.createdAt }))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        .slice(0, 20);
    }
    let po = null;
    if (s.isPO) {
      const count = (estado) => briefings.filter((b) => b.estado === estado).length;
      po = { aguardando: count("aguardando_aprovacao"), ajustes: count("ajustes_solicitados"), atrasados: briefings.filter((b) => b.estado === "aprovado" && views.isAtrasado(b)).length };
    }
    sendJson(res, 200, {
      eu: me(s),
      ferramentas: ferramentasLib.publicList(s.ferramentas),
      demandas: { atribuidas, enviadas, pedidos, po },
      pessoas: s.isAdmin ? { total: Object.keys(db.usuarios).length, semSenha: Object.values(db.usuarios).filter((u) => u.ativo !== false && !u.senhaHash).length } : null,
    });
  }

  // ---------------------------------------------------------------- roteamento

  async function handle(req, res, url) {
    const p = url.pathname;
    const m = req.method;
    if (!p.startsWith("/api/auth/") && !p.startsWith("/api/hub/")) return false;
    if (m === "POST" && p === "/api/auth/entrar") return await entrar(req, res), true;
    if (m === "POST" && p === "/api/auth/sair") return sair(req, res), true;
    if (m === "GET" && p === "/api/auth/eu") return eu(req, res), true;
    if (m === "GET" && p === "/api/auth/convite") return verConvite(req, res, url, "convite"), true;
    if (m === "POST" && p === "/api/auth/convite") return await usarToken(req, res, "convite"), true;
    if (m === "GET" && p === "/api/auth/redefinir") return verConvite(req, res, url, "redefinir"), true;
    if (m === "POST" && p === "/api/auth/redefinir") return await usarToken(req, res, "redefinir"), true;
    if (m === "POST" && p === "/api/auth/esqueci") return await esqueci(req, res), true;
    if (m === "GET" && p === "/api/hub/painel") return painel(req, res), true;
    throw new HttpError(404, "Rota não encontrada.");
  }

  return { handle, me };
}

module.exports = { create };
