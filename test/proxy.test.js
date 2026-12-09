/*
 * TRUST_PROXY: com ele ligado, o limite de pedidos de link usa o IP real (CF-Connecting-IP, depois
 * X-Forwarded-For) e IPs diferentes não dividem o limite. Desligado, os cabeçalhos são ignorados.
 */
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert");
const { startPortal } = require("./helpers");

const link = (portal, headers) => portal.client().request("POST", "/api/auth/link", {
  json: { email: "patrick.ueda@indico.net.br" }, headers,
});

describe("TRUST_PROXY ligado", () => {
  let portal;
  before(async () => { portal = await startPortal({ env: { TRUST_PROXY: "true", AUTH_LINK_LIMIT: "2" } }); });
  after(() => portal.stop());

  test("IPs diferentes em CF-Connecting-IP não dividem o limite", async () => {
    for (let i = 0; i < 2; i++) assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.1" })).status, 200);
    assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.1" })).status, 429);
    assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.2" })).status, 200);
  });

  test("sem CF-Connecting-IP, usa o primeiro IP de X-Forwarded-For", async () => {
    const h = (ip) => ({ "X-Forwarded-For": `${ip}, 10.0.0.1` });
    for (let i = 0; i < 2; i++) assert.equal((await link(portal, h("198.51.100.1"))).status, 200);
    assert.equal((await link(portal, h("198.51.100.1"))).status, 429);
    assert.equal((await link(portal, h("198.51.100.2"))).status, 200);
  });

  test("cabeçalho que não é IP é ignorado (cai no IP da conexão)", async () => {
    for (let i = 0; i < 2; i++) assert.equal((await link(portal, { "CF-Connecting-IP": "nao-e-ip" })).status, 200);
    assert.equal((await link(portal, { "CF-Connecting-IP": "outro-lixo" })).status, 429);
  });
});

describe("TRUST_PROXY desligado", () => {
  let portal;
  before(async () => { portal = await startPortal({ env: { AUTH_LINK_LIMIT: "2" } }); });
  after(() => portal.stop());

  test("CF-Connecting-IP e X-Forwarded-For são ignorados: o limite é um só", async () => {
    assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.1" })).status, 200);
    assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.2" })).status, 200);
    assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.3" })).status, 429);
    assert.equal((await link(portal, { "X-Forwarded-For": "198.51.100.9" })).status, 429);
  });
});
