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

  function load() {
    try {
      return { ...emptyDb(), ...JSON.parse(fs.readFileSync(file, "utf8")) };
    } catch {
      return emptyDb();
    }
  }

  function save(db) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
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
