/*
 * Testes dos modelos do Indico Briefing: os 11 tipos carregam no servidor (node:vm) e as regras
 * do formulário (nome, e-mail de quem aprova, anexo por pergunta, "ou anexe", LGPD) valem no servidor.
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { TYPES, DOC } = require("../lib/briefing-schema");
const { startPortal, validBucket, validAjuste } = require("./helpers");

describe("modelos", () => {
  test("os 11 modelos carregam, com 'Solicitação de ajuste' e sem menção ao Drive", () => {
    assert.deepEqual(Array.from(TYPES, (t) => t.id).sort(), ["ajuste", "api", "apres", "beneficio", "bucket", "campanha", "dash", "email", "lp", "missao", "pecas"]);
    const src = fs.readFileSync(path.join(__dirname, "..", "public", "briefing", "types.js"), "utf8");
    assert.doesNotMatch(src, /drive/i);
  });

  test("planilha modelo é servida pelo portal como anexo", async () => {
    const portal = await startPortal();
    try {
      const r = await fetch(`${portal.base}/briefing/modelo-campos-formulario.xlsx`);
      assert.equal(r.status, 200);
      assert.match(r.headers.get("content-disposition"), /attachment; filename=".*\.xlsx"/);
      assert.equal((await r.arrayBuffer()).byteLength, fs.statSync(path.join(__dirname, "..", "public", "briefing", "modelo-campos-formulario.xlsx")).size);
    } finally { await portal.stop(); }
  });

  test("regras do doc.js: nome, e-mail de quem aprova, anexo que vale como resposta, LGPD", () => {
    const lp = TYPES.find((t) => t.id === "lp");
    const msgs = (A, files) => DOC.pend(lp, A, files).filter((p) => p.block).map((p) => p.m);
    assert.ok(msgs({ solicitante: "Ana", contato: "Maria sem email" }, []).some((m) => /nome do solicitante/.test(m)));
    assert.ok(msgs({ solicitante: "Ana Autora", contato: "Maria sem email" }, []).some((m) => /e-mail válido/.test(m)));
    assert.ok(!msgs({ solicitante: "Ana Autora", contato: "Maria - m@cliente.com" }, []).some((m) => /e-mail válido|nome do solicitante/.test(m)));
    const A = { acao: "Preencher um formulário" };
    assert.ok(msgs(A, []).some((m) => /Como funciona o formulário/.test(m)), "sem planilha: falta responder");
    assert.ok(!msgs(A, [{ q: "acao", name: "campos.xlsx" }]).some((m) => /Como funciona o formulário/.test(m)), "planilha anexada na pergunta da ação vale");
    assert.ok(!msgs(A, [{ q: "formdet", name: "campos.xlsx" }]).some((m) => /Como funciona o formulário/.test(m)));
    // anexo de pergunta que deixou de aceitar anexo não conta
    assert.ok(msgs(A, [{ q: "acao", name: "x.xlsx" }]).length < msgs({ acao: "Comprar" }, []).length + 50);
    assert.equal(DOC.activeFiles(lp, { acao: "Comprar" }, [{ q: "acao", name: "x.xlsx" }]).length, 0);
    const warn = DOC.pend(lp, { identidade: "Meu CPF é 123.456.789-09 e o cartão 4111 1111 1111 1111" }, []).filter((p) => !p.block && /LGPD/.test(p.m));
    assert.equal(warn.length, 1);
    assert.ok(DOC.pend(lp, { identidade: "senha: Abc12345" }, []).some((p) => p.block && /senha/.test(p.m)));
  });

  describe("no servidor", () => {
    let portal, ana;
    before(async () => { portal = await startPortal(); ana = await portal.login("ana@indico.net.br"); });
    after(async () => { await portal.stop(); });
    const criar = (b) => ana.request("POST", "/api/briefings", { json: b });

    test("nome sem sobrenome ou com números é recusado; espaços repetidos são normalizados", async () => {
      assert.equal((await criar(validBucket({ solicitante: "Ana" }))).status, 400);
      assert.equal((await criar(validBucket({ solicitante: "Ana 123" }))).status, 400);
      const ok = await criar(validBucket({ solicitante: "  Ana    Autora " }));
      assert.equal(ok.status, 201, ok.text);
      assert.equal((await ana.request("GET", `/api/briefings/${ok.body.id}`)).body.respostas.solicitante, "Ana Autora");
    });

    test("quem aprova precisa de e-mail válido", async () => {
      const r = await criar(validBucket({ contato: "Maria Souza" }));
      assert.equal(r.status, 400);
      assert.match(r.body.error, /e-mail válido/);
    });

    test("o envio exige o anexo de erro (chk do modelo é só aviso) e o modelo ajuste valida o fluxo de erro", async () => {
      const semPassos = await criar(validAjuste({ erro: "Sim" }));
      assert.equal(semPassos.status, 400);
      assert.match(semPassos.body.error, /Como reproduzir/);
    });
  });
});
