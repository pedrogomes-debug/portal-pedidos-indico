/*
 * Utilitários de arquivo compartilhados (entregas dos pedidos e anexos dos briefings):
 * tipos aceitos (decididos pela extensão, nunca pelo navegador), conferência do começo do
 * arquivo, nome limpo e Content-Disposition seguro.
 */

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// Tipos permitidos no envio (extensão -> tipo que o servidor assume; o tipo do navegador é ignorado).
const UPLOAD_TYPES = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
};
const MAGIC = {
  png: [0x89, 0x50, 0x4e, 0x47], jpg: [0xff, 0xd8, 0xff], jpeg: [0xff, 0xd8, 0xff], gif: [0x47, 0x49, 0x46, 0x38],
  pdf: [0x25, 0x50, 0x44, 0x46], zip: [0x50, 0x4b], docx: [0x50, 0x4b], xlsx: [0x50, 0x4b], pptx: [0x50, 0x4b],
};

function extOf(name) {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(name || "");
  return m ? m[1].toLowerCase() : "";
}

function isMarkdownName(name, type) {
  return /^text\/(markdown|x-markdown)/i.test(type || "") || ["md", "markdown"].includes(extOf(name));
}

function cleanName(name, fallback = "arquivo") {
  const n = String(name || "")
    .replace(/[\u0000-\u001f\u007f"\\/:*?<>|]+/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 120);
  return n || fallback;
}

// Content-Disposition seguro: nome ASCII simples + filename* em UTF-8.
function disposition(kind, name) {
  const safe = cleanName(name);
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_").replace(/[%;,]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`;
}

// Confere se os bytes batem com a extensão. Devolve true quando está ok.
function matchesMagic(ext, data) {
  const magic = MAGIC[ext];
  if (magic && !magic.every((b, i) => data[i] === b)) return false;
  if (ext === "webp" && !(data.subarray(0, 4).toString() === "RIFF" && data.subarray(8, 12).toString() === "WEBP")) return false;
  return true;
}

module.exports = { MAX_UPLOAD_BYTES, UPLOAD_TYPES, MAGIC, extOf, isMarkdownName, cleanName, disposition, matchesMagic };
