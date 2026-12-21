/*
 * Disparador Indico: a API de e-mail da Indico (campanhas.indico.net.br, a mesma conectada no Paperclip).
 * O Hub usa este canal para convites, redefinição de senha e avisos dos briefings.
 *
 * Contrato (IND-43 no Paperclip, exemplo fornecido pela Indico):
 *   POST https://campanhas.indico.net.br/v1/messages
 *   Authorization: Bearer <chave>      Content-Type: application/json
 *   { "channel": "email", "to": "...", "from": "Nome <conta@indico.net.br>", "subject": "...", "html": "<p>...</p>" }
 *
 * Configuração (.env):
 *   DISPARADOR_API_KEY     chave da API (fica só no servidor; nunca vai para log nem para o navegador)
 *   DISPARADOR_FROM        remetente, obrigatório na API (ex.: "Indico Hub <hub@indico.net.br>")
 *   DISPARADOR_URL         só se o endpoint mudar (padrão acima)
 *   DISPARADOR_AUTH        só se a autenticação mudar: "bearer" (padrão), "x-api-key" ou o nome de outro cabeçalho
 *   DISPARADOR_TIMEOUT_MS  tempo máximo da chamada (padrão 10000)
 *
 * `buildRequest` é o único lugar que conhece o formato do corpo: se a API mudar, ajuste só aqui.
 */

const DEFAULT_URL = "https://campanhas.indico.net.br/v1/messages";
const DEFAULT_TIMEOUT_MS = 10000;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
// A API só recebe html; quando a mensagem vem só em texto, vira parágrafos com o texto escapado.
const textToHtml = (text) => String(text ?? "").split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");

function buildRequest(cfg, msg) {
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  const auth = String(cfg.auth || "bearer").trim();
  if (auth.toLowerCase() === "bearer") headers.Authorization = `Bearer ${cfg.apiKey}`;
  else if (auth.toLowerCase() === "x-api-key") headers["X-Api-Key"] = cfg.apiKey;
  else headers[auth] = cfg.apiKey;
  const body = { channel: "email", to: msg.to, from: cfg.from, subject: msg.subject, html: msg.html || textToHtml(msg.text) };
  return { url: cfg.url || DEFAULT_URL, headers, body };
}

async function send(cfg, msg) {
  const { url, headers, body } = buildRequest(cfg, msg);
  let res;
  try {
    res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(cfg.timeoutMs > 0 ? cfg.timeoutMs : DEFAULT_TIMEOUT_MS) });
  } catch (err) {
    console.error(`Disparador não respondeu: ${String(err && err.message).slice(0, 200)}`);
    return { ok: false, error: "O disparador de e-mail não respondeu." };
  }
  if (!res.ok) {
    let detail = "";
    try { detail = (await res.text()).slice(0, 300).replace(/[\r\n]+/g, " "); } catch { /* sem corpo */ }
    console.error(`Disparador respondeu ${res.status}${detail ? `: ${detail}` : ""}`);
    return { ok: false, error: `O disparador de e-mail recusou a mensagem (${res.status}).` };
  }
  // Guarda o id que a API devolve: é por ele que se rastreia a mensagem no campanhas quando ela não chega.
  let id = null;
  try { const data = JSON.parse(await res.text()); id = data.id || data.messageId || (data.data && data.data.id) || null; } catch { /* sem corpo JSON */ }
  console.log(`Disparador aceitou a mensagem${id ? ` (id ${id})` : ""}.`);
  return { ok: true, id };
}

// A API exige remetente; sem DISPARADOR_FROM o Hub fica em modo simulado (server.js avisa no console).
const configured = (cfg) => Boolean(cfg && cfg.apiKey && cfg.from);

module.exports = { send, buildRequest, configured, DEFAULT_URL, textToHtml };
