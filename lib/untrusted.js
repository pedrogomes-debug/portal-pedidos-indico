/*
 * Bloco de texto não confiável: tudo que o solicitante escreveu vai dentro de um bloco cercado,
 * com cerca maior que qualquer sequência de crases do texto. Assim o conteúdo não consegue
 * "fechar" o bloco e virar instrução para o Yoda ou para a IA.
 */

function untrustedBlock(text) {
  const longest = Math.max(2, ...(text.match(/`+/g) || []).map((s) => s.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

module.exports = { untrustedBlock };
