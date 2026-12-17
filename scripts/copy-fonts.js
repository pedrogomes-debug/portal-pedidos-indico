/*
 * Copia as fontes Montserrat e JetBrains Mono (pacotes @fontsource, licença OFL) de node_modules
 * para public/fonts/files. Roda sozinho no `npm install` (postinstall). Não falha a instalação:
 * se algo der errado, só avisa e a página usa a fonte padrão do sistema.
 */
const fs = require("node:fs");
const path = require("node:path");

const OUT = path.join(__dirname, "..", "public", "fonts", "files");
const FILES = {
  montserrat: [400, 500, 600, 700].map((w) => `montserrat-latin-${w}-normal.woff2`),
  "jetbrains-mono": [400, 500].map((w) => `jetbrains-mono-latin-${w}-normal.woff2`),
};

try {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [pkg, files] of Object.entries(FILES)) {
    for (const file of files) {
      fs.copyFileSync(path.join(__dirname, "..", "node_modules", "@fontsource", pkg, "files", file), path.join(OUT, file));
    }
  }
} catch (err) {
  console.warn(`Fontes não copiadas (${err.message}). Rode "npm install" de novo.`);
}
