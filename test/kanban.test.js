/*
 * Testes do Kanban (6 colunas, "Atrasado" automático), do andamento pelo PO, do Gantt por equipe
 * (conflitos e entregas por mês), da edição de datas e dos projetos ("+ Novo projeto", só PO).
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const { startPortal, validBucket, addDays } = require("./helpers");

const PO = "patrick.ueda@indico.net.br";

describe("kanban, gantt por equipe e projetos", () => {
  let portal, ana, po, carlosF, carlos;
  before(async () => {
    portal = await startPortal();
    ana = await portal.login("ana@indico.net.br");
    po = await portal.login(PO);
    carlosF = (await po.request("POST", "/api/po/funcionarios", { json: { nome: "Carlos Dev", email: "carlos@indico.net.br", equipe: "desenvolvimento" } })).body;
    carlos = await portal.login("carlos@indico.net.br");
  });
  after(async () => { await portal.stop(); });

  async function aprovado(titulo, { equipe = "criacao", inicio = addDays(0), prazo = addDays(5), resp, resumo } = {}) {
    const c = await ana.request("POST", "/api/briefings", { json: validBucket({ titulo }) });
    await ana.request("POST", `/api/briefings/${c.body.id}/enviar`);
    const r = await po.request("POST", `/api/po/briefings/${c.body.id}/aprovar`, { json: { responsavel: resp || { tipo: "funcionario", funcionarioId: carlosF.id }, equipe, inicio, prazo, resumo } });
    assert.equal(r.status, 200, r.text);
    return c.body.id;
  }
  const andamento = (c, url, andamento) => c.request("POST", url, { json: { andamento } });

  test("resumo automático vem da primeira pergunta de contexto e cabe em 280 caracteres", async () => {
    const id = await aprovado("resumo-auto");
    const d = await po.request("GET", `/api/briefings/${id}`);
    assert.ok(d.body.direcionamento.resumo.length > 10 && d.body.direcionamento.resumo.length <= 280);
    const id2 = await aprovado("resumo-manual", { resumo: "Resumo escrito pelo PO." });
    assert.equal((await po.request("GET", `/api/briefings/${id2}`)).body.direcionamento.resumo, "Resumo escrito pelo PO.");
  });

  test("kanban: seis colunas; atrasado aparece só na coluna Atrasado, calculado na hora", async () => {
    const atrasado = await aprovado("kb-atrasado", { inicio: addDays(-10), prazo: addDays(-2) });
    const espera = await aprovado("kb-espera", { inicio: addDays(-10), prazo: addDays(-1) });
    const ok = await aprovado("kb-ok", { prazo: addDays(9) });
    assert.equal((await andamento(po, `/api/po/briefings/${espera}/andamento`, "aguardando_cliente")).status, 200);
    const k = await po.request("GET", "/api/po/kanban");
    assert.equal(k.status, 200);
    assert.deepEqual(k.body.colunas.map((c) => c.id), ["a_fazer", "em_andamento", "aguardando_cliente", "aguardando_itens", "concluido", "atrasado"]);
    const col = (id) => k.body.items.find((i) => i.id === id);
    assert.equal(col(atrasado).coluna, "atrasado");
    assert.equal(col(atrasado).etapa, "a_fazer");
    assert.equal(col(espera).coluna, "atrasado", "quem espera também atrasa");
    assert.equal(col(espera).etapa, "aguardando_cliente");
    assert.equal(col(ok).coluna, "a_fazer");
    // concluir tira do atraso e grava concluidoEm; voltar apaga
    assert.equal((await andamento(po, `/api/po/briefings/${atrasado}/andamento`, "concluido")).status, 200);
    const d = await po.request("GET", `/api/briefings/${atrasado}`);
    assert.ok(d.body.concluidoEm);
    assert.equal((await po.request("GET", "/api/po/kanban")).body.items.find((i) => i.id === atrasado).coluna, "concluido");
    await andamento(po, `/api/po/briefings/${atrasado}/andamento`, "em_andamento");
    assert.equal((await po.request("GET", `/api/briefings/${atrasado}`)).body.concluidoEm, null);
    assert.equal((await andamento(po, `/api/po/briefings/${ok}/andamento`, "atrasado")).status, 400, "não dá para gravar Atrasado");
    assert.equal((await andamento(po, `/api/po/briefings/${ok}/andamento`, "xpto")).status, 400);
  });

  test("funcionário usa os andamentos novos; autor não mexe no Kanban", async () => {
    const id = await aprovado("kb-func");
    assert.equal((await andamento(carlos, `/api/meus-briefings/${id}/andamento`, "aguardando_itens")).status, 200);
    assert.equal((await andamento(ana, `/api/po/briefings/${id}/andamento`, "concluido")).status, 403);
    assert.equal((await po.request("GET", "/api/po/kanban")).body.items.find((i) => i.id === id).coluna, "aguardando_itens");
  });

  test("andamento de briefing do Yoda só vem do Paperclip (409 para o PO)", async () => {
    const id = await aprovado("kb-yoda", { resp: { tipo: "yoda" } });
    const r = await andamento(po, `/api/po/briefings/${id}/andamento`, "concluido");
    assert.equal(r.status, 409);
    assert.match(r.body.error, /vem do Yoda/);
  });

  test("kanban e gantt filtram por equipe, projeto e período", async () => {
    await aprovado("filtro-dev", { equipe: "desenvolvimento", inicio: "2031-01-01", prazo: "2031-01-10" });
    await aprovado("filtro-cri", { equipe: "criacao", inicio: "2031-02-01", prazo: "2031-02-10" });
    const dev = (await po.request("GET", "/api/po/kanban?equipe=desenvolvimento&de=2031-01-01&ate=2031-01-31")).body.items;
    assert.deepEqual(dev.map((i) => i.titulo), ["filtro-dev"]);
    assert.equal((await po.request("GET", "/api/po/gantt?equipe=criacao&de=2031-01-01&ate=2031-12-31")).body.items.every((i) => i.direcionamento.equipe === "criacao"), true);
    assert.equal((await po.request("GET", "/api/po/gantt?projeto=nao-existe")).body.items.length, 0);
    assert.ok((await po.request("GET", "/api/po/gantt?projeto=btb")).body.items.length > 0);
  });

  test("gantt: conflito só da MESMA equipe no mesmo dia, calculado sobre o filtro; entregas por mês", async () => {
    const a = await aprovado("gc-a", { equipe: "criacao", inicio: "2032-03-01", prazo: "2032-03-15" });
    const b = await aprovado("gc-b", { equipe: "criacao", inicio: "2032-03-05", prazo: "2032-03-15" });
    const c = await aprovado("gc-c", { equipe: "desenvolvimento", inicio: "2032-03-05", prazo: "2032-03-15" });
    const g = (await po.request("GET", "/api/po/gantt?de=2032-03-01&ate=2032-03-31")).body;
    assert.equal(g.conflitos.length, 1);
    assert.equal(g.conflitos[0].equipe, "criacao");
    assert.deepEqual(g.conflitos[0].itens.map((i) => i.id).sort(), [a, b].sort());
    assert.equal(g.items.find((i) => i.id === c).conflito, false);
    assert.equal(g.porMes[0].mes, "2032-03");
    assert.equal(g.porMes[0].entregas.length, 3);
    const so = (await po.request("GET", "/api/po/gantt?equipe=desenvolvimento&de=2032-03-01&ate=2032-03-31")).body;
    assert.equal(so.conflitos.length, 0, "filtrado: sem conflito");
    assert.equal(g.agrupar, "projeto");
    assert.equal((await po.request("GET", "/api/po/gantt?agrupar=equipe")).body.agrupar, "equipe");
  });

  test("editar datas depois de aprovado: valida, grava evento e comenta na tarefa do Yoda", async () => {
    const id = await aprovado("datas", { prazo: addDays(5) });
    const patch = (json) => po.request("PATCH", `/api/po/briefings/${id}/direcionamento`, { json });
    assert.equal((await patch({ prazo: addDays(-3) })).status, 400, "prazo antes do início");
    assert.equal((await patch({ equipe: "x" })).status, 400);
    const r = await patch({ prazo: addDays(8), equipe: "desenvolvimento", resumo: "Novo resumo." });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.direcionamento.prazo, addDays(8));
    assert.equal(r.body.direcionamento.equipe, "desenvolvimento");
    assert.ok(r.body.eventos.some((e) => e.tipo === "datas"));
    assert.equal((await ana.request("PATCH", `/api/po/briefings/${id}/direcionamento`, { json: { prazo: addDays(9) } })).status, 403);

    const y = await aprovado("datas-yoda", { resp: { tipo: "yoda" } });
    const r2 = await po.request("PATCH", `/api/po/briefings/${y}/direcionamento`, { json: { inicio: addDays(1), prazo: addDays(12) } });
    assert.equal(r2.status, 200, r2.text);
    await new Promise((res) => setTimeout(res, 300));
    const issue = Object.values(portal.mock.state.issues).find((i) => String(i.title).includes("datas-yoda"));
    const comment = portal.mock.state.calls.find((c) => c.method === "POST" && c.path === `/api/issues/${issue.id}/comments`);
    assert.ok(comment, "comentário na tarefa");
    assert.match(comment.body.body, new RegExp(`prazo ${addDays(12)}`));
  });

  test("não edita datas de briefing que não está aprovado", async () => {
    const c = await ana.request("POST", "/api/briefings", { json: validBucket({ titulo: "nao-aprovado" }) });
    await ana.request("POST", `/api/briefings/${c.body.id}/enviar`);
    assert.equal((await po.request("PATCH", `/api/po/briefings/${c.body.id}/direcionamento`, { json: { prazo: addDays(3) } })).status, 409);
  });

  test("funcionário tem equipe opcional e válida", async () => {
    assert.equal((await po.request("POST", "/api/po/funcionarios", { json: { nome: "Zé Sem", email: "ze@indico.net.br", equipe: "marketing" } })).status, 400);
    const f = await po.request("PATCH", `/api/po/funcionarios/${carlosF.id}`, { json: { equipe: "" } });
    assert.equal(f.body.equipe, "");
    await po.request("PATCH", `/api/po/funcionarios/${carlosF.id}`, { json: { equipe: "desenvolvimento" } });
  });

  test("projetos: só o PO cria; nome repetido (sem acento/maiúscula) devolve o existente; nomes inválidos 400", async () => {
    assert.equal((await ana.request("POST", "/api/briefing/projetos", { json: { nome: "Meu Projeto" } })).status, 403);
    const r = await po.request("POST", "/api/briefing/projetos", { json: { nome: "  Projeto  Ação " } });
    assert.equal(r.status, 201, r.text);
    const again = await po.request("POST", "/api/briefing/projetos", { json: { nome: "projeto acao" } });
    assert.equal(again.status, 200);
    assert.equal(again.body.id, r.body.id);
    assert.equal((await po.request("POST", "/api/briefing/projetos", { json: { nome: "btb" } })).body.id, "btb", "projeto do config também conta");
    for (const nome of ["a", "x".repeat(81), "***", "a/b", "a|b", "100%", ""]) assert.equal((await po.request("POST", "/api/briefing/projetos", { json: { nome } })).status, 400, nome);
    const list = (await ana.request("GET", "/api/briefing/projetos")).body.items;
    assert.ok(list.some((p) => p.id === r.body.id), "qualquer pessoa vê o projeto novo");
    // e um briefing pode usar o projeto novo
    const c = await ana.request("POST", "/api/briefings", { json: validBucket({ projId: r.body.id, cliente: "x" }) });
    assert.equal(c.status, 201, c.text);
    assert.equal((await ana.request("GET", `/api/briefings/${c.body.id}`)).body.cliente, "Projeto Ação");
  });
});
