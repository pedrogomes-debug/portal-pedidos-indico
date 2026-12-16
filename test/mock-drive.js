/*
 * Google simulado para testar lib/drive.js sem conta nem rede: endpoint de token (confere a assinatura
 * RS256 do JWT com a chave pública), busca/criação de pasta e upload multipart.
 * `state.fail` = quantas chamadas ao Drive (não ao token) respondem 500 antes de voltar ao normal.
 * `state.failAfter` = N: depois de N chamadas ao Drive nesta rodada, todas respondem 500 até ser zerado (null).
 */
const http = require("node:http");
const crypto = require("node:crypto");

function start({ publicKey, parentId, port = 0 }) {
  const state = { fail: 0, tokens: 0, folders: [], files: [], calls: [], badAuth: 0, failAfter: null, n: 0 };
  let seq = 0;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url, "http://x");
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };

    if (url.pathname === "/token") {
      const [h, c, s] = new URLSearchParams(raw.toString()).get("assertion").split(".");
      const ok = crypto.verify("RSA-SHA256", Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s, "base64url"));
      const claims = JSON.parse(Buffer.from(c, "base64url"));
      if (!ok || claims.scope !== "https://www.googleapis.com/auth/drive") return send(400, { error: "invalid_grant" });
      state.tokens++;
      return send(200, { access_token: "token-de-teste", expires_in: 3600 });
    }
    if (req.headers.authorization !== "Bearer token-de-teste") { state.badAuth++; return send(401, { error: "unauth" }); }
    state.calls.push(`${req.method} ${url.pathname}`);
    state.n++;
    if (state.failAfter !== null && state.n > state.failAfter) return send(500, { error: { message: "falha simulada segredo-no-erro" } });
    if (state.fail > 0) { state.fail--; return send(500, { error: { message: "falha simulada segredo-no-erro" } }); }

    if (req.method === "GET" && url.pathname === "/drive/v3/files") {
      const q = url.searchParams.get("q");
      const name = /name='((?:[^'\\]|\\.)*)'/.exec(q)[1].replace(/\\(.)/g, "$1");
      if (q.includes("mimeType!=")) {
        const pai = /'([^']+)' in parents/.exec(q)[1];
        return send(200, { files: state.files.filter((f) => f.name === name && f.parent === pai).map((f) => ({ id: f.id })) });
      }
      return send(200, { files: state.folders.filter((f) => f.name === name && f.parents[0] === parentId).map((f) => ({ id: f.id })) });
    }
    if (req.method === "POST" && url.pathname === "/drive/v3/files") {
      const meta = JSON.parse(raw.toString());
      const f = { id: `pasta-${++seq}`, name: meta.name, parents: meta.parents };
      state.folders.push(f);
      return send(200, { id: f.id });
    }
    if (req.method === "POST" && url.pathname === "/upload/drive/v3/files") {
      const boundary = /boundary=(.+)$/.exec(req.headers["content-type"])[1];
      const parts = raw.toString("latin1").split(`--${boundary}`).filter((p) => p.trim() && p.trim() !== "--");
      const [metaPart, dataPart] = parts;
      const meta = JSON.parse(metaPart.slice(metaPart.indexOf("\r\n\r\n") + 4));
      const start = dataPart.indexOf("\r\n\r\n") + 4;
      const data = Buffer.from(dataPart.slice(start, dataPart.length - 2), "latin1");
      const f = { id: `arq-${++seq}`, name: meta.name, parent: meta.parents[0], data };
      state.files.push(f);
      return send(200, { id: f.id });
    }
    return send(404, {});
  });
  return new Promise((resolve) => server.listen(port, () => resolve({
    port: server.address().port, state, close: () => new Promise((r) => server.close(r)),
  })));
}

module.exports = { start };
