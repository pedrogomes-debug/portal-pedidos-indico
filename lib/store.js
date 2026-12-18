/*
 * Armazenamento do Indico Hub: um arquivo JSON (data/briefings.json) com gravação atômica
 * (arquivo .tmp e depois rename), no mesmo padrão do requests.json.
 *
 * Guarda usuários do Hub (com senha, papel e ferramentas), sessões, tokens de convite e de
 * redefinição de senha, briefings e projetos.
 *
 * Toda mudança passa por `mutate(fn)`: lê, aplica `fn` e grava, de forma SÍNCRONA, sem nenhum
 * `await` no meio. Como o servidor é um processo só, isso impede que uma escrita apague a outra.
 * Se `fn` lançar erro (ex.: 409 de estado inesperado), nada é gravado.
 */

const fs = require("node:fs");
const path = require("node:path");

const SCHEMA = 4;

/*
 * Migração do banco (idempotente, roda a cada leitura e só mexe em banco antigo):
 * versão 2: "recusado" (podia corrigir e reenviar) passa a "ajustes_solicitados"; nas decisões,
 * resultado "recusado" vira "ajustes" e o motivo vira comentário.
 * versão 3: briefings já enviados antes da cópia no Drive ganham a cópia pendente da versão atual
 * (`doc: null`: o documento é montado na hora da cópia), para também irem ao Drive.
 * versão 4 (Indico Hub): os "funcionários" do PO viram usuários do Hub (mesmo id, então os
 * briefings direcionados continuam apontando para a pessoa certa), ainda sem senha: o admin
 * reenvia o convite. Links mágicos e sessões antigas são descartados (agora o login é com senha).
 */
const ENVIADOS = ["aguardando_aprovacao", "aprovado", "ajustes_solicitados", "reprovado"];
function migrate(db) {
  if ((db.versaoEsquema || 1) >= SCHEMA) return db;
  const from = db.versaoEsquema || 1;
  if (from < 2) {
    for (const b of Object.values(db.briefings || {})) {
      if (b.estado === "recusado") b.estado = "ajustes_solicitados";
      for (const d of b.decisoes || []) {
        if (d.resultado !== "recusado") continue;
        d.resultado = "ajustes";
        d.comentario = d.motivo ?? null;
        d.ajustes = d.ajustes || [];
      }
      for (const e of b.eventos || []) {
        if (e.tipo === "recusado") e.tipo = "ajustes_solicitados";
        if (e.para === "recusado") e.para = "ajustes_solicitados";
        if (e.de === "recusado") e.de = "ajustes_solicitados";
      }
    }
  }
  if (from < 3) {
    if (!Array.isArray(db.projetos)) db.projetos = [];
    for (const b of Object.values(db.briefings || {})) {
      if (b.drive || !b.enviadoEm || !ENVIADOS.includes(b.estado)) continue;
      b.drive = { versoes: { [b.versao]: {
        estado: "pendente", doc: null, anexos: (b.anexos || []).map((a) => ({ id: a.id, nome: a.nome })),
        pastaId: null, docEnviado: false, anexosEnviados: [], ignorados: [], faltando: [], tentativas: 0, erro: null, ultimaTentativaEm: null, concluidoEm: null,
      } } };
    }
  }
  if (from < 4) {
    db.usuarios = db.usuarios || {};
    for (const f of Object.values(db.funcionarios || {})) {
      if (db.usuarios[f.id]) continue;
      db.usuarios[f.id] = {
        id: f.id, nome: f.nome, email: f.email, ativo: f.ativo !== false, equipe: f.equipe || "",
        papel: "usuario", ferramentas: ["briefing"], senhaHash: null, convite: null,
        criadoEm: f.criadoEm || new Date().toISOString(), criadoPor: "migracao", ultimoAcessoEm: null,
      };
    }
    delete db.funcionarios;
    delete db.linksLogin;
    db.sessoes = {};
    db.tokens = {};
  }
  db.versaoEsquema = SCHEMA;
  return db;
}

const emptyDb = () => ({ briefings: {}, usuarios: {}, sessoes: {}, tokens: {}, projetos: [], versaoEsquema: SCHEMA });

function create(dir) {
  const file = path.join(dir, "briefings.json");

  // Só "arquivo não existe" vira banco vazio. Qualquer outro erro (JSON corrompido, permissão,
  // disco) lança: devolver vazio aqui faria a próxima gravação apagar todos os dados.
  function load() {
    let raw;
    try {
      raw = fs.readFileSync(file, "utf8");
    } catch (err) {
      if (err && err.code === "ENOENT") return emptyDb();
      throw err;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("briefings.json inválido.");
    return migrate({ ...emptyDb(), ...(parsed.versaoEsquema ? {} : { versaoEsquema: 1 }), ...parsed });
  }

  // Grava no .tmp (com fsync), guarda a versão anterior em .bak e só então troca o arquivo.
  function save(db) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    const fd = fs.openSync(tmp, "w");
    try {
      fs.writeSync(fd, JSON.stringify(db, null, 2));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
    fs.renameSync(tmp, file);
  }

  function mutate(fn) {
    const db = load();
    const result = fn(db);
    save(db);
    return result;
  }

  return { load, save, mutate, dir, file };
}

module.exports = { create, migrate, SCHEMA };
