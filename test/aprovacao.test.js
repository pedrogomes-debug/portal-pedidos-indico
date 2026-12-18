/*
 * Testes da decisão do PO: aprovar (equipe, início, prazo, responsável), pedir ajustes, correção e
 * reenvio, lista de funcionários, e-mail ao funcionário e "Meus briefings".
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const { startPortal, validBucket, validAjuste, Q_ANEXO, PNG, addDays } = require("./helpers");

const PO = "patrick.ueda@indico.net.br";

describe("aprovação, recusa e funcionários", () => {
  let portal, ana, po, carlos, diana, carlosF, dianaF;
  before(async () => {
    portal = await startPortal();
    ana = await portal.login("ana@indico.net.br");
    po = await portal.login(PO);
    carlosF = (await po.request("POST", "/api/admin/usuarios", { json: { nome: "Carlos Dev", email: "Carlos@indico.net.br" } })).body;
    dianaF = (await po.request("POST", "/api/admin/usuarios", { json: { nome: "Diana Dev", email: "diana@indico.net.br" } })).body;
    carlos = await portal.login("carlos@indico.net.br");
    diana = await portal.login("diana@indico.net.br");
  });
  after(async () => { await portal.stop(); });

  async function enviado(over, files = []) {
    const c = await ana.request("POST", "/api/briefings", { json: files.length ? validAjuste(over) : validBucket(over) });
    assert.equal(c.status, 201, c.text);
    for (const f of files) await ana.request("POST", `/api/briefings/${c.body.id}/anexos?pergunta=${Q_ANEXO}&name=${f}`, { raw: PNG });
    assert.equal((await ana.request("POST", `/api/briefings/${c.body.id}/enviar`)).status, 200);
    return c.body.id;
  }
  const aprovar = (id, json) => po.request("POST", `/api/po/briefings/${id}/aprovar`, { json });
  const direc = (f, over = {}) => ({ responsavel: { tipo: "funcionario", funcionarioId: f.id }, equipe: "criacao", inicio: addDays(1), prazo: addDays(10), ...over });

  test("lista de funcionários: cadastro, e-mail único e normalizado, desativar", async () => {
    assert.equal(carlosF.email, "carlos@indico.net.br");
    assert.equal(carlosF.ativo, true);
    assert.equal((await po.request("POST", "/api/admin/usuarios", { json: { nome: "Outro", email: "CARLOS@indico.net.br" } })).status, 409);
    assert.equal((await po.request("POST", "/api/admin/usuarios", { json: { nome: "", email: "x@indico.net.br" } })).status, 400);
    assert.equal((await po.request("POST", "/api/admin/usuarios", { json: { nome: "Sem email", email: "isso-nao-e-email" } })).status, 400);
    const list = await po.request("GET", "/api/po/funcionarios");
    assert.deepEqual(list.body.items.filter((f) => /carlos|diana/.test(f.email)).map((f) => f.nome).sort(), ["Carlos Dev", "Diana Dev"]);
  });

  test("aprovar exige responsável, início e prazo válidos, com prazo depois do início", async () => {
    const id = await enviado();
    assert.equal((await aprovar(id, {})).status, 400);
    assert.equal((await aprovar(id, direc(carlosF, { equipe: "marketing" }))).status, 400, "equipe desconhecida");
    assert.equal((await aprovar(id, direc(carlosF, { equipe: undefined }))).status, 400, "equipe obrigatória");
    assert.equal((await aprovar(id, direc(carlosF, { dataAprovacao: addDays(3) }))).status, 400, "data de aprovação futura");
    assert.equal((await aprovar(id, direc(carlosF, { resumo: "x".repeat(281) }))).status, 400);
    assert.equal((await aprovar(id, direc(carlosF, { inicio: undefined }))).status, 400);
    assert.equal((await aprovar(id, direc(carlosF, { prazo: "31/12/2026" }))).status, 400);
    assert.equal((await aprovar(id, direc(carlosF, { inicio: "2026-02-30" }))).status, 400);
    assert.equal((await aprovar(id, direc(carlosF, { inicio: addDays(5), prazo: addDays(2) }))).status, 400);
    assert.equal((await aprovar(id, { ...direc(carlosF), responsavel: { tipo: "funcionario", funcionarioId: "11111111-1111-4111-8111-111111111111" } })).status, 400);
    assert.equal((await aprovar(id, { ...direc(carlosF), responsavel: { tipo: "alien" } })).status, 400);
    const detail = await po.request("GET", `/api/briefings/${id}`);
    assert.equal(detail.body.estado, "aguardando_aprovacao", "nada mudou depois dos erros");
    assert.equal((await aprovar(id, direc(carlosF, { inicio: addDays(3), prazo: addDays(3) }))).status, 200, "prazo no mesmo dia do início vale");
  });

  test("aprovar para um funcionário: estado, e-mail com link e visão em Meus briefings", async () => {
    const id = await enviado({ titulo: "bucket-do-carlos" }, ["a.png"]);
    const before = portal.outbox().length;
    const r = await aprovar(id, direc(carlosF));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.estado, "aprovado");
    assert.equal(r.body.andamento, "a_fazer");
    assert.equal(r.body.direcionamento.responsavel.nome, "Carlos Dev");
    assert.equal(r.body.notificacao.erro, null);
    assert.ok(r.body.notificacao.enviadoEm);

    const mail = portal.outbox().slice(before).find((m) => m.to === "carlos@indico.net.br");
    assert.ok(mail, "e-mail para o funcionário");
    assert.match(mail.subject, /Novo briefing para você: bucket-do-carlos \(BRF-/);
    assert.match(mail.text, new RegExp(`/meus-briefings#/${id}`));
    assert.doesNotMatch(mail.text, /Guardar as bases/, "o e-mail não leva o conteúdo do briefing");
    assert.doesNotMatch(mail.subject, /[\r\n]/);

    const mine = await carlos.request("GET", "/api/meus-briefings");
    assert.equal(mine.status, 200);
    assert.ok(mine.body.items.some((b) => b.id === id));
    assert.ok(mine.body.items.every((b) => b.direcionamento.responsavel.id === carlosF.id), "só os dele");
    assert.equal((await diana.request("GET", "/api/meus-briefings")).body.items.length, 0);
    // o responsável abre o briefing completo e baixa o anexo, mas não vê o histórico interno
    const d = await carlos.request("GET", `/api/briefings/${id}`);
    assert.equal(d.status, 200);
    assert.equal(d.body.eventos, undefined);
    const dl = await carlos.request("GET", `/api/briefings/${id}/anexos/${d.body.anexos[0].id}`);
    assert.equal(dl.status, 200);
    assert.equal((await diana.request("GET", `/api/briefings/${id}`)).status, 404);
  });

  test("o funcionário atualiza o andamento; outro funcionário recebe 404; evento registrado", async () => {
    const id = await enviado();
    await aprovar(id, direc(carlosF));
    const set = (c, andamento) => c.request("POST", `/api/meus-briefings/${id}/andamento`, { json: { andamento } });
    assert.equal((await set(carlos, "em_andamento")).body.andamento, "em_andamento");
    assert.equal((await set(diana, "concluido")).status, 404);
    assert.equal((await set(ana, "concluido")).status, 404, "quem não é a pessoa responsável");
    assert.equal((await set(carlos, "cancelado")).status, 400, "valor fora da lista");
    assert.equal((await set(carlos, "concluido")).body.andamento, "concluido");
    const d = await po.request("GET", `/api/briefings/${id}`);
    assert.equal(d.body.andamento, "concluido");
    const ev = d.body.eventos.filter((e) => e.tipo === "andamento");
    assert.deepEqual(ev.map((e) => [e.por, e.de, e.para]), [["carlos@indico.net.br", "a_fazer", "em_andamento"], ["carlos@indico.net.br", "em_andamento", "concluido"]]);
  });

  test("aprovar ou reprovar de novo (fora de 'aguardando') responde 409", async () => {
    const id = await enviado();
    assert.equal((await aprovar(id, direc(carlosF))).status, 200);
    assert.equal((await aprovar(id, direc(dianaF))).status, 409);
    assert.equal((await po.request("POST", `/api/po/briefings/${id}/reprovar`, { json: { motivo: "Motivo suficientemente longo" } })).status, 409);
    const id2 = await enviado();
    assert.equal((await po.request("POST", `/api/po/briefings/${id2}/reprovar`, { json: { motivo: "Motivo suficientemente longo" } })).status, 200);
    assert.equal((await po.request("POST", `/api/po/briefings/${id2}/reprovar`, { json: { motivo: "Motivo suficientemente longo" } })).status, 409);
    assert.equal((await aprovar(id2, direc(carlosF))).status, 409);
  });

  test("duas aprovações ao mesmo tempo: só uma vale", async () => {
    const id = await enviado();
    const rs = await Promise.all([aprovar(id, direc(carlosF)), aprovar(id, direc(dianaF))]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  });

  test("pedir ajustes exige comentário ou ajuste; o autor vê, corrige e reenvia (versão 2 na fila)", async () => {
    const id = await enviado({ titulo: "bucket-ajustes" });
    const pedir = (json) => po.request("POST", `/api/po/briefings/${id}/pedir-ajustes`, { json });
    assert.equal((await pedir({})).status, 400);
    assert.equal((await pedir({ comentario: "   " })).status, 400);
    assert.equal((await pedir({ ajustes: [{ campo: "inexistente", texto: "x" }] })).status, 400);
    assert.equal((await pedir({ ajustes: [{ campo: "funcao", texto: "" }] })).status, 400);
    assert.equal((await po.request("GET", `/api/briefings/${id}`)).body.estado, "aguardando_aprovacao");

    const r = await pedir({ comentario: "Faltou detalhar o acesso.", ajustes: [{ campo: "funcao", texto: "Explique melhor para que serve." }] });
    assert.equal(r.status, 200);
    assert.equal(r.body.estado, "ajustes_solicitados");

    const mine = (await ana.request("GET", "/api/briefings/meus")).body.items.find((b) => b.id === id);
    assert.equal(mine.estado, "ajustes_solicitados");
    assert.equal(mine.ajustesPedidos.ajustes[0].campo, "funcao");
    assert.ok(!(await po.request("GET", "/api/po/briefings")).body.items.some((b) => b.id === id), "saiu da fila");

    const novo = validBucket({ titulo: "bucket-corrigido", funcao: "Guardar as bases do cliente. Aprovação do acesso feita pelo gerente de projeto." }).respostas;
    assert.equal((await ana.request("PUT", `/api/briefings/${id}`, { json: { respostas: novo } })).status, 200);
    const sent = await ana.request("POST", `/api/briefings/${id}/enviar`);
    assert.equal(sent.status, 200);
    assert.equal(sent.body.versao, 2);
    assert.equal(sent.body.estado, "aguardando_aprovacao");
    const fila = (await po.request("GET", "/api/po/briefings")).body.items.find((b) => b.id === id);
    assert.equal(fila.versao, 2);
    assert.equal(fila.reenviado, true);
    const d = await po.request("GET", `/api/briefings/${id}`);
    assert.equal(d.body.versoesAnteriores.length, 1);
    assert.match(d.body.versoesAnteriores[0].documentoHtml, /bucket-ajustes/);
    assert.deepEqual(d.body.decisoes.map((x) => [x.versao, x.resultado]), [[1, "ajustes"]]);
    assert.equal((await aprovar(id, direc(carlosF))).status, 200);
  });

  test("ajustes solicitados: anexos reabrem para o autor", async () => {
    const id = await enviado({}, ["antes.png"]);
    await po.request("POST", `/api/po/briefings/${id}/pedir-ajustes`, { json: { comentario: "Precisa anexar o manual da marca." } });
    assert.equal((await ana.request("POST", `/api/briefings/${id}/anexos?name=manual.png&pergunta=${Q_ANEXO}`, { raw: PNG })).status, 201);
  });

  test("funcionário desativado não pode ser escolhido, mas continua nos briefings antigos", async () => {
    const id = await enviado();
    await aprovar(id, direc(dianaF));
    const off = await po.request("PATCH", `/api/admin/usuarios/${dianaF.id}`, { json: { ativo: false } });
    assert.equal(off.body.ativo, false);
    const id2 = await enviado();
    assert.equal((await aprovar(id2, direc(dianaF))).status, 400);
    const d = await po.request("GET", `/api/briefings/${id}`);
    assert.equal(d.body.direcionamento.responsavel.nome, "Diana Dev");
    assert.equal((await diana.request("GET", "/api/meus-briefings")).status, 401, "a sessão de quem foi desativado cai");
    await po.request("PATCH", `/api/admin/usuarios/${dianaF.id}`, { json: { ativo: true } });
  });

  test("reenviar e-mail grava o resultado; briefing de funcionário fora da lista dá 409", async () => {
    const id = await enviado();
    await aprovar(id, direc(carlosF));
    const before = portal.outbox().length;
    const r = await po.request("POST", `/api/po/briefings/${id}/reenviar-email`);
    assert.equal(r.status, 200);
    assert.equal(portal.outbox().length, before + 1);
    const id2 = await enviado();
    assert.equal((await po.request("POST", `/api/po/briefings/${id2}/reenviar-email`)).status, 409);
  });
});

describe("falha no envio de e-mail", () => {
  let a, b, po, carlosF, id;
  before(async () => {
    // Segundo portal na mesma pasta de dados, com SMTP que não conecta: as sessões do primeiro valem aqui.
    a = await startPortal();
    po = await a.login(PO);
    carlosF = (await po.request("POST", "/api/admin/usuarios", { json: { nome: "Carlos Dev", email: "carlos@indico.net.br" } })).body;
    const ana = await a.login("ana@indico.net.br");
    const c = await ana.request("POST", "/api/briefings", { json: validBucket() });
    id = c.body.id;
    await ana.request("POST", `/api/briefings/${id}/enviar`);
    b = await startPortal({ dir: a.dataDir, mock: a.mock, env: { SMTP_HOST: "127.0.0.1", SMTP_PORT: "1", SMTP_USER: "u", SMTP_PASS: "p", MAIL_FROM: "Portal <portal@indico.net.br>" } });
  });
  after(async () => { await b.stop(); await a.stop(); });

  test("a aprovação continua valendo e o erro fica gravado para o PO reenviar", async () => {
    const poB = b.client(po.cookie);
    const r = await poB.request("POST", `/api/po/briefings/${id}/aprovar`, { json: { responsavel: { tipo: "funcionario", funcionarioId: carlosF.id }, equipe: "criacao", inicio: addDays(1), prazo: addDays(5) } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.estado, "aprovado");
    assert.equal(r.body.notificacao.enviadoEm, null);
    assert.match(r.body.notificacao.erro, /e-mail/i);
  });
});
