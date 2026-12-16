/*
 * API do Claude simulada (POST /v1/messages), para testar lib/ia.js sem chave nem rede.
 * `state.next` define a próxima resposta: { text } | { stop_reason } | { status }. Guarda as requisições.
 */
const http = require("node:http");

function start(port = 0) {
  const state = { calls: [], next: null, text: "RESUMO: Briefing claro.\nESTÁ CLARO:\n- ok\nRECOMENDAÇÃO: Aprovar, está completo." };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* ignora */ }
    state.calls.push({ method: req.method, url: req.url, headers: req.headers, body });
    const n = state.next || {};
    if (!(n.times > 1)) state.next = null; else n.times -= 1; // `times`: repete a resposta (o SDK tenta de novo em 5xx)
    if (n.status) {
      res.writeHead(n.status, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "falha simulada com segredo-no-erro" } }));
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5",
      content: n.stop_reason === "refusal" ? [] : [{ type: "text", text: n.text ?? state.text }],
      stop_reason: n.stop_reason || "end_turn", stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 10 },
    }));
  });
  return new Promise((resolve) => server.listen(port, () => resolve({
    port: server.address().port, state, close: () => new Promise((r) => server.close(r)),
  })));
}

module.exports = { start };
