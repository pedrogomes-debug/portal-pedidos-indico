/*
 * Projetos do briefing: os do arquivo de config (config/briefing-projetos.json) mais os criados
 * pelo PO no portal (db.projetos). Nomes repetidos (ignorando acento e maiúsculas) viram um só.
 */

const crypto = require("node:crypto");

const norm = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "projeto";

function listProjetos(fixos, db) {
  const seen = new Set();
  const out = [];
  for (const p of [...fixos, ...(db.projetos || [])]) {
    const k = norm(p.nome);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ id: p.id, nome: p.nome });
  }
  return out.sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
}

// Valida o nome digitado. Devolve o nome limpo ou lança `bad(mensagem)`.
function cleanNome(raw, bad) {
  const nome = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (nome.length < 2 || nome.length > 80) bad("O nome do projeto precisa ter de 2 a 80 caracteres.");
  if (!/[\p{L}\p{N}]/u.test(nome)) bad("O nome do projeto precisa ter pelo menos uma letra ou número.");
  if (/[\/\\:*?"<>|#%]/.test(nome)) bad('O nome do projeto não pode ter / \\ : * ? " < > | # %.');
  return nome;
}

// Devolve { projeto, criado }. Se já existe, devolve o existente e `criado: false`.
function criarProjeto(db, fixos, nome, por, nowIso) {
  const exists = listProjetos(fixos, db).find((p) => norm(p.nome) === norm(nome));
  if (exists) return { projeto: exists, criado: false };
  const ids = new Set([...fixos.map((p) => p.id), ...db.projetos.map((p) => p.id)]);
  let id = slug(nome);
  while (ids.has(id)) id = `${slug(nome)}-${crypto.randomBytes(2).toString("hex")}`;
  const projeto = { id, nome, criadoPor: por, criadoEm: nowIso };
  db.projetos.push(projeto);
  return { projeto: { id, nome }, criado: true };
}

module.exports = { norm, listProjetos, cleanNome, criarProjeto };
