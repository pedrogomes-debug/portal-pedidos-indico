/*
 * Perguntas dos agentes (cartões de interação do Paperclip) nos pedidos do Portal.
 *
 * - Lista as perguntas pendentes da tarefa do pedido e das subtarefas dela (até 3 níveis).
 * - Pergunta com resolvedor aberto: o portal registra a resposta no cartão com a chave do
 *   agente Portal de Pedidos (accept / reject / respond) e o agente responsável continua sozinho.
 * - Pergunta human_only (ou com destinatário humano): o Paperclip não aceita resposta de agente.
 *   O portal envia a resposta como comentário na tarefa que fez a pergunta, o que acorda o
 *   responsável. O cartão segue aberto no Paperclip para o dono conferir.
 * - Cartões de ação de ferramenta (toolAction) e perguntas para outro agente não aparecem no portal.
 *
 * Segurança: o navegador só manda IDs; o servidor relê o cartão no Paperclip, confere que ele
 * pertence ao pedido do colaborador, decide o modo (direto ou comentário) e valida a resposta
 * contra as opções do cartão. A chave do Paperclip nunca sai do servidor.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DEPTH = 3;
const MAX_ISSUES = 25;
const MAX_TEXT = 5000;
const CACHE_MS = 4000;
const TEXT_OPTION_IDS = new Set(["paperclip_text_answer", "paperclip_custom_answer"]);

const COMMENT_ONLY_KINDS = new Set(["suggest_tasks", "request_item_verdicts", "decision"]);

function create({ paperclip, HttpError, sendJson, requireAccess, rateLimit, findRequest, loadStore, saveStore, config, readJson }) {
  const cache = new Map();

  function asList(data) {
    if (Array.isArray(data)) return data;
    return Array.isArray(data?.issues) ? data.issues : Array.isArray(data?.items) ? data.items : [];
  }

  // Tarefa do pedido + subtarefas abertas (busca em largura, com limites).
  async function issueTree(rootId) {
    const root = await paperclip("GET", `/issues/${rootId}`);
    const found = [{ id: rootId, identifier: root.identifier, title: root.title, status: root.status }];
    let level = [rootId];
    for (let depth = 0; depth < MAX_DEPTH && level.length && found.length < MAX_ISSUES; depth++) {
      const lists = await Promise.all(level.map((pid) =>
        paperclip("GET", `/companies/${config.companyId}/issues?parentId=${pid}`).then(asList).catch(() => [])));
      level = [];
      for (const child of lists.flat()) {
        if (!UUID.test(child.id || "") || found.some((f) => f.id === child.id) || found.length >= MAX_ISSUES) continue;
        if (child.status === "done" || child.status === "cancelled") continue;
        found.push({ id: child.id, identifier: child.identifier, title: child.title, status: child.status });
        level.push(child.id);
      }
    }
    return found;
  }

  // Modo de resposta decidido só pelo servidor.
  function modeOf(card) {
    if (card.payload?.toolAction) return null;
    if (card.addresseeAgentId) return null;
    const humanOnly = card.effectiveResolverPolicy === "human_only" || card.resolverPolicy === "human_only";
    if (humanOnly || card.addresseeUserId || COMMENT_ONLY_KINDS.has(card.kind)) return "comment";
    if (["ask_user_questions", "request_confirmation", "request_checkbox_confirmation"].includes(card.kind)) return "direct";
    return "comment";
  }

  function present(card, issue, relayedAt) {
    const p = card.payload || {};
    const out = {
      id: card.id,
      issueId: issue.id,
      issueIdentifier: issue.identifier,
      issueTitle: issue.title,
      kind: card.kind,
      mode: modeOf(card),
      title: card.title || "",
      summary: card.summary || "",
      createdAt: card.createdAt,
      relayedAt: relayedAt || null,
    };
    if (card.kind === "ask_user_questions") {
      out.questions = (p.questions || []).map((q) => ({
        id: q.id, prompt: q.prompt, required: !!q.required, multi: q.selectionMode === "multi",
        options: (q.options || []).map((o) => ({ id: o.id, label: o.label, description: o.description || "", freeText: !!o.freeText })),
      }));
    } else if (card.kind === "request_confirmation" || card.kind === "request_checkbox_confirmation") {
      out.prompt = p.prompt || card.title || "";
      out.details = p.detailsMarkdown || "";
      out.acceptLabel = p.acceptLabel || "Aceitar";
      out.rejectLabel = p.rejectLabel || "Recusar";
      out.rejectRequiresReason = !!p.rejectRequiresReason;
      out.rejectReasonLabel = p.rejectReasonLabel || "Motivo";
      if (card.kind === "request_checkbox_confirmation") {
        out.options = (p.options || []).map((o) => ({ id: o.id, label: o.label, description: o.description || "" }));
        out.defaultSelected = p.defaultSelectedOptionIds || [];
        out.minSelected = p.minSelected || 0;
        out.maxSelected = p.maxSelected ?? null;
      }
    } else {
      out.prompt = p.prompt || card.title || card.kind;
      out.details = p.detailsMarkdown || "";
    }
    return out;
  }

  // Todas as perguntas pendentes do pedido (cartões que o colaborador pode ver).
  async function pendingCards(requestId) {
    const hit = cache.get(requestId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.cards;
    const entry = loadStore().requests[requestId] || {};
    const issues = await issueTree(requestId);
    const lists = await Promise.all(issues.map((i) =>
      paperclip("GET", `/issues/${i.id}/interactions`).then((d) => ({ issue: i, cards: asList(d) })).catch(() => ({ issue: i, cards: [] }))));
    const cards = [];
    for (const { issue, cards: raw } of lists) {
      for (const card of raw) {
        if (card.status !== "pending" || !UUID.test(card.id || "") || !modeOf(card)) continue;
        cards.push({ raw: card, view: present(card, issue, entry.relayed?.[card.id]) });
      }
    }
    cards.sort((a, b) => new Date(a.view.createdAt) - new Date(b.view.createdAt));
    cache.set(requestId, { at: Date.now(), cards });
    return cards;
  }

  // Quantas perguntas esperam o colaborador (as já repassadas por comentário não contam).
  async function waitingCount(requestId) {
    try {
      return (await pendingCards(requestId)).filter((c) => !c.view.relayedAt).length;
    } catch {
      return 0;
    }
  }

  async function list(req, res, id, url) {
    requireAccess(req);
    findRequest(id, url.searchParams.get("token"), req);
    sendJson(res, 200, { items: (await pendingCards(id)).map((c) => c.view) });
  }

  const str = (v, field, max = MAX_TEXT) => {
    const s = typeof v === "string" ? v.trim() : "";
    if (s.length > max) throw new HttpError(400, `O campo "${field}" passou de ${max} caracteres.`);
    return s;
  };

  // Valida o formulário contra o cartão. Devolve { answers (para o Paperclip), lines (para comentário) }.
  function checkAnswers(card, body) {
    const given = body.answers && typeof body.answers === "object" ? body.answers : {};
    const answers = [], lines = [];
    for (const q of card.payload.questions || []) {
      const a = given[q.id] || {};
      const picked = Array.isArray(a.optionIds) ? a.optionIds.filter((x) => typeof x === "string") : [];
      const textOpt = (q.options || []).find((o) => o.freeText);
      const text = str(a.text, q.prompt);
      const known = new Set((q.options || []).map((o) => o.id));
      if (picked.some((x) => !known.has(x))) throw new HttpError(400, "Uma das opções escolhidas não existe mais. Atualize a página.");
      if (q.selectionMode !== "multi" && picked.length > 1) throw new HttpError(400, "Escolha só uma opção.");
      const ids = [...picked];
      if (text && textOpt && !ids.includes(textOpt.id)) {
        if (q.selectionMode !== "multi") ids.length = 0;
        ids.push(textOpt.id);
      }
      if (!text) { const i = ids.indexOf(textOpt?.id); if (i >= 0) ids.splice(i, 1); }
      if (q.required && !ids.length) throw new HttpError(400, `Responda: ${q.prompt}`);
      if (!ids.length) continue;
      answers.push({ questionId: q.id, optionIds: ids, ...(text && textOpt ? { otherText: text } : {}) });
      const labels = ids.filter((x) => x !== textOpt?.id).map((x) => (q.options.find((o) => o.id === x) || {}).label || x);
      if (text) labels.push(text);
      lines.push(`**${q.prompt}**\n${labels.join(", ")}`);
    }
    return { answers, lines };
  }

  function checkConfirmation(card, body) {
    const p = card.payload;
    const decision = body.decision === "reject" ? "reject" : body.decision === "accept" ? "accept" : null;
    if (!decision) throw new HttpError(400, "Escolha aceitar ou recusar.");
    const reason = str(body.reason, "Motivo");
    if (decision === "reject" && p.rejectRequiresReason && !reason) throw new HttpError(400, "Explique o motivo da recusa.");
    let selected;
    if (card.kind === "request_checkbox_confirmation" && decision === "accept") {
      const known = new Set((p.options || []).map((o) => o.id));
      selected = [...new Set(Array.isArray(body.selectedOptionIds) ? body.selectedOptionIds : [])];
      if (selected.some((x) => !known.has(x))) throw new HttpError(400, "Uma das opções escolhidas não existe mais. Atualize a página.");
      if (selected.length < (p.minSelected || 0)) throw new HttpError(400, `Escolha pelo menos ${p.minSelected} opção(ões).`);
      if (p.maxSelected != null && selected.length > p.maxSelected) throw new HttpError(400, `Escolha no máximo ${p.maxSelected} opção(ões).`);
    }
    return { decision, reason, selected };
  }

  async function answer(req, res, id, interactionId, url) {
    requireAccess(req);
    rateLimit(req);
    const entry = findRequest(id, url.searchParams.get("token"), req);
    if (!UUID.test(interactionId)) throw new HttpError(404, "Pergunta não encontrada.");
    const body = await readJson(req);
    cache.delete(id);
    const found = (await pendingCards(id)).find((c) => c.raw.id === interactionId);
    if (!found) throw new HttpError(409, "Esta pergunta não está mais aberta. Atualize a página.");
    const { raw: card, view } = found;
    const base = `/issues/${view.issueId}/interactions/${card.id}`;

    if (view.mode === "direct") {
      if (card.kind === "ask_user_questions") {
        const { answers } = checkAnswers(card, body);
        await paperclip("POST", `${base}/respond`, { answers });
      } else {
        const { decision, reason, selected } = checkConfirmation(card, body);
        await paperclip("POST", `${base}/${decision === "accept" ? "accept" : "reject"}`,
          decision === "accept" ? (selected ? { selectedOptionIds: selected } : {}) : { ...(reason ? { reason } : {}) });
      }
    } else {
      let text;
      if (card.kind === "ask_user_questions") {
        text = checkAnswers(card, body).lines.join("\n\n");
      } else if (card.kind === "request_confirmation" || card.kind === "request_checkbox_confirmation") {
        const { decision, reason, selected } = checkConfirmation(card, body);
        const labels = (selected || []).map((x) => (card.payload.options.find((o) => o.id === x) || {}).label || x);
        text = decision === "accept"
          ? `**${view.prompt}**\nAceito${labels.length ? `: ${labels.join(", ")}` : ""}${reason ? `\n\n${reason}` : ""}`
          : `**${view.prompt}**\nRecusado${reason ? `: ${reason}` : ""}`;
      } else {
        const message = str(body.message, "Resposta");
        if (!message) throw new HttpError(400, "Escreva a resposta.");
        text = `**${view.prompt}**\n${message}`;
      }
      if (!text) throw new HttpError(400, "Responda a pergunta antes de enviar.");
      await paperclip("POST", `/issues/${view.issueId}/comments`, {
        body: `**[Portal] Resposta de ${entry.name} pelo portal:**\n\n${text}`,
      });
      const store = loadStore();
      const saved = store.requests[id];
      saved.relayed = { ...(saved.relayed || {}), [card.id]: new Date().toISOString() };
      saveStore(store);
    }
    cache.delete(id);
    sendJson(res, 200, { ok: true, mode: view.mode });
  }

  return { list, answer, waitingCount };
}

module.exports = { create };
