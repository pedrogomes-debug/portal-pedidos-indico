/*
 * TRUST_PROXY: com proxy (true/N) o IP do cliente é o que o proxy ACRESCENTOU ao fim de
 * X-Forwarded-For (o que vem antes é forjável) e CF-Connecting-IP é ignorado; com "cloudflare" só
 * CF-Connecting-IP vale. Desligado, os cabeçalhos são ignorados.
 */
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert");
const { startPortal } = require("./helpers");
const { clientIp, parseTrustProxy } = require("../lib/client-ip");

// Tentativa de login com senha errada: 401 enquanto o limite permite, 429 depois.
const link = (portal, headers) => portal.client().request("POST", "/api/auth/entrar", {
  json: { email: "patrick.ueda@indico.net.br", senha: "Senha-errada-999" }, headers,
});

// Duas tentativas passam (401), a terceira leva 429, mesmo que o cabeçalho "forjado" mude a cada vez.
async function assertLimited(portal, headersFor) {
  const statuses = [];
  for (let i = 0; i < 4; i++) statuses.push((await link(portal, headersFor(i))).status);
  assert.deepEqual(statuses, [401, 401, 429, 429]);
}

describe("TRUST_PROXY=true (um proxy que acrescenta ao X-Forwarded-For)", () => {
  let portal;
  before(async () => { portal = await startPortal({ env: { TRUST_PROXY: "true", AUTH_LIMIT: "2" } }); });
  after(() => portal.stop());

  test("usa o último IP de X-Forwarded-For: o IP forjado pelo cliente não escapa do limite", async () => {
    await assertLimited(portal, (i) => ({ "X-Forwarded-For": `10.0.0.${i + 1}, 198.51.100.1` }));
    // outro IP real (acrescentado pelo proxy) tem limite próprio
    assert.equal((await link(portal, { "X-Forwarded-For": "10.0.0.1, 198.51.100.2" })).status, 401);
  });

  test("nginx que sobrescreve o X-Forwarded-For (um só IP) continua valendo", async () => {
    for (let i = 0; i < 2; i++) assert.equal((await link(portal, { "X-Forwarded-For": "192.0.2.1" })).status, 401);
    assert.equal((await link(portal, { "X-Forwarded-For": "192.0.2.1" })).status, 429);
    assert.equal((await link(portal, { "X-Forwarded-For": "192.0.2.2" })).status, 401);
  });

  test("CF-Connecting-IP forjado atrás de proxy que não é o Cloudflare é ignorado", async () => {
    await assertLimited(portal, (i) => ({ "CF-Connecting-IP": `10.1.0.${i + 1}` }));
  });

  test("cabeçalho que não é IP é ignorado (cai no IP da conexão)", async () => {
    const other = await startPortal({ env: { TRUST_PROXY: "true", AUTH_LIMIT: "2" } });
    try {
      for (let i = 0; i < 2; i++) assert.equal((await link(other, { "X-Forwarded-For": "nao-e-ip" })).status, 401);
      assert.equal((await link(other, { "X-Forwarded-For": "outro-lixo" })).status, 429);
    } finally { await other.stop(); }
  });
});

describe("TRUST_PROXY=cloudflare", () => {
  let portal;
  before(async () => { portal = await startPortal({ env: { TRUST_PROXY: "cloudflare", AUTH_LIMIT: "2" } }); });
  after(() => portal.stop());

  test("usa CF-Connecting-IP; IPs diferentes não dividem o limite", async () => {
    for (let i = 0; i < 2; i++) assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.1" })).status, 401);
    assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.1" })).status, 429);
    assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.2" })).status, 401);
  });

  test("X-Forwarded-For é ignorado", async () => {
    assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.2", "X-Forwarded-For": "198.51.100.7" })).status, 401);
    assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.2", "X-Forwarded-For": "198.51.100.8" })).status, 429);
  });
});

describe("TRUST_PROXY desligado", () => {
  let portal;
  before(async () => { portal = await startPortal({ env: { AUTH_LIMIT: "2" } }); });
  after(() => portal.stop());

  test("CF-Connecting-IP e X-Forwarded-For são ignorados: o limite é um só", async () => {
    assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.1" })).status, 401);
    assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.2" })).status, 401);
    assert.equal((await link(portal, { "CF-Connecting-IP": "203.0.113.3" })).status, 429);
    assert.equal((await link(portal, { "X-Forwarded-For": "198.51.100.9" })).status, 429);
  });
});

describe("clientIp / parseTrustProxy", () => {
  const req = (headers) => ({ headers, socket: { remoteAddress: "127.0.0.2" } });

  test("N saltos: pega o N-ésimo IP a partir do fim", () => {
    const r = req({ "x-forwarded-for": "6.6.6.6, 203.0.113.9, 10.0.0.1" });
    assert.equal(clientIp(r, parseTrustProxy("2")), "203.0.113.9");
    assert.equal(clientIp(r, parseTrustProxy("1")), "10.0.0.1");
  });

  test("lista mais curta que os saltos cai no IP da conexão", () => {
    assert.equal(clientIp(req({ "x-forwarded-for": "203.0.113.9" }), parseTrustProxy("2")), "127.0.0.2");
  });

  test("valores inválidos de TRUST_PROXY desligam a confiança", () => {
    for (const v of ["", "false", "0", "abc", "-1", undefined]) assert.equal(parseTrustProxy(v).mode, "off");
    assert.equal(clientIp(req({ "x-forwarded-for": "203.0.113.9" }), parseTrustProxy("abc")), "127.0.0.2");
  });
});
