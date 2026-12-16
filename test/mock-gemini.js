/*
 * API do Gemini simulada (POST /v1beta/models/<modelo>:generateContent), para testar lib/ia.js sem chave nem rede.
 * `state.next` define a próxima resposta: { text } | { finishReason } | { blockReason } | { status }. Guarda as requisições.
 */
const http = require("node:http");

function start(port = 0) {
  const state = { calls: [], next: null, delay: 0, text: "RESUMO: Briefing claro.\nESTÁ CLARO:\n- ok\nRECOMENDAÇÃO: Aprovar, está completo." };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* ignora */ }
    state.calls.push({ method: req.method, url: req.url, headers: req.headers, body });
    if (state.delay) await new Promise((r) => setTimeout(r, state.delay));
    const n = state.next || {};
    if (!(n.times > 1)) state.next = null; else n.times -= 1;
    if (n.status) {
      res.writeHead(n.status, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: { code: n.status, message: "falha simulada com segredo-no-erro", status: "INTERNAL" } }));
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    if (n.blockReason) return res.end(JSON.stringify({ promptFeedback: { blockReason: n.blockReason } }));
    res.end(JSON.stringify({
      candidates: [{ content: { role: "model", parts: [{ text: n.text ?? state.text }] }, finishReason: n.finishReason || "STOP" }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 }, modelVersion: "gemini-2.5-pro",
    }));
  });
  return new Promise((resolve) => server.listen(port, () => resolve({
    port: server.address().port, state, close: () => new Promise((r) => server.close(r)),
  })));
}

module.exports = { start };
