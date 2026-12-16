/*
 * Testes da integração com o Yoda: aprovar cria UMA tarefa no Paperclip (simulado) com documento,
 * início, prazo e anexos; "Tentar de novo" não duplica; o status volta para o portal; a chave do
 * Paperclip nunca aparece em respostas nem em logs.
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startPortal, validBucket, validAjuste, Q_ANEXO, PNG, API_KEY, YODA_ID, addDays } = require("./helpers");
const { PRIORITY, STATUS_TO_ANDAMENTO } = require("../lib/yoda");

const PO = "patrick.ueda@indico.net.br";

describe("integração com o Yoda", () => {
  let portal, ana, po, carlos, carlosF;
  const seen = []; // todo texto de resposta, para procurar a chave

  before(async () => {
    portal = await startPortal();
    ana = await portal.login("ana@indico.net.br");
    po = await portal.login(PO);
    carlosF = (await po.request("POST", "/api/po/funcionarios", { json: { nome: "Carlos Dev", email: "carlos@indico.net.br" } })).body;
    carlos = await portal.login("carlos@indico.net.br");
  });
  after(async () => { await portal.stop(); });

  const issues = () => Object.values(portal.mock.state.issues).filter((i) => String(i.title).startsWith("[Briefing"));
  const post = async (c, url, json) => { const r = await c.request("POST", url, { json }); seen.push(r.text); return r; };

  async function enviado(over, files = []) {
    const c = await ana.request("POST", "/api/briefings", { json: files.length ? validAjuste(over) : validBucket(over) });
    for (const f of files) await ana.request("POST", `/api/briefings/${c.body.id}/anexos?pergunta=${Q_ANEXO}&name=${f}`, { raw: PNG });
    await ana.request("POST", `/api/briefings/${c.body.id}/enviar`);
    return c.body;
  }
  const paraYoda = (id, over = {}) => post(po, `/api/po/briefings/${id}/aprovar`, { responsavel: { tipo: "yoda" }, equipe: "criacao", inicio: addDays(1), prazo: addDays(7), ...over });
  const issueOf = (detail) => portal.mock.state.issues[detail.body.paperclip.issueId];
  const rewriteSync = (id, iso) => {
    const file = path.join(portal.dataDir, "briefings.json");
    const db = JSON.parse(fs.readFileSync(file, "utf8"));
    db.briefings[id].paperclip.sincronizadoEm = iso;
    fs.writeFileSync(file, JSON.stringify(db));
  };

  test("aprovar para o Yoda cria uma tarefa atribuída a ele, com título, documento, início, prazo e anexos", async () => {
    const b = await enviado({ titulo: "bucket-para-o-yoda" }, ["a.png", "b.png"]);
    const r = await paraYoda(b.id, { inicio: "2031-03-04", prazo: "2031-03-20" });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.estado, "aprovado");
    assert.equal(r.body.andamento, "a_fazer");
    assert.equal(r.body.paperclip.erro, null);
    assert.match(r.body.paperclip.identifier, /^IND-\d+$/);

    assert.equal(issues().length, 1);
    const issue = issues()[0];
    assert.equal(issue.assigneeAgentId, YODA_ID);
    assert.equal(issue.status, "todo");
    assert.equal(issue.priority, "medium");
    assert.equal(issue.title, `[Briefing ${b.protocolo}] bucket-para-o-yoda`);
    assert.match(issue.description, /Início:\*\* 2031-03-04/);
    assert.match(issue.description, /Prazo:\*\* 2031-03-20/);
    assert.match(issue.description, /Trocar o texto do botão/);
    assert.match(issue.description, /a\.png\nb\.png/, "anexos listados na pergunta");
    assert.match(issue.description, new RegExp(`/po#/b/${b.id}`));
    const atts = portal.mock.state.attachments[issue.id];
    assert.deepEqual(atts.map((a) => a.originalFilename).sort(), ["a.png", "b.png"]);
    const calls = portal.mock.state.calls.filter((c) => c.path.includes(issue.id) || (c.method === "POST" && c.path.endsWith("/issues") && c.body.title === issue.title));
    assert.ok(calls.length >= 3);
    for (const c of calls) assert.equal(c.auth, `Bearer ${API_KEY}`);
  });

  test("falha ao criar a tarefa: aprovação vale, erro visível, tentar de novo cria uma só", async () => {
    const b = await enviado({ titulo: "falha-na-criacao" }, ["x.png"]);
    const before = issues().length;
    portal.mock.state.failures.push({ match: "POST /api/companies", times: 1 });
    const r = await paraYoda(b.id);
    assert.equal(r.status, 200);
    assert.equal(r.body.estado, "aprovado");
    assert.match(r.body.paperclip.erro, /não criada/);
    assert.equal(issues().length, before);

    const again = await post(po, `/api/po/briefings/${b.id}/yoda/tentar`);
    assert.equal(again.status, 200);
    assert.equal(again.body.paperclip.erro, null);
    assert.equal(issues().length, before + 1);
    const issue = issueOf(await po.request("GET", `/api/briefings/${b.id}`));
    assert.equal(portal.mock.state.attachments[issue.id].length, 1);

    // tentar de novo depois de pronto não cria nada
    await post(po, `/api/po/briefings/${b.id}/yoda/tentar`);
    assert.equal(issues().length, before + 1);
    assert.equal(portal.mock.state.attachments[issue.id].length, 1);
  });

  test("falha no meio dos anexos: tarefa fica criada, o botão retoma só o que faltou", async () => {
    const b = await enviado({ titulo: "falha-anexo-2" }, ["um.png", "dois.png", "tres.png"]);
    const before = issues().length;
    portal.mock.state.failures.push({ match: "attachments", times: 1, skip: 1 }); // o 1º anexo passa, o 2º falha
    const r = await paraYoda(b.id);
    assert.equal(r.status, 200);
    assert.equal(r.body.estado, "aprovado");
    assert.match(r.body.paperclip.erro, /anexo "dois.png"/);
    assert.equal(issues().length, before + 1);
    const issue = issueOf(await po.request("GET", `/api/briefings/${b.id}`));
    assert.deepEqual(portal.mock.state.attachments[issue.id].map((a) => a.originalFilename), ["um.png"]);

    const retry = await post(po, `/api/po/briefings/${b.id}/yoda/tentar`);
    assert.equal(retry.body.paperclip.erro, null);
    assert.equal(issues().length, before + 1, "sem tarefa duplicada");
    assert.deepEqual(portal.mock.state.attachments[issue.id].map((a) => a.originalFilename).sort(), ["dois.png", "tres.png", "um.png"]);
    await post(po, `/api/po/briefings/${b.id}/yoda/tentar`);
    assert.equal(portal.mock.state.attachments[issue.id].length, 3, "sem anexo duplicado");
  });

  test("duas tentativas ao mesmo tempo não duplicam a tarefa", async () => {
    const b = await enviado({ titulo: "tentativas-juntas" });
    portal.mock.state.failures.push({ match: "POST /api/companies", times: 1 });
    await paraYoda(b.id);
    const before = issues().length;
    await Promise.all([post(po, `/api/po/briefings/${b.id}/yoda/tentar`), post(po, `/api/po/briefings/${b.id}/yoda/tentar`)]);
    assert.equal(issues().length, before + 1);
  });

  test("o status da tarefa volta para o portal (ao pedir, ao abrir e pela consulta periódica)", async () => {
    const b = await enviado({ titulo: "status-volta" });
    await paraYoda(b.id);
    const issue = issueOf(await po.request("GET", `/api/briefings/${b.id}`));
    const setStatus = (status) => fetch(`http://localhost:${portal.mock.port}/__set-status`, { method: "POST", body: JSON.stringify({ id: issue.id, status }) });

    await setStatus("in_progress");
    let d = await post(po, `/api/po/briefings/${b.id}/sincronizar`);
    assert.equal(d.body.andamento, "em_andamento");
    assert.equal(d.body.paperclip.status, "in_progress");
    await setStatus("blocked");
    assert.equal((await post(po, `/api/po/briefings/${b.id}/sincronizar`)).body.andamento, "em_andamento");
    await setStatus("done");
    assert.equal((await post(po, `/api/po/briefings/${b.id}/sincronizar`)).body.andamento, "concluido");

    // ao abrir (sem forçar): só consulta se passou mais de 1 min desde a última
    await setStatus("todo");
    assert.equal((await po.request("GET", `/api/briefings/${b.id}`)).body.andamento, "concluido", "dentro do intervalo mínimo não consulta");
    rewriteSync(b.id, new Date(Date.now() - 5 * 60 * 1000).toISOString());
    assert.equal((await po.request("GET", `/api/briefings/${b.id}`)).body.andamento, "a_fazer", "passou 1 min: consulta ao abrir");

    // quem não é PO não consegue sincronizar
    assert.equal((await post(ana, `/api/po/briefings/${b.id}/sincronizar`)).status, 403);
    const ev = (await po.request("GET", `/api/briefings/${b.id}`)).body.eventos.filter((e) => e.tipo === "andamento");
    assert.deepEqual(ev.map((e) => e.para), ["em_andamento", "concluido", "a_fazer"]);
  });

  test("cancelada no Paperclip: andamento 'cancelado' e some do Gantt", async () => {
    const b = await enviado({ titulo: "cancelado" });
    await paraYoda(b.id);
    const issue = issueOf(await po.request("GET", `/api/briefings/${b.id}`));
    await fetch(`http://localhost:${portal.mock.port}/__set-status`, { method: "POST", body: JSON.stringify({ id: issue.id, status: "cancelled" }) });
    const d = await post(po, `/api/po/briefings/${b.id}/sincronizar`);
    assert.equal(d.body.andamento, "cancelado");
    const g = await po.request("GET", "/api/po/gantt");
    assert.ok(!g.body.items.some((x) => x.id === b.id));
  });

  test("o andamento do Yoda só vem do Paperclip: funcionário não altera e o mapeamento é o do desenho", async () => {
    const b = await enviado({ titulo: "so-paperclip" });
    await paraYoda(b.id);
    assert.equal((await post(carlos, `/api/meus-briefings/${b.id}/andamento`, { andamento: "concluido" })).status, 404);
    assert.equal((await post(po, `/api/po/briefings/${b.id}/reenviar-email`)).status, 409);
    assert.deepEqual(STATUS_TO_ANDAMENTO, { backlog: "a_fazer", todo: "a_fazer", in_progress: "em_andamento", in_review: "em_andamento", blocked: "em_andamento", done: "concluido", cancelled: "cancelado" });
    assert.deepEqual(PRIORITY, { Baixa: "low", Média: "medium", Alta: "high", Crítica: "critical" });
    // briefing de funcionário não tem tentar/sincronizar
    const c = await enviado({ titulo: "de-funcionario" });
    await post(po, `/api/po/briefings/${c.id}/aprovar`, { responsavel: { tipo: "funcionario", funcionarioId: carlosF.id }, equipe: "criacao", inicio: addDays(1), prazo: addDays(4) });
    assert.equal((await post(po, `/api/po/briefings/${c.id}/yoda/tentar`)).status, 409);
    assert.equal((await post(po, `/api/po/briefings/${c.id}/sincronizar`)).status, 409);
  });

  test("a chave do Paperclip não aparece em nenhuma resposta, nos logs nem nos dados", async () => {
    const b = await enviado({ titulo: "vazamento" }, ["a.png"]);
    portal.mock.state.failures.push({ match: "attachments", times: 1 });
    seen.push((await paraYoda(b.id)).text);
    seen.push((await po.request("GET", `/api/briefings/${b.id}`)).text);
    seen.push((await po.request("GET", "/api/po/briefings?estado=todos")).text);
    seen.push((await po.request("GET", "/api/po/gantt")).text);
    for (const t of seen) assert.ok(!String(t).includes(API_KEY));
    assert.ok(!portal.logs().includes(API_KEY), "logs do portal");
    assert.ok(!fs.readFileSync(path.join(portal.dataDir, "briefings.json"), "utf8").includes(API_KEY), "arquivo de dados");
    for (const f of ["briefing.html", "po.html", "meus-briefings.html"]) {
      assert.ok(!(await (await fetch(`${portal.base}/${f.replace(".html", "")}`)).text()).includes(API_KEY));
    }
  });
});

describe("consulta periódica", () => {
  let portal, ana, po;
  before(async () => {
    portal = await startPortal({ env: { BRIEFING_SYNC_INTERVAL_MS: "300" } });
    ana = await portal.login("ana@indico.net.br");
    po = await portal.login(PO);
  });
  after(async () => { await portal.stop(); });

  test("o portal atualiza sozinho o andamento dos briefings do Yoda em até um ciclo", async () => {
    const c = await ana.request("POST", "/api/briefings", { json: validBucket() });
    await ana.request("POST", `/api/briefings/${c.body.id}/enviar`);
    await po.request("POST", `/api/po/briefings/${c.body.id}/aprovar`, { json: { responsavel: { tipo: "yoda" }, equipe: "criacao", inicio: addDays(1), prazo: addDays(5) } });
    const issue = Object.values(portal.mock.state.issues).find((i) => String(i.title).startsWith("[Briefing"));
    await fetch(`http://localhost:${portal.mock.port}/__set-status`, { method: "POST", body: JSON.stringify({ id: issue.id, status: "done" }) });
    const file = path.join(portal.dataDir, "briefings.json");
    const db = JSON.parse(fs.readFileSync(file, "utf8"));
    db.briefings[c.body.id].paperclip.sincronizadoEm = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    fs.writeFileSync(file, JSON.stringify(db));
    let andamento;
    for (let i = 0; i < 30 && andamento !== "concluido"; i++) {
      await new Promise((r) => setTimeout(r, 200));
      andamento = JSON.parse(fs.readFileSync(file, "utf8")).briefings[c.body.id].andamento;
    }
    assert.equal(andamento, "concluido");
  });
});
