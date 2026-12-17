/*
 * IP do cliente para os limites de tentativas.
 *
 * TRUST_PROXY define em quem o portal confia (ver parseTrustProxy):
 *  - desligado (padrão): usa só o endereço da conexão e ignora os cabeçalhos; quem conecta direto
 *    não consegue forjar o IP;
 *  - true ou N (número): há N proxies reversos (true = 1) que ACRESCENTAM o IP de quem conectou a
 *    eles ao fim de X-Forwarded-For. O IP do cliente é o N-ésimo a partir do FIM da lista; o que
 *    vem antes é o que o próprio cliente mandou e pode ser forjado. CF-Connecting-IP é ignorado;
 *  - cloudflare: o tráfego passa pelo Cloudflare (Tunnel), que define CF-Connecting-IP; só nesse
 *    modo ele é lido.
 * Cabeçalho que não for um IP válido, ou lista curta demais, cai no IP da conexão.
 */

const net = require("node:net");

function parseTrustProxy(raw) {
  const v = String(raw == null ? "" : raw).trim().toLowerCase();
  if (v === "cloudflare") return { mode: "cloudflare", hops: 0 };
  if (v === "true") return { mode: "proxy", hops: 1 };
  if (/^[1-9]\d?$/.test(v)) return { mode: "proxy", hops: Number(v) };
  return { mode: "off", hops: 0 };
}

function headerValue(value) {
  return String(Array.isArray(value) ? value.join(",") : value || "");
}

function forwardedIp(req, hops) {
  const list = headerValue(req.headers["x-forwarded-for"]).split(",").map((s) => s.trim());
  const candidate = list.length >= hops ? list[list.length - hops] : "";
  return net.isIP(candidate) ? candidate : "";
}

function cloudflareIp(req) {
  const value = headerValue(req.headers["cf-connecting-ip"]).trim();
  return net.isIP(value) ? value : "";
}

function clientIp(req, trust) {
  const t = trust && typeof trust === "object" ? trust : parseTrustProxy(trust ? "true" : "");
  let ip = "";
  if (t.mode === "proxy") ip = forwardedIp(req, t.hops);
  else if (t.mode === "cloudflare") ip = cloudflareIp(req);
  return ip || req.socket.remoteAddress || "?";
}

module.exports = { clientIp, parseTrustProxy };
