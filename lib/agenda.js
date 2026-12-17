/*
 * Kanban e Gantt do PO: montagem dos dados a partir dos briefings aprovados.
 *
 * - Kanban: 6 colunas. "Atrasado" é uma coluna automática (calculada na hora, nunca gravada):
 *   o card atrasado aparece só nela, com a etapa de origem em `etapa`.
 * - Gantt: filtros por equipe, projeto e período; conflitos (mesma equipe, mesma data de entrega,
 *   contados sobre o resultado já filtrado) e entregas por mês.
 */

const views = require("./briefing-views");

const COLUNAS = [
  { id: "a_fazer", nome: "A fazer" },
  { id: "em_andamento", nome: "Em andamento" },
  { id: "aguardando_cliente", nome: "Aguardando aprovação do cliente" },
  { id: "aguardando_itens", nome: "Aguardando itens" },
  { id: "concluido", nome: "Concluído" },
  { id: "atrasado", nome: "Atrasado" },
];

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function filtrar(db, { equipe, projeto, de, ate }) {
  return Object.values(db.briefings)
    .filter((b) => b.estado === "aprovado" && b.direcionamento && b.andamento !== "cancelado")
    .map((b) => ({ b, s: views.summary(b, db, { po: true }) }))
    .filter(({ b, s }) => {
      const d = s.direcionamento;
      if (equipe && d.equipe !== equipe) return false;
      if (projeto && (b.respostas || {}).projId !== projeto) return false;
      if (de && DATE.test(de) && d.prazo < de) return false;
      if (ate && DATE.test(ate) && d.inicio > ate) return false;
      return true;
    })
    .map(({ b, s }) => ({ ...s, projId: (b.respostas || {}).projId || null }));
}

function kanban(db, filtros) {
  const items = filtrar(db, filtros)
    .map((s) => ({ ...s, coluna: s.atrasado ? "atrasado" : s.andamento || "a_fazer", etapa: s.andamento }))
    .sort((a, b) => a.direcionamento.prazo.localeCompare(b.direcionamento.prazo));
  return { hoje: views.today(), colunas: COLUNAS, items };
}

function gantt(db, filtros, { responsavel, tipo, agrupar }) {
  const items = filtrar(db, filtros)
    .filter((s) => (!responsavel || s.direcionamento.responsavel.id === responsavel) && (!tipo || s.tipo === tipo))
    .sort((a, b) => a.direcionamento.inicio.localeCompare(b.direcionamento.inicio) || a.direcionamento.prazo.localeCompare(b.direcionamento.prazo));

  const porDia = new Map();
  for (const s of items) {
    const d = s.direcionamento;
    if (!d.equipe) continue;
    const k = `${d.prazo}|${d.equipe}`;
    porDia.set(k, [...(porDia.get(k) || []), s]);
  }
  const conflitos = [];
  const emConflito = new Set();
  for (const [k, list] of porDia) {
    if (list.length < 2) continue;
    const [data, equipe] = k.split("|");
    conflitos.push({ data, equipe, itens: list.map((s) => ({ id: s.id, titulo: s.titulo })) });
    list.forEach((s) => emConflito.add(s.id));
  }
  conflitos.sort((a, b) => a.data.localeCompare(b.data));

  const meses = new Map();
  for (const s of items) {
    const mes = s.direcionamento.prazo.slice(0, 7);
    meses.set(mes, [...(meses.get(mes) || []), {
      id: s.id, titulo: s.titulo, cliente: s.cliente, equipe: s.direcionamento.equipe, prazo: s.direcionamento.prazo, conflito: emConflito.has(s.id),
    }]);
  }
  const porMes = [...meses].sort((a, b) => a[0].localeCompare(b[0])).map(([mes, entregas]) => ({ mes, entregas: entregas.sort((a, b) => a.prazo.localeCompare(b.prazo)) }));

  return {
    hoje: views.today(),
    agrupar: ["equipe", "responsavel", "projeto"].includes(agrupar) ? agrupar : "projeto",
    items: items.map((s) => ({ ...s, conflito: emConflito.has(s.id) })),
    conflitos,
    porMes,
  };
}

module.exports = { COLUNAS, kanban, gantt };
