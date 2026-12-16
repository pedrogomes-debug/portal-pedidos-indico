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
// Etapas em que o trabalho ainda não terminou: passando do prazo, o card vira "Atrasado".
const OPEN = new Set(["a_fazer", "em_andamento", "aguardando_cliente", "aguardando_itens"]);
const ANDAMENTO_LABEL = {
  a_fazer: "A fazer",
  em_andamento: "Em andamento",
  aguardando_cliente: "Aguardando aprovação do cliente",
  aguardando_itens: "Aguardando itens",
  concluido: "Concluído",
  cancelado: "Cancelado",
};
const EQUIPES = { criacao: "Criação", desenvolvimento: "Desenvolvimento" };
const ESTADO_LABEL = {
  enviando: "Envio incompleto",
  aguardando_aprovacao: "Aguardando aprovação",
  ajustes_solicitados: "Ajustes solicitados",
  aprovado: "Aprovado",
  reprovado: "Reprovado",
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

// Resumo automático para o Kanban: primeira pergunta longa de contexto/objetivo, até 280 caracteres.
const RESUMO_KEYS = ["contexto", "descrição", "o que precisa ser ajustado", "tema e objetivo", "objetivo", "para que vai servir", "descrição e modo de uso", "o que será acompanhado"];
function resumoAuto(b) {
  const tipo = getTipo(b.tipo);
  if (!tipo) return "";
  const A = b.respostas || {};
  const q = DOC.visible(tipo, A).find((x) => x.k === "long" && RESUMO_KEYS.some((k) => x.l.toLowerCase().startsWith(k)) && String(A[x.id] || "").trim());
  const txt = q ? String(A[q.id]).replace(/\s+/g, " ").trim() : "";
  if (txt.length <= 280) return txt;
  const cut = txt.slice(0, 279);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > 120 ? cut.slice(0, sp) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

// Trecho "RESUMO:" de uma análise do Gemini (mesma leitura que a tela faz para preencher o campo).
function resumoDaIA(texto) {
  const m = /RESUMO:?\s*([\s\S]*?)\n\s*ESTÁ CLARO/i.exec(String(texto || ""));
  return m ? m[1].trim().slice(0, 280) : "";
}

// Ajustes pedidos na última decisão (só enquanto o briefing espera a correção).
function ajustesPedidos(b) {
  const d = lastDecision(b);
  if (b.estado !== "ajustes_solicitados" || !d || d.resultado !== "ajustes") return null;
  return { versao: d.versao, comentario: d.comentario || null, ajustes: d.ajustes || [], em: d.em };
}

// Resumo para listas (fila, meus envios, meus briefings, gantt).
function summary(b, db, { po = false, autor = false } = {}) {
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
    motivoReprovacao: autor || po ? (b.estado === "reprovado" && dec && dec.resultado === "reprovado" ? dec.comentario : null) : undefined,
    ajustesPedidos: autor || po ? ajustesPedidos(b) : undefined,
    reenviado: b.versao > 1 && b.estado === "aguardando_aprovacao",
    direcionamento: b.direcionamento ? {
      inicio: b.direcionamento.inicio, prazo: b.direcionamento.prazo, responsavel: responsavelInfo(b, db),
      equipe: b.direcionamento.equipe || null, equipeNome: EQUIPES[b.direcionamento.equipe] || null,
      dataAprovacao: b.direcionamento.dataAprovacao || null, resumo: b.direcionamento.resumo || "",
    } : null,
    andamento: b.andamento || null,
    andamentoLabel: ANDAMENTO_LABEL[b.andamento] || null,
    concluidoEm: b.concluidoEm || null,
    atrasado: isAtrasado(b, hoje),
    paperclip: pc ? { identifier: pc.identifier || null, status: pc.status || null, erro: pc.erro || null, erroSync: pc.erroSync || null, sincronizadoEm: pc.sincronizadoEm || null, ...(po && pc.identifier ? { issueId: pc.issueId } : {}) } : null,
    notificacao: po ? b.notificacao || null : undefined,
  };
}

// Anexos no formato do doc.js: {q, name}. Anexos antigos (sem pergunta) valem como "anexos".
function files(b) {
  return b.anexos.map((a) => ({ q: a.pergunta || "anexos", name: a.nome }));
}

// Respostas gravadas com um modelo anterior (chave que não existe mais): ficam visíveis ao PO e ao autor.
function outrasRespostas(b) {
  const tipo = getTipo(b.tipo);
  if (!tipo) return [];
  const known = new Set([...tipo.qs.map((q) => q.id), "projId", "email"]);
  return Object.entries(b.respostas || {})
    .filter(([k, v]) => !known.has(k) && !(v === "" || v == null || (Array.isArray(v) && !v.length)))
    .map(([k, v]) => ({ id: k, texto: typeof v === "string" ? v : JSON.stringify(v) }));
}

const { status: driveStatus } = require("./drive");
const escHtml = DOC.esc;
function outrasHtml(b) {
  const o = outrasRespostas(b);
  if (!o.length) return "";
  return `<h2 style="font-size:18px;margin:18px 0 6px;color:#051e34;border-bottom:2px solid #ff1234;padding-bottom:4px">Outras respostas (modelo anterior)</h2><table style="border-collapse:collapse;width:100%">${o.map((x) => `<tr><td style="border:1px solid #e6e6ec;padding:6px 8px;vertical-align:top" width="38%">${escHtml(x.id)}</td><td style="border:1px solid #e6e6ec;padding:6px 8px">${escHtml(x.texto).replace(/\n/g, "<br>")}</td></tr>`).join("")}</table>`;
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
  return DOC.renderHtml(tipo, b.respostas, files(b), docMeta(b, { status: ESTADO_LABEL[b.estado], pendencias: [] })) + outrasHtml(b);
}

function renderDocMarkdown(b) {
  const tipo = getTipo(b.tipo);
  if (!tipo) return "";
  const pend = DOC.pend(tipo, b.respostas, files(b), today()).filter((p) => !p.block);
  return DOC.renderMarkdown(tipo, b.respostas, files(b), docMeta(b, { status: ESTADO_LABEL[b.estado], pendencias: pend }));
}

// Documento que sai do portal para Gemini e Drive: sem CPF nem número de cartão.
function renderDocRedigido(b) {
  return DOC.redact(renderDocMarkdown(b));
}

// Detalhe completo. `viewer` decide o que aparece (histórico e eventos só para PO e autor).
function detail(b, db, session, config) {
  const po = session.isPO;
  const autor = b.autor.email === session.email;
  const base = summary(b, db, { po, autor });
  const out = {
    ...base,
    documentoHtml: renderDocHtml(b),
    pontosAtencao: po ? pontosAtencao(b) : undefined,
    anexos: b.anexos.map((a) => ({ id: a.id, nome: a.nome, pergunta: a.pergunta || "anexos", tipo: a.tipo, tamanho: a.tamanho, enviadoEm: a.enviadoEm })),
  };
  // Ajustes pedidos e motivo da reprovação: só o autor e o PO (o funcionário responsável não vê).
  if (po || autor) out.decisoes = (b.decisoes || []).map((d) => ({ versao: d.versao, resultado: d.resultado, comentario: d.comentario || null, ajustes: d.ajustes || [], por: d.por, em: d.em, notificacaoAutor: po ? d.notificacaoAutor || null : undefined }));
  if (autor) out.respostas = b.respostas; // para "Corrigir e reenviar"
  if (autor) out.anexosSemPergunta = semPerguntaAtiva(b);
  if (po) out.ia = b.ia || null;
  if (po) out.drive = driveStatus(b);
  if (po || autor) out.versoesAnteriores = (b.versoesAnteriores || []).map((v) => ({ versao: v.versao, enviadoEm: v.enviadoEm, documentoHtml: renderVersionHtml(b, v) }));
  if (po) {
    const tipo = getTipo(b.tipo);
    out.campos = tipo ? DOC.visible(tipo, b.respostas || {}).map((q) => ({ id: q.id, l: q.l })) : []; // para "Ajustes por campo"
    out.resumoAuto = resumoAuto(b);
    out.eventos = b.eventos;
    if (b.paperclip && b.paperclip.identifier) out.paperclip.url = `${config.paperclipUrl}/${String(b.paperclip.identifier).split("-")[0]}/issues/${b.paperclip.identifier}`;
  }
  return out;
}

function renderVersionHtml(b, v) {
  const tipo = getTipo(b.tipo);
  return tipo ? DOC.renderHtml(tipo, v.respostas, files(b), docMeta(b, { status: `Versão ${v.versao}`, quando: "" })) : "";
}

// Anexos guardados de uma pergunta que deixou de aceitar anexo (a resposta mudou): não contam no documento.
function semPerguntaAtiva(b) {
  const tipo = getTipo(b.tipo);
  if (!tipo) return [];
  const act = new Set(DOC.activeFiles(tipo, b.respostas || {}, files(b)).map((f) => `${f.q}|${f.name}`));
  return b.anexos.filter((a) => !act.has(`${a.pergunta || "anexos"}|${a.nome}`)).map((a) => ({ id: a.id, nome: a.nome }));
}

module.exports = { ANDAMENTO_LABEL, EQUIPES, resumoAuto, resumoDaIA, renderDocRedigido, ajustesPedidos, outrasRespostas, files, today, newProtocolo, validDate, isAtrasado, responsavelInfo, canView, summary, detail, renderDocMarkdown, ESTADO_LABEL, OPEN, lastDecision };
