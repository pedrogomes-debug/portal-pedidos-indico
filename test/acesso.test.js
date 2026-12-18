/*
 * Testes de acesso do Indico Hub: login com senha, convite, sessão, ferramentas por pessoa,
 * áreas restritas (PO e admin) e proteção contra CSRF.
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startPortal, validBucket, PO, SENHA } = require("./helpers");

describe("acesso", () => {
  let portal;
  before(async () => { portal = await startPortal(); });
  after(async () => { await portal.stop(); });

  test("ninguém entra sem convite: login de e-mail desconhecido e senha errada dão a mesma resposta", async () => {
    const c = portal.client();
    const a = await c.request("POST", "/api/auth/entrar", { json: { email: "intruso@gmail.com", senha: "Qualquer-coisa-1" } });
    const b = await c.request("POST", "/api/auth/entrar", { json: { email: PO, senha: "Senha-errada-1" } });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.deepEqual(a.body, b.body);
    assert.equal((await c.request("POST", "/api/auth/entrar", { json: { email: PO } })).status, 400);
  });

  test("convite: cria a senha uma vez só; o cookie é HttpOnly, SameSite=Lax e guardado como hash", async () => {
    const c = await portal.login("ana@indico.net.br");
    assert.match(c.setCookie, /HttpOnly/);
    assert.match(c.setCookie, /SameSite=Lax/);
    assert.doesNotMatch(c.setCookie, /Secure/); // http no teste
    const token = /t=([A-Za-z0-9_-]+)/.exec(c.link)[1];
    const again = await portal.client().request("POST", "/api/auth/convite", { json: { t: token, senha: SENHA } });
    assert.equal(again.status, 410, "convite já usado");
    assert.equal((await portal.client().request("GET", `/api/auth/convite?t=${token}`)).status, 410);

    const db = fs.readFileSync(path.join(portal.dataDir, "briefings.json"), "utf8");
    const sess = c.cookie.split("=")[1];
    assert.ok(!db.includes(token), "token do convite não pode ficar salvo em claro");
    assert.ok(!db.includes(sess), "sessão não pode ficar salva em claro");
    assert.ok(!db.includes(SENHA), "senha não pode ficar salva em claro");
    const eu = await c.request("GET", "/api/auth/eu");
    assert.equal(eu.status, 200);
    assert.equal(eu.body.admin, false);
    assert.deepEqual(eu.body.ferramentas.map((f) => f.id), ["briefing", "pedidos"]);
    assert.deepEqual(eu.body.papeis, ["autor", "funcionario"]);
    // entra de novo com a senha
    const again2 = await portal.entrar("ana@indico.net.br");
    assert.equal((await again2.request("GET", "/api/auth/eu")).status, 200);
  });

  test("senha fraca é recusada no convite", async () => {
    const adm = await portal.admin();
    const r = await adm.request("POST", "/api/admin/usuarios", { json: { nome: "Fraco", email: "fraco@indico.net.br" } });
    assert.equal(r.status, 201);
    const { token } = portal.conviteLink("fraco@indico.net.br");
    for (const senha of ["curta1", "semnumeros", "12345678", ""]) {
      assert.equal((await portal.client().request("POST", "/api/auth/convite", { json: { t: token, senha } })).status, 400, senha);
    }
    assert.equal((await portal.client().request("POST", "/api/auth/convite", { json: { t: token, senha: "Agora-vai-123" } })).status, 200);
  });

  test("convite vencido não entra", async () => {
    const adm = await portal.admin();
    await adm.request("POST", "/api/admin/usuarios", { json: { nome: "Vencido", email: "vencido@indico.net.br" } });
    const { token } = portal.conviteLink("vencido@indico.net.br");
    const file = path.join(portal.dataDir, "briefings.json");
    const db = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const t of Object.values(db.tokens)) if (t.tipo === "convite") t.expiraEm = new Date(Date.now() - 1000).toISOString();
    fs.writeFileSync(file, JSON.stringify(db));
    assert.equal((await portal.client().request("POST", "/api/auth/convite", { json: { t: token, senha: SENHA } })).status, 410);
  });

  test("sem sessão: 401; sem a ferramenta: 403 (PO, admin, briefing, pedidos)", async () => {
    const anon = portal.client();
    for (const [m, p] of [["GET", "/api/po/briefings"], ["GET", "/api/po/gantt"], ["GET", "/api/po/funcionarios"], ["GET", "/api/briefings/meus"], ["GET", "/api/meus-briefings"], ["GET", "/api/admin/usuarios"], ["GET", "/api/hub/painel"], ["GET", "/api/requests/meus"]]) {
      assert.equal((await anon.request(m, p)).status, 401, `${m} ${p}`);
    }
    const ana = await portal.login("ana@indico.net.br");
    const soPedidos = await portal.login("so.pedidos@indico.net.br", { ferramentas: ["pedidos"] });
    for (const c of [ana, soPedidos]) {
      for (const [m, p, json] of [["GET", "/api/po/briefings"], ["GET", "/api/po/gantt"], ["GET", "/api/po/funcionarios"],
        ["POST", "/api/po/briefings/11111111-1111-4111-8111-111111111111/aprovar", {}], ["POST", "/api/po/briefings/11111111-1111-4111-8111-111111111111/reprovar", { motivo: "motivo qualquer longo" }], ["POST", "/api/po/briefings/11111111-1111-4111-8111-111111111111/pedir-ajustes", { comentario: "x" }], ["GET", "/api/po/kanban"], ["POST", "/api/briefing/projetos", { nome: "Novo" }],
        ["GET", "/api/admin/usuarios"], ["POST", "/api/admin/usuarios", { nome: "X", email: "x@indico.net.br" }]]) {
        assert.equal((await c.request(m, p, { json })).status, 403, `${m} ${p}`);
      }
    }
    // sem a ferramenta "briefing" não cria nem lista briefings, mas vê os direcionados a si
    assert.equal((await soPedidos.request("POST", "/api/briefings", { json: validBucket() })).status, 403);
    assert.equal((await soPedidos.request("GET", "/api/briefings/meus")).status, 403);
    assert.equal((await soPedidos.request("GET", "/api/meus-briefings")).status, 200);
    assert.equal((await soPedidos.request("GET", "/api/requests/meus")).status, 200);
    // sem a ferramenta "pedidos" não usa os Pedidos ao Yoda
    const soBriefing = await portal.login("so.briefing@indico.net.br", { ferramentas: ["briefing"] });
    assert.equal((await soBriefing.request("GET", "/api/requests/meus")).status, 403);
    assert.equal((await soBriefing.request("POST", "/api/requests", { json: { title: "x", description: "y" } })).status, 403);

    const po = await portal.login(PO);
    assert.equal((await po.request("GET", "/api/po/briefings")).status, 200);
    const eu = (await po.request("GET", "/api/auth/eu")).body;
    assert.deepEqual(eu.papeis, ["autor", "funcionario", "po", "admin"]);
    assert.equal(eu.admin, true);
  });

  test("admin libera e tira ferramentas; a mudança vale na hora", async () => {
    const adm = await portal.admin();
    const ana = await portal.login("ana@indico.net.br");
    const anaId = (await adm.request("GET", "/api/admin/usuarios")).body.items.find((u) => u.email === "ana@indico.net.br").id;
    assert.equal((await ana.request("GET", "/api/po/briefings")).status, 403);
    assert.equal((await adm.request("PATCH", `/api/admin/usuarios/${anaId}`, { json: { ferramentas: ["briefing", "po"] } })).status, 200);
    assert.equal((await ana.request("GET", "/api/po/briefings")).status, 200);
    assert.equal((await ana.request("GET", "/api/requests/meus")).status, 403, "perdeu pedidos");
    assert.equal((await adm.request("PATCH", `/api/admin/usuarios/${anaId}`, { json: { ferramentas: ["naoexiste"] } })).status, 400);
    assert.equal((await adm.request("PATCH", `/api/admin/usuarios/${anaId}`, { json: { ferramentas: ["briefing", "pedidos"] } })).status, 200);
    assert.equal((await ana.request("GET", "/api/po/briefings")).status, 403);
  });

  test("a fila do PO não vaza briefings para outra pessoa e o PO vê tudo", async () => {
    const ana = await portal.login("ana@indico.net.br");
    const r = await ana.request("POST", "/api/briefings", { json: validBucket() });
    assert.equal(r.status, 201);
    const po = await portal.login(PO);
    const fila = await po.request("GET", "/api/po/briefings?estado=todos");
    assert.equal(fila.body.items.filter((b) => b.id === r.body.id).length, 0, "briefing ainda 'enviando' não aparece na fila");
    await ana.request("POST", `/api/briefings/${r.body.id}/enviar`);
    const fila2 = await po.request("GET", "/api/po/briefings");
    assert.equal(fila2.body.items.filter((b) => b.id === r.body.id).length, 1);
    const outra = await portal.login("outra@indico.net.br");
    assert.equal((await outra.request("GET", `/api/briefings/${r.body.id}`)).status, 404);
  });

  test("CSRF: escrita com Origin estranho ou ausente é recusada; Content-Type errado também", async () => {
    const ana = await portal.login("ana@indico.net.br");
    assert.equal((await ana.request("POST", "/api/briefings", { json: validBucket(), origin: "https://evil.example" })).status, 403);
    assert.equal((await ana.request("POST", "/api/briefings", { json: validBucket(), origin: null })).status, 403);
    const res = await fetch(`${portal.base}/api/briefings`, { method: "POST", headers: { Origin: portal.base, Cookie: ana.cookie, "Content-Type": "text/plain" }, body: JSON.stringify(validBucket()) });
    assert.equal(res.status, 415);
    assert.equal((await ana.request("POST", "/api/auth/entrar", { json: { email: PO, senha: SENHA }, origin: "https://evil.example" })).status, 403);
    assert.equal((await ana.request("POST", "/api/requests", { json: { title: "x", description: "y" }, origin: "https://evil.example" })).status, 403);
    const adm = await portal.admin();
    assert.equal((await adm.request("POST", "/api/admin/usuarios", { json: { nome: "X", email: "csrf@indico.net.br" }, origin: null })).status, 403);
  });

  test("sair encerra a sessão; desativar derruba a sessão na hora", async () => {
    const c = await portal.login("sair@indico.net.br");
    assert.equal((await c.request("GET", "/api/auth/eu")).status, 200);
    assert.equal((await c.request("POST", "/api/auth/sair")).status, 200);
    assert.equal((await c.request("GET", "/api/auth/eu")).status, 401);

    const d = await portal.login("desativada@indico.net.br");
    const adm = await portal.admin();
    const id = (await adm.request("GET", "/api/admin/usuarios")).body.items.find((u) => u.email === "desativada@indico.net.br").id;
    assert.equal((await adm.request("PATCH", `/api/admin/usuarios/${id}`, { json: { ativo: false } })).status, 200);
    assert.equal((await d.request("GET", "/api/auth/eu")).status, 401);
    assert.equal((await portal.client().request("POST", "/api/auth/entrar", { json: { email: "desativada@indico.net.br", senha: SENHA } })).status, 401);
  });

  test("páginas e cabeçalhos de segurança", async () => {
    for (const p of ["/", "/entrar", "/convite", "/redefinir", "/esqueci", "/admin", "/pedidos", "/briefing", "/po", "/meus-briefings", "/hub/hub.js", "/hub/admin.js", "/hub/common.js", "/hub/hub.css", "/briefing/types.js", "/briefing/doc.js", "/briefing/main.js", "/briefing/briefing.css"]) {
      const res = await fetch(portal.base + p);
      assert.equal(res.status, 200, p);
      assert.match(res.headers.get("content-security-policy"), /default-src 'self'/);
    }
    assert.match(await (await fetch(portal.base + "/")).text(), /Indico Hub/);
    assert.equal((await fetch(portal.base + "/index.html")).status, 404);
  });
});
