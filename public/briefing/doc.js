/*
 * Documento do briefing, compartilhado entre o navegador e o servidor (Node).
 *
 * - pend(): pendências (bloqueantes e pontos de atenção) a partir das respostas.
 * - renderHtml(): documento em HTML, sempre escapado, para o PO e para a tela de confirmação.
 * - renderMarkdown(): o mesmo documento em markdown, que vai para a tarefa do Paperclip.
 *
 * O documento é sempre gerado a partir das respostas; nunca guardamos HTML vindo do navegador.
 * `tipo` é um item de window.BRF_TYPES (types.js). `files` é uma lista de {q, name}: `q` é o id da
 * pergunta do anexo (anexos antigos, sem pergunta, usam q: "anexos").
 * Também concentra as regras do formulário (nome, e-mail, anexo por pergunta, dados sensíveis),
 * para valerem igual no navegador e no servidor.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BRF_DOC = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const SECRET = /(senha|password|passwd|token|api[_ -]?key|secret)\s*[:=]\s*\S{4,}/i;
  // LGPD: CPF (com ou sem pontuação) e número de cartão são dados pessoais que não devem ir no briefing.
  const CPF = /(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/;
  const CARD = /(?<!\d)(?:\d[ -]?){15}\d(?!\d)/;
  // Antes de sair do portal (Gemini, Drive) CPF e cartão são trocados por marcadores. O cartão vem primeiro:
  // 16 dígitos também "contêm" 11 dígitos de CPF.
  const redact = (s) => String(s ?? "")
    .replace(/(?<!\d)(?:\d[ -]?){15}\d(?!\d)/g, "[número de cartão removido]")
    .replace(/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, "[CPF removido]");
  const EMAIL_OK = (v) => /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(String(v || "").trim());
  const HAS_EMAIL = (v) => String(v || "").split(/[\s,;()<>\[\]]+/).some(EMAIL_OK);
  const NAME_OK = (v) => {
    const s = String(v || "").trim().replace(/\s+/g, " ");
    return /^[A-Za-zÀ-ÖØ-öø-ÿ' .-]+$/.test(s) && s.split(" ").filter((w) => /[A-Za-zÀ-ÖØ-öø-ÿ]{2,}/.test(w)).length >= 2;
  };

  const br = (d) => {
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(d || "");
    return m ? `${m[3]}/${m[2]}/${m[1]}` : d || "";
  };
  // `w` é uma função do modelo; com respostas de um modelo antigo ela pode lançar erro: nesse caso a pergunta some.
  const showQ = (q, A) => { if (!q.w) return true; try { return Boolean(q.w(A || {})); } catch (e) { return false; } };
  const visible = (tipo, A) => ((tipo && tipo.qs) || []).filter((q) => showQ(q, A));
  const rowFilled = (q, r) => r && String(r[q.cols[0].k] ?? "").trim();
  const cell = (c, v) => (c.t === "date" ? br(v) : String(v ?? ""));

  // Anexos que contam: os de perguntas do tipo arquivo ou de perguntas visíveis cuja resposta aceita anexo.
  function activeFiles(tipo, A, files) {
    const vis = new Map(visible(tipo, A).map((q) => [q.id, q]));
    return (files || []).filter((f) => {
      const q = vis.get(f.q);
      return q && (q.k === "files" || (typeof q.att === "function" && q.att(A[q.id])));
    });
  }
  const filesOf = (q, files) => (files || []).filter((f) => f.q === q.id);
  // `orFile`: um arquivo anexado (nesta pergunta ou nas listadas) vale como resposta.
  const orF = (q, files) => Boolean(q.orFile) && (q.orFile === 1 ? [q.id] : q.orFile).some((id) => (files || []).some((f) => f.q === id));

  function empty(q, v, A, files) {
    if (orF(q, files)) return false;
    if (q.k === "project") return !(A && A.projId);
    if (q.k === "table") return !(Array.isArray(v) ? v : []).some((r) => rowFilled(q, r));
    if (q.k === "multi") return !(Array.isArray(v) && v.length);
    if (q.k === "accept") return !v;
    if (q.k === "files") return !filesOf(q, files).length && !String(v || "").trim();
    return !String(v ?? "").trim();
  }

  function fmt(q, v, files) {
    const s = fmt0(q, v, files);
    const fs = q.k === "files" ? [] : filesOf(q, files).map((f) => f.name);
    return fs.length ? (s ? `${s}\n` : "") + `Anexos: ${fs.join(", ")}` : s;
  }

  function fmt0(q, v, files) {
    if (q.k === "date") return br(v);
    if (q.k === "accept") return v ? "Confirmado pelo solicitante" : "";
    if (q.k === "multi") return (Array.isArray(v) ? v : []).join("; ");
    if (q.k === "table") {
      return (Array.isArray(v) ? v : []).filter((r) => rowFilled(q, r))
        .map((r) => q.cols.map((c) => cell(c, r[c.k])).filter(Boolean).join(" · ")).join("\n");
    }
    if (q.k === "files") return [...filesOf(q, files).map((f) => f.name), v].filter(Boolean).join("\n");
    return String(v ?? "");
  }

  function pend(tipo, A, files, today) {
    const out = [];
    const now = today || new Date().toISOString().slice(0, 10);
    const act = activeFiles(tipo, A, files);
    for (const q of visible(tipo, A)) {
      const v = A[q.id];
      if (q.r === "obr" && empty(q, v, A, act)) { out.push({ id: q.id, m: `Falta responder: ${q.l}`, block: 1 }); continue; }
      if (q.name && v && !NAME_OK(v)) out.push({ id: q.id, m: "O nome do solicitante não é válido (use nome e sobrenome, só letras).", block: 1 });
      if (q.needEmail && v && !HAS_EMAIL(v)) out.push({ id: q.id, m: `"${q.l}" precisa de um e-mail válido.`, block: 1 });
      if (q.k === "email" && v && !EMAIL_OK(v)) out.push({ id: q.id, m: "O e-mail informado não é válido.", block: 1 });
      if (q.k === "long" && q.r === "obr" && !orF(q, act)) {
        const s = String(v || "").trim();
        if (s.length < 40 && !/^nenhuma\.?$/i.test(s)) out.push({ id: q.id, m: `Resposta curta demais em "${q.l}". Vale detalhar.` });
      }
      if (q.k === "date" && v && v < now) out.push({ id: q.id, m: `"${q.l}" já passou (${br(v)}).` });
      if (q.k === "multi" && (v || []).includes("Outro")) out.push({ id: q.id, m: `Em "${q.l}", descreva o item "Outro".` });
      const txt = typeof v === "string" ? v : JSON.stringify(v || "");
      if (SECRET.test(txt)) out.push({ id: q.id, m: `"${q.l}" parece conter senha, token ou chave. Remova e envie por canal seguro.`, block: 1 });
      else if (q.k !== "date" && (CPF.test(txt) || CARD.test(txt))) out.push({ id: q.id, m: `"${q.l}" parece conter CPF ou número de cartão (dado pessoal, LGPD). Confirme se é necessário; se não, remova.` });
    }
    try { if (tipo.chk) tipo.chk(A, act, out); } catch (e) { /* regra do tipo com defeito não derruba o envio */ }
    const seen = new Set();
    return out.filter((p) => !seen.has(p.m) && seen.add(p.m));
  }

  function headline(tipo, A, meta) {
    const m = meta || {};
    return {
      title: `Briefing de solicitação — ${tipo.n}`,
      line: [
        m.protocolo ? `Protocolo: ${m.protocolo}` : "",
        m.quando ? `Enviado em: ${m.quando}` : "",
        `por ${m.autorNome || A.solicitante || ""} (${m.autorEmail || A.email || ""})`,
        m.status ? `Situação: ${m.status}` : "",
      ].filter(Boolean),
      sub: [A.titulo, A.cliente, A.projeto].filter(Boolean).join(" · "),
    };
  }

  function renderHtml(tipo, A, filesAll, meta) {
    const files = activeFiles(tipo, A, filesAll);
    const qs = visible(tipo, A);
    const P = (meta && meta.pendencias) || [];
    const H = headline(tipo, A, meta);
    const th = 'style="border:1px solid #e6e6ec;padding:6px 8px;background:#f8f8fa;text-align:left"';
    const td = 'style="border:1px solid #e6e6ec;padding:6px 8px;vertical-align:top"';
    const tb = 'style="border-collapse:collapse;width:100%;margin:6px 0 14px"';
    let h = `<h1 style="font-size:24px;margin:0 0 4px">${esc(H.title)}</h1><p style="margin:0 0 4px">${H.line.map(esc).join(" · ")}</p><p style="margin:0 0 14px"><b>${esc(H.sub)}</b></p>`;
    if (P.length) h += `<div style="border-left:4px solid #9a6700;background:#fbf6ea;padding:8px 14px;margin:0 0 16px"><b>Atenção · Pontos de atenção para a triagem</b><ul style="margin:4px 0 0">${P.map((p) => `<li>${esc(p.m)}</li>`).join("")}</ul></div>`;
    tipo.secs.forEach((s, j) => {
      const it = qs.filter((q) => q.s === j && !empty(q, A[q.id], A, files));
      if (!it.length) return;
      h += `<h2 style="font-size:18px;margin:18px 0 6px;color:#051e34;border-bottom:2px solid #ff1234;padding-bottom:4px">${esc(s)}</h2>`;
      const short = it.filter((q) => !["long", "table", "files"].includes(q.k));
      if (short.length) h += `<table ${tb}><tr><th ${th}>Campo</th><th ${th}>Resposta</th></tr>${short.map((q) => `<tr data-campo="${esc(q.id)}"><td ${td} width="38%">${esc(q.l)}</td><td ${td}>${esc(fmt(q, A[q.id], files)).replace(/\n/g, "<br>")}</td></tr>`).join("")}</table>`;
      for (const q of it) {
        if (q.k === "table") {
          h += `<div data-campo="${esc(q.id)}"><h3 style="font-size:15px;margin:10px 0 4px">${esc(q.l)}</h3><table ${tb}><tr>${q.cols.map((c) => `<th ${th}>${esc(c.l)}</th>`).join("")}</tr>${A[q.id].filter((r) => rowFilled(q, r)).map((r) => `<tr>${q.cols.map((c) => `<td ${td}>${esc(cell(c, r[c.k]))}</td>`).join("")}</tr>`).join("")}</table></div>`;
        } else if (q.k === "long" || q.k === "files") {
          h += `<div data-campo="${esc(q.id)}"><h3 style="font-size:15px;margin:10px 0 4px">${esc(q.l)}</h3><p style="margin:0 0 10px">${esc(fmt(q, A[q.id], files)).replace(/\n/g, "<br>")}</p></div>`;
        }
      }
    });
    return h;
  }

  const mdCell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

  function renderMarkdown(tipo, A, filesAll, meta) {
    const files = activeFiles(tipo, A, filesAll);
    const qs = visible(tipo, A);
    const P = (meta && meta.pendencias) || [];
    const H = headline(tipo, A, meta);
    const out = [`# ${H.title}`, "", H.line.join(" · "), "", `**${H.sub}**`, ""];
    if (P.length) out.push("> **Pontos de atenção para a triagem**", ...P.map((p) => `> - ${p.m}`), "");
    tipo.secs.forEach((s, j) => {
      const it = qs.filter((q) => q.s === j && !empty(q, A[q.id], A, files));
      if (!it.length) return;
      out.push(`## ${s}`, "");
      for (const q of it) {
        if (q.k === "table" || q.k === "long" || q.k === "files") { if (String(out[out.length - 1]).startsWith("- ")) out.push(""); }
        if (q.k === "table") {
          out.push(`### ${q.l}`, "", `| ${q.cols.map((c) => mdCell(c.l)).join(" | ")} |`, `| ${q.cols.map(() => "---").join(" | ")} |`);
          for (const r of A[q.id].filter((x) => rowFilled(q, x))) out.push(`| ${q.cols.map((c) => mdCell(cell(c, r[c.k]))).join(" | ")} |`);
          out.push("");
        } else if (q.k === "long" || q.k === "files") {
          out.push(`### ${q.l}`, "", fmt(q, A[q.id], files), "");
        } else {
          out.push(`- **${q.l}:** ${fmt(q, A[q.id], files).replace(/\r?\n/g, "; ")}`);
        }
      }
      out.push("");
    });
    return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }

  return { esc, br, redact, SECRET, EMAIL_OK, HAS_EMAIL, NAME_OK, activeFiles, orF, visible, rowFilled, cell, empty, fmt, pend, renderHtml, renderMarkdown };
});
