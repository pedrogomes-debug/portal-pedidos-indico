/*
 * Pedidos ao Yoda dentro do Indico Hub: o fluxo (criar pedido, ler, entregas, anexo e perguntas)
 * continua igual, mas agora com a sessão do Hub (ferramenta "pedidos") no lugar do código
 * compartilhado. O pedido é de quem o criou: entra pela sessão dona ou pelo token privado.
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const { startPortal, PNG } = require("./helpers");

describe("pedidos ao Yoda", () => {
  let portal, ana, bia;
  before(async () => {
    portal = await startPortal();
    ana = await portal.login("ana@indico.net.br");
    bia = await portal.login("bia@indico.net.br");
  });
  after(async () => { await portal.stop(); });

  test("criação de pedido, leitura, entregas, anexo e perguntas com a sessão do Hub", async () => {
    assert.equal((await portal.client().request("POST", "/api/requests", { json: { title: "x", description: "y" } })).status, 401);

    const created = await ana.request("POST", "/api/requests", { json: { title: "Relatório", description: "Preciso de um relatório", priority: "high" } });
    assert.equal(created.status, 201, created.text);
    const { id, token } = created.body;
    const issue = portal.mock.state.issues[id];
    assert.match(issue.description, /Ana\b.*ana@indico.net.br/, "nome e e-mail vêm da sessão quando não informados");

    // dona do pedido: entra pela sessão, com ou sem token
    assert.equal((await ana.request("GET", `/api/requests/${id}`)).body.title, "Relatório");
    assert.equal((await ana.request("GET", `/api/requests/${id}?token=${token}`)).body.title, "Relatório");
    // outra pessoa: só com o token
    assert.equal((await bia.request("GET", `/api/requests/${id}`)).status, 404);
    assert.equal((await bia.request("GET", `/api/requests/${id}?token=errado`)).status, 404);
    assert.equal((await bia.request("GET", `/api/requests/${id}?token=${token}`)).status, 200);

    const mine = await ana.request("GET", "/api/requests/meus");
    assert.deepEqual(mine.body.items.map((r) => [r.id, r.title, r.priority]), [[id, "Relatório", "high"]]);
    assert.deepEqual((await bia.request("GET", "/api/requests/meus")).body.items, []);

    assert.equal((await ana.request("GET", `/api/requests/${id}/entregas`)).status, 200);
    assert.equal((await ana.request("POST", `/api/requests/${id}/anexos?name=logo.png`, { raw: PNG })).status, 201);
    assert.equal((await ana.request("POST", `/api/requests/${id}/anexos?name=virus.exe`, { raw: Buffer.from("MZ") })).status, 400);
    assert.equal((await ana.request("POST", `/api/requests/${id}/anexos?name=logo.png`, { raw: PNG, origin: "https://evil.example" })).status, 403, "CSRF no upload");
    assert.equal((await ana.request("GET", `/api/requests/${id}/perguntas`)).status, 200);
    assert.equal((await ana.request("POST", `/api/requests/${id}/comments`, { json: { message: "Mais um detalhe" } })).status, 201);
    assert.equal((await ana.request("POST", `/api/requests/${id}/comments`, { json: { message: "x" }, origin: null })).status, 403, "CSRF no comentário");

    // o painel do Hub lista o pedido para a dona
    const painel = await ana.request("GET", "/api/hub/painel");
    assert.equal(painel.status, 200);
    assert.deepEqual(painel.body.demandas.pedidos.map((p) => p.id), [id]);
  });

  test("a página de pedidos é servida em /pedidos e a raiz é o Hub", async () => {
    const res = await fetch(`${portal.base}/pedidos`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Pedidos ao Yoda/);
    assert.match(await (await fetch(`${portal.base}/`)).text(), /Indico Hub/);
  });
});
