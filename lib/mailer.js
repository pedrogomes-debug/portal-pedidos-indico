/*
 * Envio de e-mail do Indico Hub, em três modos (o primeiro configurado vence):
 *
 * 1. DISPARADOR (DISPARADOR_API_KEY + DISPARADOR_FROM): a API de e-mail da Indico (lib/disparador.js).
 *    É o canal oficial: convites, redefinição de senha e avisos dos briefings saem por ele.
 * 2. SMTP (SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_FROM): nodemailer, carregado só quando precisa.
 * 3. SIMULADO (nada configurado): o e-mail não sai; é gravado em data/outbox.jsonl (arquivo
 *    local do servidor) e o log avisa. Serve para desenvolver e testar.
 *
 * Falha de envio nunca lança erro: devolve { ok:false, error } para quem chamou decidir
 * (ex.: o convite fica gravado com o erro e o admin vê "Reenviar convite").
 * Assunto e destinatário nunca levam \r ou \n (injeção de cabeçalho).
 */

const fs = require("node:fs");
const path = require("node:path");
const disparador = require("./disparador");

const LINE_BREAKS = new RegExp("[\\r\\n" + String.fromCharCode(0x2028, 0x2029) + "]+", "g");
const oneLine = (s, max = 200) => String(s ?? "").replace(LINE_BREAKS, " ").trim().slice(0, max);

function create({ config, dir }) {
  const smtp = config.smtp || {};
  const disp = config.disparador || {};
  const modo = disparador.configured(disp) ? "disparador" : smtp.host && smtp.user && smtp.pass && smtp.from ? "smtp" : "simulado";
  const configured = modo !== "simulado";
  const timeoutMs = smtp.timeoutMs > 0 ? smtp.timeoutMs : 10000;
  let transporter = null;

  function getTransporter() {
    if (!transporter) {
      const nodemailer = require("nodemailer");
      transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.port === 465,
        auth: { user: smtp.user, pass: smtp.pass },
        // Sem isso um SMTP travado seguraria a resposta da aprovação por minutos.
        connectionTimeout: timeoutMs,
        greetingTimeout: timeoutMs,
        socketTimeout: timeoutMs,
        dnsTimeout: timeoutMs,
      });
    }
    return transporter;
  }

  async function send({ to, subject, text, html }) {
    const msg = { to: oneLine(to), subject: oneLine(subject, 200), text: String(text ?? ""), html: html ? String(html) : undefined };
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(msg.to)) return { ok: false, error: "Destinatário inválido." };
    if (modo === "simulado") {
      console.warn("E-mail não enviado: nem o disparador nem o SMTP estão configurados (modo simulado, gravado em outbox.jsonl).");
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, "outbox.jsonl"), JSON.stringify({ ...msg, at: new Date().toISOString() }) + "\n");
      } catch (err) {
        return { ok: false, error: "Não foi possível gravar o e-mail simulado." };
      }
      return { ok: true, simulated: true };
    }
    if (modo === "disparador") return disparador.send(disp, msg);
    try {
      await getTransporter().sendMail({ from: smtp.from, ...msg });
      return { ok: true };
    } catch (err) {
      console.error(`Falha ao enviar e-mail: ${oneLine(err && err.message, 200)}`);
      return { ok: false, error: "O servidor de e-mail não aceitou a mensagem." };
    }
  }

  return { send, configured, modo };
}

module.exports = { create, oneLine };
