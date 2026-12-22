/*
 * Testes do Indico Hub: primeiro acesso do admin, convites pelo disparador Indico (simulado),
 * regras da administração (último admin, não se desativar), esqueci/redefinir senha e o painel
 * do lobby (ferramentas e demandas da pessoa).
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startPortal, validBucket, PO, SENHA, addDays } = require("./helpers");
const { start: startDisparador } = require("./mock-disparador");

// A API do disparador só recebe html: os testes leem o link e o texto a partir dele.
const plain = (m) => String(m.body.html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const link = (text, kind) => (new RegExp(`https?://[^\\s"<]+/${kind}\\?t=([A-Za-z0-9_-]+)`).exec(text) || [])[1];

describe("convites pelo disparador Indico", () => {
  let portal, disp;
  const CHAVE = "chave-do-disparador-nao-vazar-9876543210";
  before(async () => {
    disp = await startDisparador(0);
    portal = await startPortal({ env: { DISPARADOR_URL: `http://localhost:${disp.port}/send`, DISPARADOR_API_KEY: CHAVE, DISPARADOR_FROM: "Indico Hub <hub@indico.net.br>", HUB_ADMIN_EMAIL: "pedro@indico.net.br", HUB_ADMIN_NAME: "Pedro Gomes" } });
    // o bootstrap convida o admin e o PO logo depois do listen; espera os dois e-mails chegarem ao disparador
    const got = (to) => disp.state.messages.some((m) => m.body.to === to);
    for (let i = 0; i < 200 && !(got("pedro@indico.net.br") && got(PO)); i++) await new Promise((r) => setTimeout(r, 50));
  });
  after(async () => { await portal.stop(); await disp.close(); });

  const mailsTo = (email) => disp.state.messages.filter((m) => m.body.to === email);

  test("o convite do primeiro admin sai pelo disparador, com a chave no cabeçalho e sem link no outbox", async () => {
    const admins = mailsTo("pedro@indico.net.br");
    assert.equal(admins.length, 1);
    const m = admins[0];
    assert.equal(m.headers.authorization, `Bearer ${CHAVE}`);
    assert.equal(m.body.from, "Indico Hub <hub@indico.net.br>");
    assert.match(m.body.subject, /Indico Hub/);
    assert.ok(link(m.body.html, "convite"), "link de convite no e-mail");
    assert.match(m.body.html, /Criar minha senha/);
    assert.equal(portal.outbox().length, 0, "nada no outbox simulado quando o disparador está configurado");
    assert.doesNotMatch(portal.logs(), new RegExp(CHAVE), "a chave do disparador não aparece no log");
    // o PO (PO_EMAIL) também foi criado com a ferramenta "po" e convidado
    assert.equal(mailsTo(PO).length, 1);
  });

  test("o admin cria a senha pelo convite, convida uma pessoa com ferramentas escolhidas e ela entra", async () => {
    const t = link(mailsTo("pedro@indico.net.br")[0].body.html, "convite");
    const adm = portal.client();
    const ver = await adm.request("GET", `/api/auth/convite?t=${t}`);
    assert.equal(ver.status, 200);
    assert.equal(ver.body.email, "pedro@indico.net.br");
    assert.equal(ver.body.nome, "Pedro Gomes");
    const r = await adm.request("POST", "/api/auth/convite", { json: { t, senha: SENHA } });
    assert.equal(r.status, 200, r.text);
    adm.cookie = r.headers.get("set-cookie").split(";")[0];
    assert.equal(r.body.admin, true);

    const before = disp.state.messages.length;
    const novo = await adm.request("POST", "/api/admin/usuarios", { json: { nome: "Carla Criação", email: "carla@indico.net.br", ferramentas: ["briefing"], equipe: "criacao" } });
    assert.equal(novo.status, 201, novo.text);
    assert.equal(novo.body.senhaDefinida, false);
    assert.ok(novo.body.convite.enviadoEm, "convite marcado como enviado");
    assert.equal(novo.body.convite.erro, null);
    assert.equal(disp.state.messages.length, before + 1);
    const mail = disp.state.messages[before];
    assert.equal(mail.body.to, "carla@indico.net.br");
    assert.equal(mail.body.channel, "email");
    assert.match(plain(mail), /Pedro Gomes convidou você/);
    assert.match(plain(mail), /Indico Briefing/);
    assert.doesNotMatch(plain(mail), /Pedidos ao Yoda/, "só as ferramentas liberadas");

    const tc = link(mail.body.html, "convite");
    const carla = portal.client();
    const rc = await carla.request("POST", "/api/auth/convite", { json: { t: tc, senha: "Carla-2026-ok" } });
    assert.equal(rc.status, 200, rc.text);
    carla.cookie = rc.headers.get("set-cookie").split(";")[0];
    const eu = (await carla.request("GET", "/api/auth/eu")).body;
    assert.deepEqual(eu.ferramentas.map((f) => f.id), ["briefing"]);
    assert.equal(eu.equipe, "criacao");
    assert.equal((await carla.request("GET", "/api/admin/usuarios")).status, 403);

    // equipes: a lista única (lib/equipes.js) vale no servidor e chega ao navegador por /equipes.js
    const eqjs = await adm.request("GET", "/equipes.js");
    assert.equal(eqjs.status, 200);
    assert.match(eqjs.headers.get("content-type"), /javascript/);
    for (const id of ["criacao", "desenvolvimento", "customer-success", "infraestrutura", "dados"]) assert.match(eqjs.text, new RegExp(`"${id}"`));
    const dados = await adm.request("POST", "/api/admin/usuarios", { json: { nome: "Davi Dados", email: "davi@indico.net.br", ferramentas: ["briefing"], equipe: "dados" } });
    assert.equal(dados.status, 201, dados.text);
    assert.equal(dados.body.equipe, "dados");
    const ruim = await adm.request("POST", "/api/admin/usuarios", { json: { nome: "Zé", email: "ze@indico.net.br", ferramentas: ["briefing"], equipe: "marketing" } });
    assert.equal(ruim.status, 400);
    assert.match(ruim.body.error, /Equipe inválida/);

    // reenviar convite para quem já tem senha não faz sentido
    assert.equal((await adm.request("POST", `/api/admin/usuarios/${novo.body.id}/convite`)).status, 409);
  });

  test("o admin gera o link de convite ou de redefinição e o recebe uma vez só", async () => {
    const adm = await portal.entrar("pedro@indico.net.br");
    const antes = mailsTo("carla@indico.net.br").length;
    // Carla já criou a senha (teste anterior): o link é de redefinição e vale 1 hora.
    const carlaId = (await adm.request("GET", "/api/admin/usuarios")).body.items.find((u) => u.email === "carla@indico.net.br").id;
    const r1 = await adm.request("POST", `/api/admin/usuarios/${carlaId}/link`);
    assert.equal(r1.status, 200, r1.text);
    assert.equal(r1.body.tipo, "redefinir");
    assert.match(r1.body.link, /\/redefinir\?t=[A-Za-z0-9_-]{20,}$/);
    assert.ok(new Date(r1.body.expiraEm) - Date.now() < 2 * 3600e3, "redefinição vale 1 hora");
    assert.equal(r1.body.usuario.linkRedefinicao.por, "Pedro Gomes");
    assert.equal(mailsTo("carla@indico.net.br").length, antes, "nenhum e-mail sai");
    const t1 = link(r1.body.link, "redefinir");
    const use = await adm.request("POST", "/api/auth/redefinir", { json: { t: t1, senha: "Carla-nova-2026" } });
    assert.equal(use.status, 200, use.text);
    assert.equal((await adm.request("POST", "/api/auth/redefinir", { json: { t: t1, senha: "Carla-outra-2026" } })).status, 410, "uso único");
    // Pessoa nova sem senha: o link é de convite e invalida o do e-mail.
    const novo = await adm.request("POST", "/api/admin/usuarios", { json: { nome: "Patrick Teste", email: "patrick@indico.net.br" } });
    assert.equal(novo.status, 201);
    const tMail = link(mailsTo("patrick@indico.net.br")[0].body.html, "convite");
    const r2 = await adm.request("POST", `/api/admin/usuarios/${novo.body.id}/link`);
    assert.equal(r2.status, 200, r2.text);
    assert.equal(r2.body.tipo, "convite");
    assert.ok(r2.body.usuario.convite.linkGeradoEm);
    assert.equal((await adm.request("GET", `/api/auth/convite?t=${tMail}`)).status, 410, "o link do e-mail anterior deixa de valer");
    assert.equal((await adm.request("GET", `/api/auth/convite?t=${link(r2.body.link, "convite")}`)).status, 200);
    // quem não é admin não gera link
    const carla = await portal.entrar("carla@indico.net.br", "Carla-nova-2026");
    assert.equal((await carla.request("POST", `/api/admin/usuarios/${novo.body.id}/link`)).status, 403);
  });

  test("falha do disparador fica registrada e o admin reenvia", async () => {
    const adm = await portal.entrar("pedro@indico.net.br");
    await fetch(`http://localhost:${disp.port}/__fail`, { method: "POST", body: JSON.stringify({ times: 1 }) });
    const novo = await adm.request("POST", "/api/admin/usuarios", { json: { nome: "Sem Sorte", email: "sorte@indico.net.br" } });
    assert.equal(novo.status, 201, "a pessoa é criada mesmo com o e-mail falhando");
    assert.equal(novo.body.convite.enviadoEm, null);
    assert.match(novo.body.convite.erro, /disparador/i);
    const re = await adm.request("POST", `/api/admin/usuarios/${novo.body.id}/convite`);
    assert.equal(re.status, 200);
    assert.equal(re.body.enviado, true);
    assert.ok(re.body.convite.enviadoEm);
    assert.equal(mailsTo("sorte@indico.net.br").length, 1);
  });
});

describe("administração, senha e painel", () => {
  let portal;
  before(async () => { portal = await startPortal(); });
  after(async () => { await portal.stop(); });

  test("o admin não se rebaixa nem se desativa; o último admin ativo fica", async () => {
    const adm = await portal.admin();
    const lista = (await adm.request("GET", "/api/admin/usuarios")).body;
    assert.ok(Array.isArray(lista.ferramentas) && lista.ferramentas.length >= 3, "catálogo de ferramentas junto");
    const me = lista.items.find((u) => u.email === PO);
    assert.equal((await adm.request("PATCH", `/api/admin/usuarios/${me.id}`, { json: { papel: "usuario" } })).status, 409);
    assert.equal((await adm.request("PATCH", `/api/admin/usuarios/${me.id}`, { json: { ativo: false } })).status, 409);
    // promove outra pessoa: aí sim pode rebaixar... mas não a si mesmo
    const ana = await portal.login("ana@indico.net.br");
    const anaId = lista.items.find((u) => u.email === "ana@indico.net.br")?.id || (await adm.request("GET", "/api/admin/usuarios")).body.items.find((u) => u.email === "ana@indico.net.br").id;
    assert.equal((await adm.request("PATCH", `/api/admin/usuarios/${anaId}`, { json: { papel: "admin" } })).status, 200);
    assert.equal((await ana.request("GET", "/api/admin/usuarios")).status, 200, "ana virou admin na hora");
    assert.equal((await ana.request("PATCH", `/api/admin/usuarios/${me.id}`, { json: { papel: "usuario" } })).status, 200, "com dois admins, dá para rebaixar o outro");
    assert.equal((await adm.request("GET", "/api/admin/usuarios")).status, 403, "o PO deixou de ser admin");
    assert.equal((await ana.request("PATCH", `/api/admin/usuarios/${anaId}`, { json: { papel: "usuario" } })).status, 409, "ana é a última admin");
    assert.equal((await ana.request("PATCH", `/api/admin/usuarios/${me.id}`, { json: { papel: "admin" } })).status, 200);
    assert.equal((await adm.request("GET", "/api/admin/usuarios")).status, 200);
    assert.equal((await adm.request("PATCH", `/api/admin/usuarios/${anaId}`, { json: { papel: "usuario" } })).status, 200);
  });

  test("validações do cadastro: e-mail repetido, papel e equipe inválidos, nome vazio", async () => {
    const adm = await portal.admin();
    assert.equal((await adm.request("POST", "/api/admin/usuarios", { json: { nome: "Dup", email: PO.toUpperCase() } })).status, 409);
    assert.equal((await adm.request("POST", "/api/admin/usuarios", { json: { nome: "X", email: "x@indico.net.br", papel: "deus" } })).status, 400);
    assert.equal((await adm.request("POST", "/api/admin/usuarios", { json: { nome: "X", email: "x@indico.net.br", equipe: "marketing" } })).status, 400);
    assert.equal((await adm.request("POST", "/api/admin/usuarios", { json: { nome: "", email: "x@indico.net.br" } })).status, 400);
    assert.equal((await adm.request("POST", "/api/admin/usuarios", { json: { nome: "X", email: "nao-e-email" } })).status, 400);
    assert.equal((await adm.request("PATCH", "/api/admin/usuarios/11111111-1111-4111-8111-111111111111", { json: { nome: "X" } })).status, 404);
  });

  test("esqueci minha senha: resposta igual para todo mundo; link de 1 hora troca a senha e derruba as outras sessões", async () => {
    const bia = await portal.login("bia@indico.net.br");
    const anon = portal.client();
    const before = portal.outbox().length;
    const a = await anon.request("POST", "/api/auth/esqueci", { json: { email: "bia@indico.net.br" } });
    const b = await anon.request("POST", "/api/auth/esqueci", { json: { email: "ninguem@indico.net.br" } });
    assert.equal(a.status, 200);
    assert.deepEqual(a.body, b.body);
    const mails = portal.outbox().slice(before);
    assert.equal(mails.length, 1, "só quem tem conta recebe");
    assert.equal(mails[0].to, "bia@indico.net.br");
    const t = link(mails[0].text, "redefinir");
    assert.ok(t);
    assert.equal((await anon.request("GET", `/api/auth/redefinir?t=${t}`)).body.email, "bia@indico.net.br");
    assert.equal((await anon.request("POST", "/api/auth/redefinir", { json: { t, senha: "fraca" } })).status, 400);
    const r = await anon.request("POST", "/api/auth/redefinir", { json: { t, senha: "Nova-senha-2026" } });
    assert.equal(r.status, 200, r.text);
    assert.equal((await anon.request("POST", "/api/auth/redefinir", { json: { t, senha: "Nova-senha-2026" } })).status, 410, "uso único");
    assert.equal((await bia.request("GET", "/api/auth/eu")).status, 401, "sessão antiga caiu");
    assert.equal((await portal.client().request("POST", "/api/auth/entrar", { json: { email: "bia@indico.net.br", senha: SENHA } })).status, 401, "senha antiga não vale");
    assert.equal((await portal.client().request("POST", "/api/auth/entrar", { json: { email: "bia@indico.net.br", senha: "Nova-senha-2026" } })).status, 200);

    // quem ainda não criou a senha recebe um convite novo
    const adm = await portal.admin();
    await adm.request("POST", "/api/admin/usuarios", { json: { nome: "Pendente", email: "pendente@indico.net.br" } });
    const n = portal.outbox().length;
    await anon.request("POST", "/api/auth/esqueci", { json: { email: "pendente@indico.net.br" } });
    const m = portal.outbox().slice(n);
    assert.equal(m.length, 1);
    assert.ok(link(m[0].text, "convite"), "convite, não redefinição");
  });

  test("painel do lobby: ferramentas liberadas e demandas da pessoa", async () => {
    const adm = await portal.admin();
    const ana = await portal.login("ana@indico.net.br");
    const carlos = await portal.login("carlos@indico.net.br", { ferramentas: ["briefing"] });
    const carlosId = (await adm.request("GET", "/api/admin/usuarios")).body.items.find((u) => u.email === "carlos@indico.net.br").id;

    const c = await ana.request("POST", "/api/briefings", { json: validBucket({ titulo: "painel-teste" }) });
    await ana.request("POST", `/api/briefings/${c.body.id}/enviar`);
    const p0 = (await ana.request("GET", "/api/hub/painel")).body;
    assert.deepEqual(p0.ferramentas.map((f) => f.id), ["briefing", "pedidos"]);
    assert.equal(p0.demandas.enviadas.length, 1);
    assert.equal(p0.demandas.enviadas[0].estado, "aguardando_aprovacao");
    assert.equal(p0.demandas.atribuidas.length, 0);
    assert.equal(p0.demandas.po, null);

    const po = (await adm.request("GET", "/api/hub/painel")).body;
    assert.equal(po.demandas.po.aguardando, 1);
    assert.ok(po.pessoas.total >= 3);

    const ap = await adm.request("POST", `/api/po/briefings/${c.body.id}/aprovar`, { json: { responsavel: { tipo: "funcionario", funcionarioId: carlosId }, equipe: "criacao", inicio: addDays(-5), prazo: addDays(-1) } });
    assert.equal(ap.status, 200, ap.text);
    const pc = (await carlos.request("GET", "/api/hub/painel")).body;
    assert.deepEqual(pc.ferramentas.map((f) => f.id), ["briefing"]);
    assert.equal(pc.demandas.atribuidas.length, 1);
    assert.equal(pc.demandas.atribuidas[0].titulo, "painel-teste");
    assert.equal(pc.demandas.atribuidas[0].atrasado, true);
    assert.equal(pc.demandas.pedidos.length, 0, "sem a ferramenta pedidos a lista fica vazia");
    // muda o andamento pelo lobby (mesma rota de meus-briefings)
    assert.equal((await carlos.request("POST", `/api/meus-briefings/${c.body.id}/andamento`, { json: { andamento: "concluido" } })).status, 200);
    assert.equal((await carlos.request("GET", "/api/hub/painel")).body.demandas.atribuidas[0].andamento, "concluido");
  });

  test("migração: funcionários do PO viram usuários do Hub sem senha e os briefings direcionados continuam apontando para eles", async () => {
    const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "portal-mig-"));
    const fid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    fs.writeFileSync(path.join(dir, "briefings.json"), JSON.stringify({
      versaoEsquema: 3, briefings: {}, projetos: [], sessoes: { x: { email: "a@b.c", expiraEm: "2099-01-01" } }, linksLogin: { y: {} },
      funcionarios: { [fid]: { id: fid, nome: "Carlos Antigo", email: "carlos.antigo@indico.net.br", ativo: true, equipe: "desenvolvimento", criadoEm: "2026-01-01T00:00:00.000Z" } },
    }));
    const p2 = await startPortal({ dir });
    try {
      const adm = await p2.admin();
      const lista = (await adm.request("GET", "/api/admin/usuarios")).body.items;
      const carlos = lista.find((u) => u.id === fid);
      assert.ok(carlos, "funcionário virou usuário com o mesmo id");
      assert.equal(carlos.senhaDefinida, false);
      assert.deepEqual(carlos.ferramentas, ["briefing"]);
      assert.equal(carlos.equipe, "desenvolvimento");
      const db = JSON.parse(fs.readFileSync(path.join(dir, "briefings.json"), "utf8"));
      assert.equal(db.versaoEsquema, 4);
      assert.equal(db.funcionarios, undefined);
      assert.equal(db.linksLogin, undefined);
      assert.deepEqual(Object.keys(db.sessoes).filter((k) => k === "x"), [], "sessões antigas descartadas");
      // o admin reenvia o convite e ele entra
      assert.equal((await adm.request("POST", `/api/admin/usuarios/${fid}/convite`)).status, 200);
      const c = await p2.aceitarConvite("carlos.antigo@indico.net.br");
      assert.equal((await c.request("GET", "/api/auth/eu")).body.nome, "Carlos Antigo");
    } finally {
      await p2.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
