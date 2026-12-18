/*
 * Disparador Indico: o serviço de e-mail da Indico (a mesma API que está conectada no Paperclip).
 * O Hub usa este canal para convites, redefinição de senha e avisos dos briefings.
 *
 * Configuração (.env):
 *   DISPARADOR_URL         endpoint de envio (ex.: https://disparador.indico.net.br/api/v1/send)
 *   DISPARADOR_API_KEY     chave da API (fica só no servidor; nunca vai para log nem para o navegador)
 *   DISPARADOR_AUTH        como a chave vai: "bearer" (padrão: Authorization: Bearer <chave>),
 *                          "x-api-key" (cabeçalho X-Api-Key) ou o nome de outro cabeçalho
 *   DISPARADOR_FROM        remetente (ex.: "Indico Hub <hub@indico.net.br>"); opcional
 *   DISPARADOR_TIMEOUT_MS  tempo máximo da chamada (padrão 10000)
 *
 * `buildRequest` monta a requisição. Se o contrato da API do disparador tiver outros nomes de
 * campo (ex.: "destinatario", "assunto", "corpo"), ajuste SÓ esta função.
 */

const DEFAULT_TIMEOUT_MS = 10000;

function buildRequest(cfg, msg) {
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  const auth = String(cfg.auth || "bearer").trim();
  if (auth.toLowerCase() === "bearer") headers.Authorization = `Bearer ${cfg.apiKey}`;
  else if (auth.toLowerCase() === "x-api-key") headers["X-Api-Key"] = cfg.apiKey;
  else headers[auth] = cfg.apiKey;
  const body = {
    ...(cfg.from ? { from: cfg.from } : {}),
    to: msg.to,
    subject: msg.subject,
    text: msg.text,
    ...(msg.html ? { html: msg.html } : {}),
  };
  return { url: cfg.url, headers, body };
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
  return { ok: true };
}

const configured = (cfg) => Boolean(cfg && cfg.url && cfg.apiKey);

module.exports = { send, buildRequest, configured };
