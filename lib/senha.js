/*
 * Senhas do Indico Hub: scrypt (node:crypto), sal aleatório por senha, comparação em tempo
 * constante. Formato guardado: "scrypt$N$<sal base64>$<hash base64>". A senha em claro nunca é
 * gravada nem vai para o log.
 */

const crypto = require("node:crypto");

const N = 16384, R = 8, P = 1, KEYLEN = 32;
const MIN = 8, MAX = 200;

function hash(senha) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(senha), salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${salt.toString("base64")}$${key.toString("base64")}`;
}

// Hash de uma senha que ninguém tem: usado para a verificação levar o mesmo tempo quando o
// e-mail não existe (assim o tempo de resposta não revela quais e-mails têm conta).
const DUMMY = hash(crypto.randomBytes(12).toString("hex"));

function verify(senha, stored) {
  const parts = String(stored || DUMMY).split("$");
  if (parts.length !== 4 || parts[0] !== "scrypt") return false;
  const n = Number(parts[1]);
  const salt = Buffer.from(parts[2], "base64");
  const expected = Buffer.from(parts[3], "base64");
  let key;
  try {
    key = crypto.scryptSync(String(senha), salt, expected.length, { N: n, r: R, p: P });
  } catch {
    return false;
  }
  return key.length === expected.length && crypto.timingSafeEqual(key, expected) && Boolean(stored);
}

// Devolve a mensagem de erro, ou null se a senha serve.
function validate(senha) {
  if (typeof senha !== "string") return "Informe a senha.";
  if (senha.length < MIN) return `A senha precisa ter pelo menos ${MIN} caracteres.`;
  if (senha.length > MAX) return `A senha passou de ${MAX} caracteres.`;
  if (!/[A-Za-z]/.test(senha) || !/\d/.test(senha)) return "A senha precisa ter letras e números.";
  return null;
}

module.exports = { hash, verify, validate, MIN };
