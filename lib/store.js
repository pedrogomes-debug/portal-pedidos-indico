/*
 * Armazenamento dos briefings: um arquivo JSON (data/briefings.json) com gravação atômica
 * (arquivo .tmp e depois rename), no mesmo padrão do requests.json.
 *
 * Toda mudança passa por `mutate(fn)`: lê, aplica `fn` e grava, de forma SÍNCRONA, sem nenhum
 * `await` no meio. Como o servidor é um processo só, isso impede que uma escrita apague a outra.
 * Se `fn` lançar erro (ex.: 409 de estado inesperado), nada é gravado.
 */

const fs = require("node:fs");
const path = require("node:path");

const emptyDb = () => ({ briefings: {}, funcionarios: {}, sessoes: {}, linksLogin: {} });

function create(dir) {
  const file = path.join(dir, "briefings.json");

  // Só "arquivo não existe" vira banco vazio. Qualquer outro erro (JSON corrompido, permissão,
  // disco) lança: devolver vazio aqui faria a próxima gravação apagar todos os briefings.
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
    return { ...emptyDb(), ...parsed };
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

module.exports = { create };
