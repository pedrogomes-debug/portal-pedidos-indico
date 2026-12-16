/*
 * Testes de acesso: login por link, sessão, papéis, área restrita do PO e proteção contra CSRF.
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startPortal, validBucket } = require("./helpers");

const PO = "patrick.ueda@indico.net.br";

describe("acesso", () => {
  let portal;
  before(async () => { portal = await startPortal(); });
  after(async () => { await portal.stop(); });

  test("e-mail fora do domínio e da lista recebe a mesma resposta, sem e-mail enviado", async () => {
    const c = portal.client();
    const ok = await c.request("POST", "/api/auth/link", { json: { email: PO } });
    const fora = await c.request("POST", "/api/auth/link", { json: { email: "intruso@gmail.com" } });
    assert.equal(ok.status, 200);
    assert.equal(fora.status, 200);
    assert.deepEqual(fora.body, ok.body);
    assert.equal(portal.outbox().filter((m) => m.to === "intruso@gmail.com").length, 0);
    assert.equal(portal.outbox().filter((m) => m.to === PO).length, 1);
  });

  test("o link vale uma vez só e o cookie é HttpOnly, SameSite=Lax e guardado como hash", async () => {
    const c = await portal.login("ana@indico.net.br");
    assert.match(c.setCookie, /HttpOnly/);
    assert.match(c.setCookie, /SameSite=Lax/);
    assert.doesNotMatch(c.setCookie, /Secure/); // http no teste
    const again = await fetch(c.link, { redirect: "manual" });
    assert.equal(again.status, 302);
    assert.match(again.headers.get("location"), /login=expirado/);
    assert.equal(again.headers.get("set-cookie"), null);

    const db = fs.readFileSync(path.join(portal.dataDir, "briefings.json"), "utf8");
    const token = /t=([A-Za-z0-9_-]+)/.exec(c.link)[1];
    const sess = c.cookie.split("=")[1];
    assert.ok(!db.includes(token), "token do link não pode ficar salvo em claro");
    assert.ok(!db.includes(sess), "sessão não pode ficar salva em claro");
    const eu = await c.request("GET", "/api/auth/eu");
    assert.equal(eu.status, 200);
    assert.deepEqual(eu.body.papeis, ["autor"]);
  });

  test("link vencido não entra", async () => {
    const c = portal.client();
    const email = "vencido@indico.net.br";
    await c.request("POST", "/api/auth/link", { json: { email } });
    const mail = portal.outbox().filter((m) => m.to === email).pop();
    const link = /https?:\/\/[^\s]+\/auth\/entrar\?t=[A-Za-z0-9_-]+/.exec(mail.text)[0];
    const file = path.join(portal.dataDir, "briefings.json");
    const db = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const l of Object.values(db.linksLogin)) if (l.email === email) l.expiraEm = new Date(Date.now() - 1000).toISOString();
    fs.writeFileSync(file, JSON.stringify(db));
    const res = await fetch(link, { redirect: "manual" });
    assert.match(res.headers.get("location"), /login=expirado/);
    assert.equal(res.headers.get("set-cookie"), null);
  });

  test("destino do login só aceita caminhos internos conhecidos", async () => {
    const c = portal.client();
    await c.request("POST", "/api/auth/link", { json: { email: "ana@indico.net.br", next: "https://evil.example/x" } });
    const mail = portal.outbox().filter((m) => m.to === "ana@indico.net.br").pop();
    const link = /https?:\/\/[^\s]+\/auth\/entrar\?t=[A-Za-z0-9_-]+/.exec(mail.text)[0];
    const res = await fetch(link, { redirect: "manual" });
    assert.equal(res.headers.get("location"), "/briefing");
  });

  test("sem sessão: 401; com sessão de outra pessoa: /api/po/* responde 403", async () => {
    const anon = portal.client();
    for (const [m, p] of [["GET", "/api/po/briefings"], ["GET", "/api/po/gantt"], ["GET", "/api/po/funcionarios"], ["GET", "/api/briefings/meus"], ["GET", "/api/meus-briefings"]]) {
      assert.equal((await anon.request(m, p)).status, 401, `${m} ${p}`);
    }
    const ana = await portal.login("ana@indico.net.br");
    const outsiderDomainPO = await portal.login("outro.po@indico.net.br");
    for (const c of [ana, outsiderDomainPO]) {
      for (const [m, p, json] of [["GET", "/api/po/briefings"], ["GET", "/api/po/gantt"], ["GET", "/api/po/funcionarios"], ["POST", "/api/po/funcionarios", { nome: "X", email: "x@indico.net.br" }],
        ["POST", "/api/po/briefings/11111111-1111-4111-8111-111111111111/aprovar", {}], ["POST", "/api/po/briefings/11111111-1111-4111-8111-111111111111/reprovar", { motivo: "motivo qualquer longo" }], ["POST", "/api/po/briefings/11111111-1111-4111-8111-111111111111/pedir-ajustes", { comentario: "x" }], ["GET", "/api/po/kanban"], ["POST", "/api/briefing/projetos", { nome: "Novo" }]]) {
        assert.equal((await c.request(m, p, { json })).status, 403, `${m} ${p}`);
      }
    }
    const po = await portal.login(PO);
    assert.equal((await po.request("GET", "/api/po/briefings")).status, 200);
    assert.deepEqual((await po.request("GET", "/api/auth/eu")).body.papeis, ["autor", "po"]);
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
  });

  test("CSRF: escrita com Origin estranho ou ausente é recusada; Content-Type errado também", async () => {
    const ana = await portal.login("ana@indico.net.br");
    assert.equal((await ana.request("POST", "/api/briefings", { json: validBucket(), origin: "https://evil.example" })).status, 403);
    assert.equal((await ana.request("POST", "/api/briefings", { json: validBucket(), origin: null })).status, 403);
    const res = await fetch(`${portal.base}/api/briefings`, { method: "POST", headers: { Origin: portal.base, Cookie: ana.cookie, "Content-Type": "text/plain" }, body: JSON.stringify(validBucket()) });
    assert.equal(res.status, 415);
    assert.equal((await ana.request("POST", "/api/auth/link", { json: { email: PO }, origin: "https://evil.example" })).status, 403);
  });

  test("sair encerra a sessão", async () => {
    const c = await portal.login("sair@indico.net.br");
    assert.equal((await c.request("GET", "/api/auth/eu")).status, 200);
    assert.equal((await c.request("POST", "/api/auth/sair")).status, 200);
    assert.equal((await c.request("GET", "/api/auth/eu")).status, 401);
  });

  test("páginas e cabeçalhos de segurança", async () => {
    for (const p of ["/briefing", "/po", "/meus-briefings", "/briefing/types.js", "/briefing/doc.js", "/briefing/main.js", "/briefing/briefing.css"]) {
      const res = await fetch(portal.base + p);
      assert.equal(res.status, 200, p);
      assert.match(res.headers.get("content-security-policy"), /default-src 'self'/);
    }
    assert.equal((await fetch(portal.base + "/")).status, 200);
  });
});
