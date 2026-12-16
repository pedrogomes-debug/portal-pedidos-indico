/*
 * Testes do ciclo de ajustes: pedir ajustes por campo, e-mail "Corrigir o briefing", versões a cada
 * reenvio, Reprovar final, migração do estado antigo "recusado" e briefing gravado com o modelo anterior.
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startPortal, validBucket, validAjuste, Q_ANEXO, PNG, addDays } = require("./helpers");

const PO = "patrick.ueda@indico.net.br";

describe("ajustes, versões e reprovação", () => {
  let portal, ana, bia, po;
  before(async () => {
    portal = await startPortal();
    ana = await portal.login("ana@indico.net.br");
    bia = await portal.login("bia@indico.net.br");
    po = await portal.login(PO);
  });
  after(async () => { await portal.stop(); });

  async function enviado(over, make = validBucket) {
    const c = await ana.request("POST", "/api/briefings", { json: make(over) });
    assert.equal(c.status, 201, c.text);
    assert.equal((await ana.request("POST", `/api/briefings/${c.body.id}/enviar`)).status, 200);
    return c.body.id;
  }
  const pedir = (id, json) => po.request("POST", `/api/po/briefings/${id}/pedir-ajustes`, { json });

  test("pedir ajustes envia o e-mail com os ajustes e o link, sem as respostas, mesmo sem MAIL_NOTIFY_AUTHOR", async () => {
    const id = await enviado({ titulo: "bucket-email", funcao: "Resposta secreta do solicitante que não pode ir no e-mail." });
    const before = portal.outbox().length;
    const r = await pedir(id, { comentario: "Veja os pontos.", ajustes: [{ campo: "funcao", texto: "Detalhe <b>melhor</b>." }, { campo: "geral", texto: "Revise tudo." }], enviarEmail: true });
    assert.equal(r.status, 200, r.text);
    const mail = portal.outbox().slice(before).find((m) => m.to === "ana@indico.net.br");
    assert.ok(mail, "e-mail ao autor");
    assert.match(mail.subject, /^Ajustes no briefing BRF-/);
    assert.match(mail.text, new RegExp(`/briefing#/corrigir/${id}`));
    assert.match(mail.text, /Para que vai servir\?: Detalhe/);
    assert.match(mail.html, /Corrigir o briefing/);
    assert.match(mail.html, /&lt;b&gt;melhor&lt;\/b&gt;/, "texto escapado");
    assert.doesNotMatch(mail.text + mail.html, /Resposta secreta/);
    const d = await po.request("GET", `/api/briefings/${id}`);
    assert.equal(d.body.decisoes[0].notificacaoAutor.para, "ana@indico.net.br");
    assert.ok(d.body.decisoes[0].notificacaoAutor.enviadoEm);
    assert.equal(d.body.decisoes[0].ajustes[0].rotulo, "Para que vai servir?");
  });

  test("enviarEmail false não envia; reenviar-email-ajustes envia depois; só no estado certo", async () => {
    const id = await enviado({ titulo: "bucket-sem-email" });
    const n = portal.outbox().length;
    assert.equal((await po.request("POST", `/api/po/briefings/${id}/reenviar-email-ajustes`)).status, 409, "ainda aguardando");
    assert.equal((await pedir(id, { comentario: "Só um comentário.", enviarEmail: false })).status, 200);
    assert.equal(portal.outbox().length, n);
    assert.equal((await po.request("POST", `/api/po/briefings/${id}/reenviar-email-ajustes`)).status, 200);
    assert.equal(portal.outbox().length, n + 1);
    assert.equal((await pedir(id, { comentario: "Outra vez." })).status, 409, "já está com ajustes");
  });

  test("ajuste só aceita campo visível da versão; o autor e outras pessoas veem conforme o papel", async () => {
    const id = await enviado({ titulo: "bucket-visivel" }, validAjuste);
    // 'passos' só aparece quando erro = Sim: neste briefing é invisível
    assert.equal((await pedir(id, { ajustes: [{ campo: "passos", texto: "x" }] })).status, 400);
    assert.equal((await pedir(id, { ajustes: Array.from({ length: 31 }, () => ({ campo: "geral", texto: "x" })) })).status, 400);
    assert.equal((await pedir(id, { ajustes: [{ campo: "oque", texto: "y".repeat(1001) }] })).status, 400);
    assert.equal((await pedir(id, { ajustes: [{ campo: "oque", texto: "Mais detalhe." }], enviarEmail: false })).status, 200);
    assert.equal((await bia.request("GET", `/api/briefings/${id}`)).status, 404);
    const mine = await ana.request("GET", `/api/briefings/${id}`);
    assert.equal(mine.body.decisoes[0].ajustes[0].campo, "oque");
    assert.ok(mine.body.respostas);
  });

  test("reenvio gera versão 2; a decisão de aprovar não leva ajustes; funcionário não vê ajustes", async () => {
    const f = (await po.request("POST", "/api/po/funcionarios", { json: { nome: "Carlos Dev", email: "carlos@indico.net.br", equipe: "desenvolvimento" } })).body;
    assert.equal(f.equipe, "desenvolvimento");
    const id = await enviado({ titulo: "bucket-v2" });
    await pedir(id, { comentario: "Corrija.", enviarEmail: false });
    assert.equal((await ana.request("POST", `/api/briefings/${id}/enviar`)).body.versao, 2);
    const ap = await po.request("POST", `/api/po/briefings/${id}/aprovar`, { json: { responsavel: { tipo: "funcionario", funcionarioId: f.id }, equipe: "desenvolvimento", inicio: addDays(1), prazo: addDays(5) } });
    assert.equal(ap.status, 200, ap.text);
    const carlos = await portal.login("carlos@indico.net.br");
    const d = await carlos.request("GET", `/api/briefings/${id}`);
    assert.equal(d.status, 200);
    assert.equal(d.body.decisoes, undefined);
    assert.equal(d.body.ajustesPedidos, undefined);
    assert.equal(d.body.direcionamento.equipe, "desenvolvimento");
  });

  test("reprovar é final: não edita, não reenvia, não pede ajustes nem aprova", async () => {
    const id = await enviado({ titulo: "ajuste-reprovado" }, validAjuste);
    assert.equal((await po.request("POST", `/api/po/briefings/${id}/reprovar`, { json: { motivo: "curto" } })).status, 400);
    const r = await po.request("POST", `/api/po/briefings/${id}/reprovar`, { json: { motivo: "Fora do escopo do contrato." } });
    assert.equal(r.status, 200);
    assert.equal(r.body.estado, "reprovado");
    assert.equal((await ana.request("PUT", `/api/briefings/${id}`, { json: { respostas: validAjuste().respostas } })).status, 409);
    assert.equal((await ana.request("POST", `/api/briefings/${id}/enviar`)).status, 409);
    assert.equal((await ana.request("POST", `/api/briefings/${id}/anexos?pergunta=${Q_ANEXO}&name=a.png`, { raw: PNG })).status, 409);
    assert.equal((await pedir(id, { comentario: "tarde demais" })).status, 409);
    assert.equal((await po.request("POST", `/api/po/briefings/${id}/aprovar`, { json: {} })).status, 409);
    const mine = (await ana.request("GET", "/api/briefings/meus")).body.items.find((b) => b.id === id);
    assert.equal(mine.estado, "reprovado");
    assert.equal(mine.motivoReprovacao, "Fora do escopo do contrato.");
    assert.ok((await po.request("GET", "/api/po/briefings?estado=reprovado")).body.items.some((b) => b.id === id));
  });

  test("a rota antiga /recusar não existe mais", async () => {
    const id = await enviado({ titulo: "bucket-recusar" });
    assert.notEqual((await po.request("POST", `/api/po/briefings/${id}/recusar`, { json: { motivo: "Motivo longo o bastante" } })).status, 200);
  });

  test("anexo por pergunta: pergunta inválida é 400; anexo de pergunta sem resposta que aceite anexo não conta", async () => {
    const c = await ana.request("POST", "/api/briefings", { json: validAjuste({ titulo: "ajuste-anexo", erro: "Sim", passos: "1. Abrir; 2. Clicar no botão; 3. Ver o erro.", ambiente: "Produção", dispositivo: "Windows, Chrome", frequencia: "Sempre" }) });
    assert.equal(c.status, 201, c.text);
    const up = (q, name = "p.png") => ana.request("POST", `/api/briefings/${c.body.id}/anexos?pergunta=${q}&name=${name}`, { raw: PNG });
    assert.equal((await up("naoexiste")).status, 400);
    assert.equal((await up("titulo")).status, 400, "pergunta que não aceita anexo");
    assert.equal((await up("passos")).status, 201);
    const d1 = await ana.request("GET", `/api/briefings/${c.body.id}`);
    assert.equal(d1.body.anexos[0].pergunta, "passos");
    assert.match(d1.body.documentoHtml, /Anexos: p\.png/);
    // a resposta muda e 'passos' deixa de existir: o arquivo fica guardado, mas fora do documento
    assert.equal((await ana.request("PUT", `/api/briefings/${c.body.id}`, { json: { respostas: validAjuste({ titulo: "ajuste-anexo" }).respostas } })).status, 200);
    const d2 = await ana.request("GET", `/api/briefings/${c.body.id}`);
    assert.equal(d2.body.anexos.length, 1);
    assert.doesNotMatch(d2.body.documentoHtml, /p\.png/);
    assert.equal(d2.body.anexosSemPergunta.length, 1);
  });
});

describe("migração e modelo anterior", () => {
  let portal, ana, po, dir;
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "portal-migra-"));
    const base = {
      tipo: "pecas", tipoNome: "Peças de criação", titulo: "Antigo", cliente: "BTB", prioridadeSolicitada: "Alta",
      autor: { email: "ana@indico.net.br", nome: "Ana Autora" }, anexos: [], versao: 1, versoesAnteriores: [],
      direcionamento: null, andamento: null, paperclip: null, notificacao: null, criadoEm: "2026-11-01T10:00:00Z", atualizadoEm: "2026-11-01T10:00:00Z", enviadoEm: "2026-11-01T10:00:00Z",
    };
    const db = {
      briefings: {
        "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa": {
          ...base, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", protocolo: "BRF-20261101-1000-AAAA", estado: "recusado",
          respostas: { solicitante: "Ana Autora", cliente: "BTB", projId: "btb", pecas: "texto antigo no lugar da tabela", campo_removido: "Resposta do modelo antigo", titulo: "Antigo" },
          decisoes: [{ versao: 1, resultado: "recusado", motivo: "Faltou o contexto.", por: "patrick.ueda@indico.net.br", em: "2026-11-02T10:00:00Z" }],
          eventos: [{ em: "2026-11-02T10:00:00Z", por: "patrick.ueda@indico.net.br", tipo: "recusado", de: "aguardando_aprovacao", para: "recusado" }],
        },
      },
      funcionarios: {}, sessoes: {}, linksLogin: {},
    };
    fs.writeFileSync(path.join(dir, "briefings.json"), JSON.stringify(db));
    portal = await startPortal({ dir });
    ana = await portal.login("ana@indico.net.br");
    po = await portal.login(PO);
  });
  after(async () => { await portal.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

  test("recusado vira ajustes_solicitados; decisão antiga vira 'ajustes' com o motivo como comentário", async () => {
    const d = await ana.request("GET", "/api/briefings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    assert.equal(d.status, 200, d.text);
    assert.equal(d.body.estado, "ajustes_solicitados");
    assert.equal(d.body.decisoes[0].resultado, "ajustes");
    assert.equal(d.body.decisoes[0].comentario, "Faltou o contexto.");
    assert.equal(d.body.ajustesPedidos.comentario, "Faltou o contexto.");
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "briefings.json"), "utf8")).versaoEsquema ?? 2, 2);
  });

  test("briefing do modelo anterior abre sem erro e mostra as respostas que sobraram", async () => {
    for (const c of [ana, po]) {
      const d = await c.request("GET", "/api/briefings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
      assert.equal(d.status, 200);
      assert.match(d.body.documentoHtml, /Outras respostas \(modelo anterior\)/);
      assert.match(d.body.documentoHtml, /campo_removido/);
      assert.match(d.body.documentoHtml, /Resposta do modelo antigo/);
    }
  });
});
