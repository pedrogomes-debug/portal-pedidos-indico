/*
 * IP do cliente para os limites de tentativas.
 *
 * Com TRUST_PROXY desligado (padrão), usa só o endereço da conexão e ignora os cabeçalhos:
 * quem conecta direto não consegue forjar o IP. Com TRUST_PROXY ligado (há proxy reverso ou
 * Cloudflare Tunnel na frente), usa CF-Connecting-IP e, na falta dele, o primeiro IP de
 * X-Forwarded-For. Cabeçalho que não for um IP válido é ignorado.
 */

const net = require("node:net");

function headerIp(value) {
  const first = String(Array.isArray(value) ? value[0] : value || "").split(",")[0].trim();
  return net.isIP(first) ? first : "";
}

function clientIp(req, trustProxy) {
  if (trustProxy) {
    const ip = headerIp(req.headers["cf-connecting-ip"]) || headerIp(req.headers["x-forwarded-for"]);
    if (ip) return ip;
  }
  return req.socket.remoteAddress || "?";
}

module.exports = { clientIp };
