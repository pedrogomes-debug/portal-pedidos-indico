/*
 * Visões dos briefings: o que cada pessoa pode ver, datas em America/Sao_Paulo, "atrasado"
 * (calculado na hora, nunca gravado), protocolo e o documento do briefing.
 *
 * Regra de acesso: o detalhe só é visto pelo autor, pelo PO e pelo funcionário responsável.
 * Para qualquer outra pessoa a rota responde 404 (e não 403), para não confirmar que existe.
 */

const crypto = require("node:crypto");
const { getTipo, DOC } = require("./briefing-schema");

const TZ = "America/Sao_Paulo";
const OPEN = new Set(["a_fazer", "em_andamento"]);
const ESTADO_LABEL = {
  enviando: "Envio incompleto",
  aguardando_aprovacao: "Aguardando aprovação",
  aprovado: "Aprovado",
  recusado: "Recusado",
};

function parts(date = new Date()) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return Object.fromEntries(f.formatToParts(date).map((p) => [p.type, p.value]));
}

const today = (date) => { const p = parts(date); return `${p.year}-${p.month}-${p.day}`; };

function newProtocolo(date = new Date()) {
  const p = parts(date);
  const rnd = Array.from(crypto.randomBytes(4), (b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("");
  return `BRF-${p.year}${p.month}${p.day}-${p.hour}${p.minute}-${rnd}`;
}

function validDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const isAtrasado = (b, hoje = today()) =>
  b.estado === "aprovado" && OPEN.has(b.andamento) && Boolean(b.direcionamento) && b.direcionamento.prazo < hoje;

function responsavelInfo(b, db) {
  const r = b.direcionamento && b.direcionamento.responsavel;
  if (!r) return null;
  if (r.tipo === "yoda") return { tipo: "yoda", id: "yoda", nome: "Yoda (IA)" };
  const f = db.funcionarios[r.funcionarioId];
  return { tipo: "funcionario", id: r.funcionarioId, nome: f ? f.nome : "(funcionário removido)", email: f ? f.email : null, ativo: f ? f.ativo : false };
}

function canView(b, session) {
  if (!b || !session) return false;
  if (session.isPO) return true;
  if (b.autor.email === session.email) return true;
  const r = b.estado === "aprovado" && b.direcionamento && b.direcionamento.responsavel;
  return Boolean(r && r.tipo === "funcionario" && session.funcionario && r.funcionarioId === session.funcionario.id);
}

function lastDecision(b) {
  return (b.decisoes || [])[b.decisoes.length - 1] || null;
}

// Resumo para listas (fila, meus envios, meus briefings, gantt).
function summary(b, db, { po = false } = {}) {
  const hoje = today();
  const dec = lastDecision(b);
  const pc = b.paperclip || null;
  return {
    id: b.id,
    protocolo: b.protocolo,
    tipo: b.tipo,
    tipoNome: b.tipoNome,
    titulo: b.titulo,
    cliente: b.cliente,
    prioridadeSolicitada: b.prioridadeSolicitada,
    estado: b.estado,
    estadoLabel: ESTADO_LABEL[b.estado] || b.estado,
    versao: b.versao,
    autor: b.autor,
    criadoEm: b.criadoEm,
    enviadoEm: b.enviadoEm || null,
    atualizadoEm: b.atualizadoEm,
    anexosTotal: b.anexos.length,
    motivoRecusa: b.estado === "recusado" && dec && dec.resultado === "recusado" ? dec.motivo : null,
    direcionamento: b.direcionamento ? { inicio: b.direcionamento.inicio, prazo: b.direcionamento.prazo, responsavel: responsavelInfo(b, db) } : null,
    andamento: b.andamento || null,
    atrasado: isAtrasado(b, hoje),
    paperclip: pc ? { identifier: pc.identifier || null, status: pc.status || null, erro: pc.erro || null, erroSync: pc.erroSync || null, sincronizadoEm: pc.sincronizadoEm || null, ...(po && pc.identifier ? { issueId: pc.issueId } : {}) } : null,
    notificacao: po ? b.notificacao || null : undefined,
  };
}

function files(b) {
  return b.anexos.map((a) => ({ name: a.nome }));
}

function docMeta(b, extra) {
  return { protocolo: b.protocolo, quando: b.enviadoEm ? new Date(b.enviadoEm).toLocaleString("pt-BR", { timeZone: TZ }) : "", autorNome: b.autor.nome, autorEmail: b.autor.email, ...extra };
}

function pontosAtencao(b) {
  const tipo = getTipo(b.tipo);
  return tipo ? DOC.pend(tipo, b.respostas, files(b), today()).filter((p) => !p.block).map((p) => p.m) : [];
}

function renderDocHtml(b) {
  const tipo = getTipo(b.tipo);
  if (!tipo) return "";
  return DOC.renderHtml(tipo, b.respostas, files(b), docMeta(b, { status: ESTADO_LABEL[b.estado], pendencias: [] }));
}

function renderDocMarkdown(b) {
  const tipo = getTipo(b.tipo);
  if (!tipo) return "";
  const pend = DOC.pend(tipo, b.respostas, files(b), today()).filter((p) => !p.block);
  return DOC.renderMarkdown(tipo, b.respostas, files(b), docMeta(b, { status: ESTADO_LABEL[b.estado], pendencias: pend }));
}

// Detalhe completo. `viewer` decide o que aparece (histórico e eventos só para PO e autor).
function detail(b, db, session, config) {
  const po = session.isPO;
  const base = summary(b, db, { po });
  const out = {
    ...base,
    documentoHtml: renderDocHtml(b),
    pontosAtencao: po ? pontosAtencao(b) : undefined,
    anexos: b.anexos.map((a) => ({ id: a.id, nome: a.nome, tipo: a.tipo, tamanho: a.tamanho, enviadoEm: a.enviadoEm })),
    decisoes: (b.decisoes || []).map((d) => ({ versao: d.versao, resultado: d.resultado, motivo: d.motivo, por: d.por, em: d.em })),
  };
  if (b.autor.email === session.email) out.respostas = b.respostas; // para "Corrigir e reenviar"
  if (po || b.autor.email === session.email) out.versoesAnteriores = (b.versoesAnteriores || []).map((v) => ({ versao: v.versao, enviadoEm: v.enviadoEm, documentoHtml: renderVersionHtml(b, v) }));
  if (po) {
    out.eventos = b.eventos;
    if (b.paperclip && b.paperclip.identifier) out.paperclip.url = `${config.paperclipUrl}/${String(b.paperclip.identifier).split("-")[0]}/issues/${b.paperclip.identifier}`;
  }
  return out;
}

function renderVersionHtml(b, v) {
  const tipo = getTipo(b.tipo);
  return tipo ? DOC.renderHtml(tipo, v.respostas, files(b), docMeta(b, { status: `Versão ${v.versao}`, quando: "" })) : "";
}

module.exports = { today, newProtocolo, validDate, isAtrasado, responsavelInfo, canView, summary, detail, renderDocMarkdown, ESTADO_LABEL, OPEN, lastDecision };
