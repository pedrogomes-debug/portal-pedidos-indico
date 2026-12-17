/*
 * Modelos de briefing no servidor e validação das respostas.
 *
 * Carrega o MESMO types.js e doc.js que o navegador usa (public/briefing/), via node:vm com um
 * `window` falso. São arquivos do próprio projeto, não vêm de usuário.
 *
 * O navegador pode ser burlado, então o servidor refaz tudo: descarta chaves que não são
 * perguntas, confere o formato de cada tipo de campo, impõe limites, recusa texto que parece
 * senha e exige as perguntas obrigatórias visíveis (aplicando a condição `w` de cada pergunta).
 * `files` é a lista de anexos no formato {q, name} (q = id da pergunta; ver doc.js) e `projetos`
 * é a lista atual (config + criados no portal), passada a cada chamada.
 */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PUBLIC_BRF = path.join(__dirname, "..", "public", "briefing");
const DOC = require(path.join(PUBLIC_BRF, "doc.js"));

const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(PUBLIC_BRF, "types.js"), "utf8"), sandbox, { filename: "types.js", timeout: 2000 });
const TYPES = sandbox.window.BRF_TYPES || [];
const BY_ID = new Map(TYPES.map((t) => [t.id, t]));

const LIMITS = { short: 1000, long: 10000, cell: 1000, rows: 50, multi: 40, multiItem: 500 };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const getTipo = (id) => (typeof id === "string" ? BY_ID.get(id) || null : null);

// `final` = false (criar/corrigir rascunho): os anexos ainda não subiram, então a falta de arquivo não bloqueia.
// No envio (`final` true) a falta de anexo obrigatório bloqueia.
function validateRespostas({ tipo, raw, projetos, files, session, HttpError, final = true }) {
  const bad = (msg) => { throw new HttpError(400, msg); };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) bad("Respostas inválidas.");
  const A = {};
  const str = (v, max, label) => {
    if (typeof v !== "string") bad(`Resposta inválida em "${label}".`);
    const s = v.replace(/\u0000/g, "").trim();
    if (s.length > max) bad(`"${label}" passou de ${max} caracteres.`);
    return s;
  };

  for (const q of tipo.qs) {
    const v = raw[q.id];
    if (v === undefined || v === null) continue;
    switch (q.k) {
      case "project": {
        if (raw.projId === undefined || raw.projId === null) break;
        const p = projetos.find((x) => x.id === raw.projId);
        if (!p) bad("Projeto desconhecido.");
        A.projId = p.id;
        A.cliente = p.nome;
        break;
      }
      case "date": {
        const s = str(v, 10, q.l);
        if (s && !DATE_RE.test(s)) bad(`Data inválida em "${q.l}".`);
        A[q.id] = s;
        break;
      }
      case "long":
      case "files":
        A[q.id] = str(v, LIMITS.long, q.l);
        break;
      case "choice": {
        const s = str(v, LIMITS.short, q.l);
        if (s && !(q.o || []).includes(s) && !q.other) bad(`Opção inválida em "${q.l}".`);
        A[q.id] = s;
        break;
      }
      case "multi": {
        if (!Array.isArray(v) || v.length > LIMITS.multi) bad(`Resposta inválida em "${q.l}".`);
        A[q.id] = v.map((item) => {
          const s = str(item, LIMITS.multiItem, q.l);
          if (!(q.o || []).includes(s) && !(q.other && /^Outro/.test(s))) bad(`Opção inválida em "${q.l}".`);
          return s;
        });
        break;
      }
      case "table": {
        if (!Array.isArray(v) || v.length > LIMITS.rows) bad(`"${q.l}" aceita até ${LIMITS.rows} linhas.`);
        A[q.id] = v.map((row) => {
          if (!row || typeof row !== "object" || Array.isArray(row)) bad(`Resposta inválida em "${q.l}".`);
          const out = {};
          for (const c of q.cols) {
            if (row[c.k] === undefined || row[c.k] === null) continue;
            const s = str(String(row[c.k]), LIMITS.cell, q.l);
            if (c.t === "select" && s && !(c.o || []).includes(s)) bad(`Opção inválida em "${q.l}".`);
            if (c.t === "date" && s && !DATE_RE.test(s)) bad(`Data inválida em "${q.l}".`);
            out[c.k] = s;
          }
          return out;
        });
        break;
      }
      case "accept":
        if (typeof v !== "boolean") bad(`Resposta inválida em "${q.l}".`);
        A[q.id] = v;
        break;
      default:
        A[q.id] = str(v, q.k === "email" ? 200 : LIMITS.short, q.l);
    }
  }

  // Identidade vem da sessão, nunca do corpo da requisição.
  A.email = session.email;
  if (!A.solicitante) A.solicitante = session.nome;
  // Nome do solicitante: espaços repetidos viram um só antes de validar (o navegador faz o mesmo).
  for (const q of tipo.qs) if (q.name && typeof A[q.id] === "string") A[q.id] = A[q.id].replace(/\s+/g, " ").trim();

  const byId = new Map(tipo.qs.map((q) => [q.id, q]));
  const blockers = DOC.pend(tipo, A, files || []).filter((p) => {
    if (!p.block) return false;
    const q = byId.get(p.id);
    return final || !(q && (q.k === "files" || q.orFile) && /^Falta responder/.test(p.m));
  });
  if (blockers.length) bad(blockers.map((p) => p.m).join(" "));
  return A;
}

module.exports = { TYPES, getTipo, validateRespostas, DOC };
