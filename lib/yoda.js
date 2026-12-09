/*
 * Integração com o Yoda (Paperclip): aprovar um briefing para o Yoda cria UMA tarefa atribuída a
 * ele, com o documento completo, início, prazo, prioridade e anexos. O status da tarefa volta
 * para o portal por consulta periódica (e na hora, quando o PO pede).
 *
 * - Usa a mesma chave do agente "Portal de Pedidos" (config.apiKey, só no servidor). Nada da
 *   chave aparece em resposta, log ou erro gravado.
 * - Idempotente: se já existe issueId a tarefa não é criada de novo; cada anexo enviado é
 *   registrado em `anexosEnviados`, então "Tentar de novo" retoma do passo que falhou.
 * - Uma aprovação nunca é desfeita por falha aqui: o erro fica em `paperclip.erro`.
 * - Para briefings do Yoda o andamento só vem do Paperclip.
 */

const fs = require("node:fs");
const path = require("node:path");
const { UPLOAD_TYPES, extOf } = require("./files");

const PRIORITY = { Baixa: "low", Média: "medium", Alta: "high", Crítica: "critical" };
const STATUS_TO_ANDAMENTO = {
  backlog: "a_fazer", todo: "a_fazer",
  in_progress: "em_andamento", in_review: "em_andamento", blocked: "em_andamento",
  done: "concluido", cancelled: "cancelado",
};
const SYNC_MIN_GAP_MS = 60 * 1000;

function create({ store, paperclip, config, buildDoc, filePath, now = () => new Date() }) {
  const inflight = new Set();

  const setPaperclip = (id, patch) => store.mutate((db) => {
    const b = db.briefings[id];
    if (b) b.paperclip = { ...(b.paperclip || {}), ...patch };
  });

  function taskPayload(b) {
    const d = b.direcionamento;
    const link = `${config.publicUrl}/po#/b/${b.id}`;
    const header = [
      `**Protocolo:** ${b.protocolo} · **Tipo:** ${b.tipoNome} · **Cliente:** ${b.cliente || "-"}`,
      `**Autor:** ${b.autor.nome} (${b.autor.email})`,
      `**Início:** ${d.inicio} · **Prazo:** ${d.prazo} · **Prioridade pedida:** ${b.prioridadeSolicitada || "-"}`,
      `**Briefing no portal:** ${link}`,
      "",
      "---",
      "",
    ].join("\n");
    const footer = "\n\n---\nTarefa criada pelo Portal do PO. O andamento aparece no portal automaticamente.";
    return {
      title: `[Briefing ${b.protocolo}] ${b.titulo}`.slice(0, 200),
      description: header + buildDoc(b) + footer,
      assigneeAgentId: config.yodaAgentId,
      status: "todo",
      priority: PRIORITY[b.prioridadeSolicitada] || "medium",
      ...(config.briefingProjectId ? { projectId: config.briefingProjectId } : {}),
    };
  }

  // Cria a tarefa (se ainda não existe) e envia os anexos que faltam.
  async function ensureTask(id) {
    if (inflight.has(id)) return store.load().briefings[id];
    inflight.add(id);
    try {
      let b = store.load().briefings[id];
      if (!b || b.estado !== "aprovado" || !b.direcionamento || b.direcionamento.responsavel.tipo !== "yoda") return b;

      if (!(b.paperclip && b.paperclip.issueId)) {
        try {
          const issue = await paperclip("POST", `/companies/${config.companyId}/issues`, taskPayload(b));
          if (!issue || !issue.id) throw new Error("sem id");
          setPaperclip(id, { issueId: issue.id, identifier: issue.identifier || null, status: "todo", erro: null, anexosEnviados: [], sincronizadoEm: now().toISOString() });
          store.mutate((db) => { db.briefings[id].eventos.push({ em: now().toISOString(), por: "sistema", tipo: "tarefa_yoda_criada", para: issue.identifier || issue.id }); });
        } catch {
          setPaperclip(id, { erro: "Tarefa do Yoda não criada: o Paperclip não respondeu como esperado." });
          return store.load().briefings[id];
        }
        b = store.load().briefings[id];
      }

      for (const a of b.anexos) {
        const sent = new Set(b.paperclip.anexosEnviados || []);
        if (sent.has(a.id)) continue;
        try {
          const data = fs.readFileSync(filePath(b.id, a.id));
          const form = new FormData();
          form.append("file", new Blob([data], { type: UPLOAD_TYPES[extOf(a.nome)] || "application/octet-stream" }), a.nome);
          const att = await paperclip("POST", `/companies/${config.companyId}/issues/${b.paperclip.issueId}/attachments`, form);
          if (!att || !att.id) throw new Error("sem id");
          store.mutate((db) => {
            const cur = db.briefings[id];
            cur.paperclip.anexosEnviados = [...(cur.paperclip.anexosEnviados || []), a.id];
          });
          b = store.load().briefings[id];
        } catch {
          setPaperclip(id, { erro: `Tarefa criada, mas o anexo "${a.nome}" não foi enviado.` });
          return store.load().briefings[id];
        }
      }
      setPaperclip(id, { erro: null });
      return store.load().briefings[id];
    } finally {
      inflight.delete(id);
    }
  }

  // Lê o status da tarefa e atualiza o andamento. `force` ignora o intervalo mínimo.
  async function syncOne(id, { force = false } = {}) {
    const b = store.load().briefings[id];
    if (!b || !b.paperclip || !b.paperclip.issueId || b.direcionamento?.responsavel?.tipo !== "yoda") return b;
    const last = b.paperclip.sincronizadoEm ? new Date(b.paperclip.sincronizadoEm).getTime() : 0;
    if (!force && now().getTime() - last < SYNC_MIN_GAP_MS) return b;
    let issue;
    try {
      issue = await paperclip("GET", `/issues/${b.paperclip.issueId}`);
    } catch {
      return b;
    }
    const status = issue && issue.status;
    const andamento = STATUS_TO_ANDAMENTO[status];
    return store.mutate((db) => {
      const cur = db.briefings[id];
      cur.paperclip.sincronizadoEm = now().toISOString();
      if (andamento) {
        cur.paperclip.status = status;
        if (cur.andamento !== andamento) {
          cur.eventos.push({ em: now().toISOString(), por: "paperclip", tipo: "andamento", de: cur.andamento, para: andamento });
          cur.andamento = andamento;
          cur.atualizadoEm = now().toISOString();
        }
      }
      return cur;
    });
  }

  // Percorre os briefings do Yoda ainda abertos, em sequência.
  async function syncAll({ force = false } = {}) {
    const ids = Object.values(store.load().briefings)
      .filter((b) => b.estado === "aprovado" && b.direcionamento?.responsavel?.tipo === "yoda" && b.paperclip?.issueId && !["concluido", "cancelado"].includes(b.andamento))
      .map((b) => b.id);
    for (const id of ids) {
      await syncOne(id, { force });
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  function startPolling() {
    const timer = setInterval(() => { syncAll().catch(() => {}); }, config.syncIntervalMs);
    timer.unref();
    return timer;
  }

  return { ensureTask, syncOne, syncAll, startPolling, taskPayload, STATUS_TO_ANDAMENTO };
}

module.exports = { create, STATUS_TO_ANDAMENTO, PRIORITY };
