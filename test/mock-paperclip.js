/*
 * Paperclip simulado para testar o portal sem mexer no Paperclip real.
 *
 * Uso manual: node test/mock-paperclip.js   (porta 3199)  e  PAPERCLIP_URL=http://localhost:3199 node server.js
 * Uso nos testes: const { start } = require("./mock-paperclip"); const mock = await start(0);
 *
 * - Tarefa raiz criada via POST /api/companies/x/issues. Pedidos comuns ganham uma subtarefa com
 *   3 cartões (pergunta aberta, confirmação, pergunta human_only); tarefas "[Briefing ...]" não.
 * - Anexos (multipart) e documentos ficam em memória.
 * - GET /__state mostra tudo que o portal gravou, e `calls` guarda cada chamada recebida
 *   (método, caminho, cabeçalho Authorization e corpo) para os testes conferirem.
 * - POST /__set-status {id, status} muda o status de uma tarefa.
 * - GET /api/companies/x/issues?q=texto busca tarefas pelo título (usado para não duplicar).
 * - POST /__fail {match, times} faz as próximas `times` chamadas cujo "MÉTODO caminho" contenha
 *   `match` responderem 500 (para testar "Tentar de novo").
 */
const http = require("node:http");
const crypto = require("node:crypto");

function createState() {
  return { issues: {}, cards: {}, comments: {}, attachments: {}, calls: [], failures: [], seq: 899 };
}

const uuid = () => crypto.randomUUID();
const json = (res, status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };

function seed(state, rootId) {
  const child = uuid();
  state.issues[child] = { id: child, identifier: "IND-900", title: "Subtarefa de análise", status: "in_review", parentId: rootId };
  const base = { issueId: child, status: "pending", createdAt: new Date().toISOString(), resolverPolicy: "anyone", effectiveResolverPolicy: "anyone", addresseeUserId: null, addresseeAgentId: null };
  const mk = (c) => { const id = uuid(); state.cards[id] = { ...base, id, ...c }; };
  mk({ kind: "ask_user_questions", title: "Detalhes do relatório", payload: { version: 1, questions: [
    { id: "txt", prompt: "Qual período?", selectionMode: "single", required: true, allowOther: true, options: [{ id: "paperclip_text_answer", label: "Type an answer", freeText: true }] },
    { id: "fmt", prompt: "Formato?", selectionMode: "single", required: true, allowOther: false, options: [{ id: "pdf", label: "PDF" }, { id: "xlsx", label: "Planilha" }] },
  ] } });
  mk({ kind: "request_confirmation", title: "Publicar?", payload: { version: 1, prompt: "Posso publicar o relatório?", acceptLabel: "Pode publicar", rejectLabel: "Ainda não", rejectRequiresReason: true } });
  mk({ kind: "ask_user_questions", title: "Orçamento", resolverPolicy: "human_only", effectiveResolverPolicy: "human_only", payload: { version: 1, questions: [
    { id: "valor", prompt: "Qual o orçamento?", selectionMode: "single", required: true, allowOther: true, options: [{ id: "paperclip_text_answer", label: "Type an answer", freeText: true }] },
  ] } });
}

function start(port = 3199) {
  const state = createState();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const isMultipart = /multipart\/form-data/i.test(req.headers["content-type"] || "");
    let body = {};
    if (!isMultipart && raw.length) { try { body = JSON.parse(raw.toString()); } catch { body = {}; } }
    const p = url.pathname;
    if (p === "/__state") return json(res, 200, state);
    if (p === "/__set-status") { state.issues[body.id].status = body.status; return json(res, 200, state.issues[body.id]); }
    if (p === "/__fail") { state.failures.push({ match: body.match, times: body.times ?? 1, skip: body.skip ?? 0 }); return json(res, 200, {}); }

    const multipartName = isMultipart ? (/filename="([^"]*)"/.exec(raw.toString("latin1")) || [])[1] : undefined;
    state.calls.push({ method: req.method, path: p, auth: req.headers.authorization || null, body: isMultipart ? { multipart: true, filename: multipartName, bytes: raw.length } : body });

    const key = `${req.method} ${p}`;
    const fail = state.failures.find((f) => f.times > 0 && key.includes(f.match));
    if (fail && fail.skip > 0) fail.skip -= 1;
    else if (fail) { fail.times -= 1; return json(res, 500, { error: "falha simulada" }); }

    let m;
    if (req.method === "POST" && /^\/api\/companies\/[^/]+\/issues$/.test(p)) {
      const id = uuid();
      state.seq += 1;
      state.issues[id] = { id, identifier: `IND-${state.seq}`, title: body.title, description: body.description, assigneeAgentId: body.assigneeAgentId, priority: body.priority, projectId: body.projectId, status: body.status || "todo" };
      state.comments[id] = [];
      state.attachments[id] = [];
      if (!String(body.title || "").startsWith("[Briefing")) seed(state, id);
      return json(res, 201, state.issues[id]);
    }
    if ((m = p.match(/^\/api\/companies\/[^/]+\/issues\/([0-9a-f-]{36})\/attachments$/)) && req.method === "POST") {
      if (!state.issues[m[1]]) return json(res, 404, { error: "no" });
      const att = { id: uuid(), originalFilename: multipartName, contentType: "application/octet-stream", byteSize: raw.length, createdAt: new Date().toISOString() };
      (state.attachments[m[1]] ||= []).push(att);
      return json(res, 201, att);
    }
    if ((m = p.match(/^\/api\/companies\/[^/]+\/issues$/))) {
      const q = url.searchParams.get("q");
      if (q) return json(res, 200, Object.values(state.issues).filter((i) => String(i.title).includes(q)));
      return json(res, 200, Object.values(state.issues).filter((i) => i.parentId === url.searchParams.get("parentId")));
    }
    if ((m = p.match(/^\/api\/issues\/([0-9a-f-]{36})$/))) return state.issues[m[1]] ? json(res, 200, state.issues[m[1]]) : json(res, 404, { error: "no" });
    if ((m = p.match(/^\/api\/issues\/([0-9a-f-]{36})\/comments$/))) {
      state.comments[m[1]] ||= [];
      if (req.method === "POST") { state.comments[m[1]].push({ id: uuid(), body: body.body, authorType: "agent", createdAt: new Date().toISOString() }); return json(res, 201, {}); }
      return json(res, 200, state.comments[m[1]]);
    }
    if ((m = p.match(/^\/api\/issues\/([0-9a-f-]{36})\/interactions$/))) return json(res, 200, Object.values(state.cards).filter((c) => c.issueId === m[1]));
    if ((m = p.match(/^\/api\/issues\/([0-9a-f-]{36})\/interactions\/([0-9a-f-]{36})\/(accept|reject|respond)$/))) {
      const c = state.cards[m[2]];
      if (!c || c.status !== "pending") return json(res, 409, { error: "not pending" });
      if (c.effectiveResolverPolicy === "human_only") return json(res, 403, { error: "human_only" });
      c.status = m[3] === "reject" ? "rejected" : "answered"; c.result = { via: m[3], body };
      return json(res, 200, c);
    }
    if ((m = p.match(/^\/api\/issues\/([0-9a-f-]{36})\/attachments$/))) return json(res, 200, state.attachments[m[1]] || []);
    if (/^\/api\/issues\/[^/]+\/(documents|work-products)/.test(p)) return json(res, 200, []);
    json(res, 404, { error: "not found " + p });
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ server, state, port: server.address().port, close: () => new Promise((r) => server.close(r)) })));
}

module.exports = { start };

if (require.main === module) start(3199).then((m) => console.log(`mock Paperclip em http://localhost:${m.port}`));
