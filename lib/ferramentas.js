/*
 * Catálogo das ferramentas do Indico Hub. O admin escolhe, por pessoa, quais ferramentas ela vê
 * no lobby e pode usar; o servidor confere o acesso em cada rota (auth.requireTool).
 *
 * Para adicionar uma ferramenta nova: inclua aqui (id, nome, descrição, rota) e proteja as rotas
 * dela com `auth.requireTool(req, "<id>")`. A área de administração não é uma ferramenta: é do
 * papel "admin".
 */

const FERRAMENTAS = [
  { id: "briefing", nome: "Indico Briefing", descricao: "Envie briefings para o PO, corrija o que for pedido e acompanhe seus envios.", rota: "/briefing", icone: "briefing" },
  { id: "pedidos", nome: "Pedidos ao Yoda", descricao: "Peça tarefas ao Yoda (IA da Indico) e acompanhe respostas, perguntas e entregas.", rota: "/pedidos", icone: "yoda" },
  { id: "po", nome: "Portal do PO", descricao: "Fila de aprovação dos briefings, direcionamento, Kanban e Gantt por equipe.", rota: "/po", icone: "po" },
];

const IDS = new Set(FERRAMENTAS.map((f) => f.id));
const ORDEM = new Map(FERRAMENTAS.map((f, i) => [f.id, i]));
const PADRAO = ["briefing", "pedidos"];

const byId = (id) => FERRAMENTAS.find((f) => f.id === id) || null;

// Normaliza a lista vinda do admin: só ids conhecidos, sem repetição, na ordem do catálogo.
function parseFerramentas(v, HttpError) {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > FERRAMENTAS.length * 2 || v.some((x) => typeof x !== "string" || !IDS.has(x))) throw new HttpError(400, "Lista de ferramentas inválida.");
  return [...new Set(v)].sort((a, b) => ORDEM.get(a) - ORDEM.get(b));
}

const publicList = (ids) => FERRAMENTAS.filter((f) => ids.includes(f.id)).map(({ id, nome, descricao, rota, icone }) => ({ id, nome, descricao, rota, icone }));

module.exports = { FERRAMENTAS, IDS, PADRAO, byId, parseFerramentas, publicList };
