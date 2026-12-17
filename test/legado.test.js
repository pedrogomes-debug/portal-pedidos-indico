/*
 * Teste de fumaça do Portal de Pedidos original: o fluxo antigo (código de acesso compartilhado,
 * pedidos, entregas e perguntas) continua igual depois da chegada do Portal do PO.
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const { startPortal, PNG } = require("./helpers");

describe("portal de pedidos (fluxo antigo)", () => {
  let portal;
  before(async () => { portal = await startPortal(); });
  after(async () => { await portal.stop(); });
  const H = { "X-Portal-Code": "codigo-teste", "Content-Type": "application/json" };

  test("código de acesso, criação de pedido, leitura, entregas, anexo e perguntas", async () => {
    assert.equal((await fetch(`${portal.base}/api/session`, { method: "POST", headers: { "X-Portal-Code": "errado" } })).status, 401);
    assert.equal((await fetch(`${portal.base}/api/session`, { method: "POST", headers: H })).status, 200);

    const created = await fetch(`${portal.base}/api/requests`, { method: "POST", headers: H, body: JSON.stringify({ name: "Ana", title: "Relatório", description: "Preciso de um relatório", priority: "high" }) });
    assert.equal(created.status, 201);
    const { id, token } = await created.json();

    const got = await (await fetch(`${portal.base}/api/requests/${id}?token=${token}`, { headers: H })).json();
    assert.equal(got.title, "Relatório");
    assert.equal((await fetch(`${portal.base}/api/requests/${id}?token=errado`, { headers: H })).status, 404);

    const ent = await fetch(`${portal.base}/api/requests/${id}/entregas?token=${token}`, { headers: H });
    assert.equal(ent.status, 200);

    const up = await fetch(`${portal.base}/api/requests/${id}/anexos?token=${token}&name=logo.png`, { method: "POST", headers: { "X-Portal-Code": "codigo-teste" }, body: PNG });
    assert.equal(up.status, 201);
    const bad = await fetch(`${portal.base}/api/requests/${id}/anexos?token=${token}&name=virus.exe`, { method: "POST", headers: { "X-Portal-Code": "codigo-teste" }, body: Buffer.from("MZ") });
    assert.equal(bad.status, 400);

    const q = await fetch(`${portal.base}/api/requests/${id}/perguntas?token=${token}`, { headers: H });
    assert.equal(q.status, 200);
  });

  test("a página inicial antiga continua sendo servida", async () => {
    const res = await fetch(`${portal.base}/`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /<html/i);
  });
});
