/*
 * Testes do envio de briefings: validação no servidor, anexos e quem pode ver o quê.
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const { startPortal, validBucket, validAjuste, Q_ANEXO, PNG } = require("./helpers");

describe("envio de briefings", () => {
  let portal, ana, bia, po;
  before(async () => {
    portal = await startPortal();
    ana = await portal.login("ana@indico.net.br");
    bia = await portal.login("bia@indico.net.br");
    po = await portal.login("patrick.ueda@indico.net.br");
  });
  after(async () => { await portal.stop(); });

  const upload = (c, id, name, data) => c.request("POST", `/api/briefings/${id}/anexos?pergunta=${Q_ANEXO}&name=${encodeURIComponent(name)}`, { raw: data });

  test("lista de projetos vem do servidor", async () => {
    const r = await ana.request("GET", "/api/briefing/projetos");
    assert.equal(r.status, 200);
    assert.ok(r.body.items.some((p) => p.id === "btb" && p.nome === "BTB"));
  });

  test("cria, anexa e envia; o servidor gera o protocolo e usa o e-mail da sessão", async () => {
    const body = validAjuste({ email: "forjado@evil.com" });
    const c = await ana.request("POST", "/api/briefings", { json: { ...body, protocolo: "BRF-FALSO", autor: { email: "x@y.z" } } });
    assert.equal(c.status, 201);
    assert.match(c.body.protocolo, /^BRF-\d{8}-\d{4}-[A-Z0-9]{4}$/);
    assert.notEqual(c.body.protocolo, "BRF-FALSO");
    assert.equal((await upload(ana, c.body.id, "logo.png", PNG)).status, 201);
    const sent = await ana.request("POST", `/api/briefings/${c.body.id}/enviar`);
    assert.equal(sent.status, 200);
    assert.equal(sent.body.estado, "aguardando_aprovacao");
    const d = await ana.request("GET", `/api/briefings/${c.body.id}`);
    assert.equal(d.body.autor.email, "ana@indico.net.br");
    assert.equal(d.body.anexos.length, 1);
    assert.match(d.body.documentoHtml, /Briefing de solicitação/);
    assert.match(d.body.documentoHtml, /ana@indico\.net\.br/);
    assert.doesNotMatch(d.text, /forjado@evil/);
    assert.equal((await ana.request("POST", `/api/briefings/${c.body.id}/enviar`)).status, 409, "enviar duas vezes");
  });

  test("sem pergunta obrigatória o servidor responde 400, mesmo se o navegador for burlado", async () => {
    const b = validBucket();
    delete b.respostas.funcao;
    const r = await ana.request("POST", "/api/briefings", { json: b });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Para que vai servir/);
    assert.equal((await ana.request("POST", "/api/briefings", { json: { tipo: "inexistente", respostas: {} } })).status, 400);
    assert.equal((await ana.request("POST", "/api/briefings", { json: { tipo: "bucket", respostas: "texto" } })).status, 400);
  });

  test("texto que parece senha ou token é recusado", async () => {
    const r = await ana.request("POST", "/api/briefings", { json: validBucket({ funcao: "Acesso do cliente. senha: Abc12345 para entrar no painel e guardar os arquivos." }) });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /senha|token|chave/i);
  });

  test("limites e formatos: tabela com linhas demais, opção inválida, texto gigante", async () => {
    const rows = Array.from({ length: 51 }, () => ({ nome: "A", email: "a@b.co", tipo: "Leitura" }));
    assert.equal((await ana.request("POST", "/api/briefings", { json: validBucket({ acessos: rows }) })).status, 400);
    assert.equal((await ana.request("POST", "/api/briefings", { json: validBucket({ acessos: [{ nome: "A", email: "a@b.co", tipo: "Dono do mundo" }] }) })).status, 400);
    assert.equal((await ana.request("POST", "/api/briefings", { json: validBucket({ funcao: "x".repeat(10001) }) })).status, 400);
    assert.equal((await ana.request("POST", "/api/briefings", { json: validBucket({ projId: "nao-existe" }) })).status, 400);
  });

  test("chaves que não são perguntas são descartadas", async () => {
    const c = await ana.request("POST", "/api/briefings", { json: validBucket({ intruso: "<script>alert(1)</script>", __proto__: { x: 1 } }) });
    assert.equal(c.status, 201);
    const d = await ana.request("GET", `/api/briefings/${c.body.id}`);
    assert.doesNotMatch(d.text, /intruso|<script>alert/);
  });

  test("HTML nas respostas sai escapado no documento", async () => {
    const c = await ana.request("POST", "/api/briefings", { json: validBucket({ funcao: "<img src=x onerror=alert(1)> e mais texto suficiente para passar da validação de tamanho mínimo." }) });
    assert.equal(c.status, 201);
    const d = await ana.request("GET", `/api/briefings/${c.body.id}`);
    assert.doesNotMatch(d.body.documentoHtml, /<img/);
    assert.match(d.body.documentoHtml, /&lt;img src=x/);
  });

  test("anexos: tipo errado, conteúdo que não bate e arquivo grande são recusados", async () => {
    const c = await ana.request("POST", "/api/briefings", { json: validAjuste() });
    const id = c.body.id;
    assert.equal((await upload(ana, id, "virus.exe", Buffer.from("MZ"))).status, 400);
    assert.equal((await upload(ana, id, "falso.png", Buffer.from("isto nao e um png"))).status, 400);
    assert.equal((await upload(ana, id, "vazio.png", Buffer.alloc(0))).status, 400);
    assert.equal((await upload(ana, id, "grande.pdf", Buffer.concat([Buffer.from("%PDF"), Buffer.alloc(10 * 1024 * 1024 + 1)]))).status, 413);
    assert.equal((await upload(ana, id, "ok.png", PNG)).status, 201);
  });

  test("no máximo 20 anexos por briefing", async () => {
    const c = await ana.request("POST", "/api/briefings", { json: validAjuste() });
    for (let i = 0; i < 20; i++) assert.equal((await upload(ana, c.body.id, `a${i}.png`, PNG)).status, 201);
    assert.equal((await upload(ana, c.body.id, "a21.png", PNG)).status, 400);
  });

  test("quem não é autor, PO ou responsável recebe 404 no briefing e nos anexos", async () => {
    const c = await ana.request("POST", "/api/briefings", { json: validAjuste() });
    const up = await upload(ana, c.body.id, "logo.png", PNG);
    await ana.request("POST", `/api/briefings/${c.body.id}/enviar`);
    assert.equal((await bia.request("GET", `/api/briefings/${c.body.id}`)).status, 404);
    assert.equal((await bia.request("GET", `/api/briefings/${c.body.id}/anexos/${up.body.id}`)).status, 404);
    assert.equal((await bia.request("PUT", `/api/briefings/${c.body.id}`, { json: { respostas: validAjuste().respostas } })).status, 404);
    assert.equal((await bia.request("POST", `/api/briefings/${c.body.id}/anexos?pergunta=${Q_ANEXO}&name=x.png`, { raw: PNG })).status, 404);
    assert.equal((await bia.request("POST", `/api/briefings/${c.body.id}/enviar`)).status, 404);
    assert.equal((await bia.request("GET", "/api/briefings/meus")).body.items.some((b) => b.id === c.body.id), false);
    const mine = await ana.request("GET", "/api/briefings/meus");
    assert.ok(mine.body.items.some((b) => b.id === c.body.id));

    const dl = await po.request("GET", `/api/briefings/${c.body.id}/anexos/${up.body.id}`);
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get("content-disposition"), /^attachment/);
    assert.equal(dl.headers.get("x-content-type-options"), "nosniff");
  });

  test("depois de enviado, os anexos ficam fechados e o texto não pode mais ser alterado", async () => {
    const c = await ana.request("POST", "/api/briefings", { json: validAjuste() });
    const up = await upload(ana, c.body.id, "logo.png", PNG);
    await ana.request("POST", `/api/briefings/${c.body.id}/enviar`);
    assert.equal((await upload(ana, c.body.id, "outro.png", PNG)).status, 409);
    assert.equal((await ana.request("DELETE", `/api/briefings/${c.body.id}/anexos/${up.body.id}`)).status, 409);
    assert.equal((await ana.request("PUT", `/api/briefings/${c.body.id}`, { json: { respostas: validAjuste().respostas } })).status, 409);
  });
});
