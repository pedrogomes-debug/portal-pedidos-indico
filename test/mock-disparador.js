/*
 * Disparador Indico simulado: recebe POST JSON, guarda cada mensagem (cabeçalhos e corpo) e
 * responde 200. POST /__fail {times} faz as próximas `times` chamadas responderem 500.
 *
 * Uso nos testes: const { start } = require("./mock-disparador"); const d = await start(0);
 * e no portal: DISPARADOR_URL=http://localhost:<porta>/send DISPARADOR_API_KEY=<chave>
 */
const http = require("node:http");

function start(port = 0) {
  const state = { messages: [], failures: 0 };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { body = {}; }
    const json = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
    if (req.url === "/__fail") { state.failures = body.times ?? 1; return json(200, {}); }
    if (req.url === "/__state") return json(200, state);
    if (req.method !== "POST" || req.url !== "/send") return json(404, { error: "not found" });
    if (state.failures > 0) { state.failures -= 1; return json(500, { error: "falha simulada" }); }
    state.messages.push({ headers: { authorization: req.headers.authorization || null, "x-api-key": req.headers["x-api-key"] || null, "content-type": req.headers["content-type"] || null }, body, at: new Date().toISOString() });
    json(200, { id: `msg-${state.messages.length}`, status: "queued" });
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ server, state, port: server.address().port, close: () => new Promise((r) => server.close(r)) })));
}

module.exports = { start };

if (require.main === module) start(3198).then((m) => console.log(`mock disparador em http://localhost:${m.port}`));
