/*
 * Textos dos e-mails do portal. Todo texto vindo de usuário passa por esc() (HTML) e o assunto
 * é cortado em uma linha. Os e-mails nunca levam o conteúdo do briefing nem os anexos: só o link.
 */

const { oneLine } = require("./mailer");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const brDate = (d) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(d || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : d || "";
};

function wrap(title, bodyHtml) {
  return `<div style="font-family:Arial,Helvetica,sans-serif;color:#051e34;max-width:560px">` +
    `<p style="font-size:20px;font-weight:700;color:#ff1234;margin:0 0 12px">indico <span style="color:#555566;font-size:12px;letter-spacing:.1em;text-transform:uppercase">Briefing</span></p>` +
    `<h2 style="font-size:16px;margin:0 0 12px">${esc(title)}</h2>${bodyHtml}</div>`;
}

const button = (url, label) =>
  `<p><a href="${esc(url)}" style="display:inline-block;background:#e5102f;color:#fff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px">${esc(label)}</a></p>` +
  `<p style="font-size:12px;color:#6b6b7b">Se o botão não abrir, copie este endereço: ${esc(url)}</p>`;

function loginMail(link) {
  return {
    subject: "Seu link de acesso ao Portal de Briefings",
    text: `Use este link para entrar no Portal de Briefings (vale por 15 minutos e só funciona uma vez):\n\n${link}\n\nSe você não pediu, ignore esta mensagem.`,
    html: wrap("Seu link de acesso", `<p>Use o botão para entrar. O link vale por 15 minutos e só funciona uma vez.</p>${button(link, "Entrar no portal")}<p style="font-size:12px;color:#6b6b7b">Se você não pediu, ignore esta mensagem.</p>`),
  };
}

function assignedMail(b, link) {
  const d = b.direcionamento;
  const subject = oneLine(`Novo briefing para você: ${b.titulo} (${b.protocolo})`);
  const rows = [["Protocolo", b.protocolo], ["Tipo", b.tipoNome], ["Cliente", b.cliente], ["Início", brDate(d.inicio)], ["Prazo", brDate(d.prazo)]].filter((r) => r[1]);
  return {
    subject,
    text: `${subject}\n\n${rows.map((r) => `${r[0]}: ${r[1]}`).join("\n")}\n\nAbra no portal: ${link}`,
    html: wrap("Novo briefing para você", `<p><b>${esc(b.titulo)}</b></p><ul>${rows.map((r) => `<li>${esc(r[0])}: ${esc(r[1])}</li>`).join("")}</ul>${button(link, "Abrir o briefing")}`),
  };
}

function decisionMail(b, link, aprovado) {
  const subject = oneLine(`Briefing ${aprovado ? "aprovado" : "reprovado"}: ${b.titulo} (${b.protocolo})`);
  const msg = aprovado ? "Seu briefing foi aprovado pelo PO." : "Seu briefing foi reprovado pelo PO. Abra o portal para ver o motivo.";
  return { subject, text: `${msg}\n\n${link}`, html: wrap(aprovado ? "Briefing aprovado" : "Briefing reprovado", `<p>${esc(b.titulo)} (${esc(b.protocolo)})</p><p>${esc(msg)}</p>${button(link, "Abrir no portal")}`) };
}

// E-mail "Corrigir o briefing": leva só o que o PO escreveu (comentário e ajustes por campo) e o link.
// Nunca leva as respostas do briefing.
function ajustesMail(b, decisao, link) {
  const subject = oneLine(`Ajustes no briefing ${b.protocolo} – ${b.titulo}`);
  const itens = decisao.ajustes || [];
  const text = [
    `O PO pediu ajustes no briefing ${b.protocolo} – ${b.titulo}.`,
    decisao.comentario ? `\n${decisao.comentario}` : "",
    itens.length ? `\n${itens.map((a) => `- ${a.rotulo}: ${String(a.texto)}`).join("\n")}` : "",
    `\nCorrigir o briefing: ${link}`,
  ].filter(Boolean).join("\n");
  const html = wrap("Ajustes no seu briefing",
    `<p><b>${esc(b.titulo)}</b> (${esc(b.protocolo)})</p>` +
    (decisao.comentario ? `<p>${esc(decisao.comentario).replace(/\n/g, "<br>")}</p>` : "") +
    (itens.length ? `<ul>${itens.map((a) => `<li><b>${esc(a.rotulo)}:</b> ${esc(a.texto).replace(/\n/g, "<br>")}</li>`).join("")}</ul>` : "") +
    button(link, "Corrigir o briefing"));
  return { subject, text, html };
}

module.exports = { loginMail, assignedMail, decisionMail, ajustesMail };
