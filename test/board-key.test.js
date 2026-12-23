/*
 * Chave de board do Paperclip: comentários e respostas aos cards saem com ela; criar tarefa e ler
 * continuam com a chave do agente. Sem a chave de board, tudo sai com a chave do agente (como antes).
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const { startPortal, API_KEY } = require("./helpers");

const BOARD = "pcp_board_chave-de-teste-nao-vazar-9876543210";

describe("chave de board do Paperclip", () => {
  let portal, ana;
  before(async () => {
    portal = await startPortal({ env: { PAPERCLIP_BOARD_API_KEY: BOARD } });
    ana = await portal.login("ana@indico.net.br");
  });
  after(async () => { await portal.stop(); });

  test("comentário sai com a chave de board; criação e leitura com a do agente", async () => {
    const r = await ana.request("POST", "/api/requests", { json: { title: "Pedido com board", description: "detalhes do pedido" } });
    assert.equal(r.status, 201, r.text);
    const id = r.body.id;
    assert.equal((await ana.request("POST", `/api/requests/${id}/comments`, { json: { message: "Mais um detalhe" } })).status, 201);
    assert.equal((await ana.request("GET", `/api/requests/${id}`)).status, 200);
    const calls = portal.mock.state.calls;
    const criou = calls.find((c) => c.method === "POST" && c.path.endsWith("/issues") && c.body && c.body.title === "Pedido com board");
    assert.ok(criou); assert.equal(criou.auth, `Bearer ${API_KEY}`);
    const comentou = calls.find((c) => c.method === "POST" && c.path === `/api/issues/${id}/comments`);
    assert.ok(comentou); assert.equal(comentou.auth, `Bearer ${BOARD}`);
    const leu = calls.filter((c) => c.method === "GET" && c.path.includes(id));
    assert.ok(leu.length); for (const c of leu) assert.equal(c.auth, `Bearer ${API_KEY}`);
    assert.doesNotMatch(portal.logs(), /9876543210/, "a chave de board não aparece no log");
  });
});
