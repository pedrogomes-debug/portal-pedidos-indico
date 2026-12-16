/*
 * Testes do Gantt: só aprovados e não cancelados, atrasado calculado na hora, filtros por
 * responsável e tipo, e acesso restrito ao PO.
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const { startPortal, validBucket, validBeneficio, addDays } = require("./helpers");

describe("gantt", () => {
  let portal, ana, po, carlos, carlosF, dianaF;
  const ids = {};
  before(async () => {
    portal = await startPortal();
    ana = await portal.login("ana@indico.net.br");
    po = await portal.login("patrick.ueda@indico.net.br");
    carlosF = (await po.request("POST", "/api/po/funcionarios", { json: { nome: "Carlos Dev", email: "carlos@indico.net.br" } })).body;
    dianaF = (await po.request("POST", "/api/po/funcionarios", { json: { nome: "Diana Dev", email: "diana@indico.net.br" } })).body;
    carlos = await portal.login("carlos@indico.net.br");
  });
  after(async () => { await portal.stop(); });

  async function enviado(payload) {
    const c = await ana.request("POST", "/api/briefings", { json: payload });
    assert.equal(c.status, 201, c.text);
    await ana.request("POST", `/api/briefings/${c.body.id}/enviar`);
    return c.body.id;
  }
  const aprovar = (id, responsavel, inicio, prazo) => po.request("POST", `/api/po/briefings/${id}/aprovar`, { json: { responsavel, equipe: "criacao", inicio, prazo } });
  const gantt = (q = "") => po.request("GET", `/api/po/gantt${q}`);

  test("sem briefings: lista vazia com data de hoje e filtros", async () => {
    const g = await gantt();
    assert.equal(g.status, 200);
    assert.deepEqual(g.body.items, []);
    assert.match(g.body.hoje, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(g.body.filtros.tipos.some((t) => t.id === "bucket"));
    assert.ok(g.body.filtros.responsaveis.some((r) => r.id === "yoda"));
  });

  test("só entram briefings aprovados (nem fila, nem recusados)", async () => {
    ids.atrasado = await enviado(validBucket({ titulo: "atrasado-a-fazer" }));
    ids.concluidoVencido = await enviado(validBucket({ titulo: "concluido-vencido" }));
    ids.futuro = await enviado(validBeneficio({ titulo: "beneficio-futuro" }));
    ids.yoda = await enviado(validBucket({ titulo: "do-yoda" }));
    ids.fila = await enviado(validBucket({ titulo: "ainda-na-fila" }));
    ids.recusado = await enviado(validBucket({ titulo: "recusado" }));
    await po.request("POST", `/api/po/briefings/${ids.recusado}/reprovar`, { json: { motivo: "Motivo da recusa com tamanho ok." } });
    const c = { tipo: "funcionario", funcionarioId: carlosF.id };
    assert.equal((await aprovar(ids.atrasado, c, addDays(-10), addDays(-3))).status, 200);
    assert.equal((await aprovar(ids.concluidoVencido, c, addDays(-10), addDays(-3))).status, 200);
    assert.equal((await aprovar(ids.futuro, { tipo: "funcionario", funcionarioId: dianaF.id }, addDays(2), addDays(9))).status, 200);
    assert.equal((await aprovar(ids.yoda, { tipo: "yoda" }, addDays(1), addDays(6))).status, 200);
    const g = await gantt();
    assert.deepEqual(g.body.items.map((i) => i.titulo).sort(), ["atrasado-a-fazer", "beneficio-futuro", "concluido-vencido", "do-yoda"]);
    assert.ok(!g.body.items.some((i) => [ids.fila, ids.recusado].includes(i.id)));
  });

  test("atrasado = prazo vencido e não concluído (calculado na hora)", async () => {
    await carlos.request("POST", `/api/meus-briefings/${ids.concluidoVencido}/andamento`, { json: { andamento: "concluido" } });
    const by = Object.fromEntries((await gantt()).body.items.map((i) => [i.titulo, i]));
    assert.equal(by["atrasado-a-fazer"].atrasado, true);
    assert.equal(by["atrasado-a-fazer"].andamento, "a_fazer");
    assert.equal(by["concluido-vencido"].atrasado, false);
    assert.equal(by["concluido-vencido"].andamento, "concluido");
    assert.equal(by["beneficio-futuro"].atrasado, false);
    assert.equal(by["do-yoda"].atrasado, false);
    // em andamento e vencido continua atrasado
    await carlos.request("POST", `/api/meus-briefings/${ids.atrasado}/andamento`, { json: { andamento: "em_andamento" } });
    const again = (await gantt()).body.items.find((i) => i.id === ids.atrasado);
    assert.equal(again.atrasado, true);
    assert.equal(again.andamento, "em_andamento");
  });

  test("cada item traz início, prazo, responsável, tipo e protocolo para a barra e o clique", async () => {
    const i = (await gantt()).body.items.find((x) => x.id === ids.futuro);
    assert.equal(i.direcionamento.inicio, addDays(2));
    assert.equal(i.direcionamento.prazo, addDays(9));
    assert.equal(i.direcionamento.responsavel.nome, "Diana Dev");
    assert.equal(i.tipo, "beneficio");
    assert.match(i.protocolo, /^BRF-/);
    assert.equal(i.estado, "aprovado");
  });

  test("filtros por responsável e por tipo, sozinhos e combinados", async () => {
    const titles = async (q) => (await gantt(q)).body.items.map((i) => i.titulo).sort();
    assert.deepEqual(await titles(`?responsavel=${carlosF.id}`), ["atrasado-a-fazer", "concluido-vencido"]);
    assert.deepEqual(await titles(`?responsavel=${dianaF.id}`), ["beneficio-futuro"]);
    assert.deepEqual(await titles("?responsavel=yoda"), ["do-yoda"]);
    assert.deepEqual(await titles("?tipo=beneficio"), ["beneficio-futuro"]);
    assert.deepEqual(await titles("?tipo=bucket"), ["atrasado-a-fazer", "concluido-vencido", "do-yoda"]);
    assert.deepEqual(await titles(`?tipo=bucket&responsavel=${carlosF.id}`), ["atrasado-a-fazer", "concluido-vencido"]);
    assert.deepEqual(await titles(`?tipo=beneficio&responsavel=${carlosF.id}`), []);
  });

  test("ordenado por início e acesso restrito ao PO", async () => {
    const inicios = (await gantt()).body.items.map((i) => i.direcionamento.inicio);
    assert.deepEqual(inicios, [...inicios].sort());
    assert.equal((await ana.request("GET", "/api/po/gantt")).status, 403);
    assert.equal((await carlos.request("GET", "/api/po/gantt")).status, 403);
    assert.equal((await portal.client().request("GET", "/api/po/gantt")).status, 401);
  });

  test("com 50 briefings aprovados a resposta continua correta", async () => {
    const batch = await Promise.all(Array.from({ length: 50 }, (_, n) => enviado(validBucket({ titulo: `lote-${n}` }))));
    for (const [n, id] of batch.entries()) assert.equal((await aprovar(id, { tipo: "funcionario", funcionarioId: carlosF.id }, addDays(n % 5), addDays(5 + (n % 7)))).status, 200);
    const g = await gantt("?tipo=bucket");
    assert.equal(g.body.items.filter((i) => i.titulo.startsWith("lote-")).length, 50);
  });
});
