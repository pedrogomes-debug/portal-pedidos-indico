/*
 * Sobe o Hub em modo de desenvolvimento, com o Paperclip simulado e o disparador simulado
 * no mesmo processo (sem .env). Só para ver o Hub funcionando localmente: node scripts/dev-hub.js
 */
const path = require("node:path");
const fs = require("node:fs");
const { start: startPaperclip } = require("../test/mock-paperclip");
const { start: startDisparador } = require("../test/mock-disparador");

(async () => {
  const pc = await startPaperclip(3199);
  const disp = await startDisparador(3198);
  const dataDir = path.join(__dirname, "..", "data-dev");
  fs.mkdirSync(dataDir, { recursive: true });
  Object.assign(process.env, {
    PORT: process.env.PORT || "3200",
    DATA_DIR: dataDir,
    PAPERCLIP_URL: `http://localhost:${pc.port}`,
    PAPERCLIP_PORTAL_API_KEY: "chave-de-desenvolvimento-nao-vazar-0123456789",
    PAPERCLIP_COMPANY_ID: "mock",
    YODA_AGENT_ID: "0a11b5c5-bfe7-4ea7-9328-c765033a2bd2",
    HUB_ADMIN_EMAIL: process.env.HUB_ADMIN_EMAIL || "admin@indico.net.br",
    HUB_ADMIN_NAME: process.env.HUB_ADMIN_NAME || "Admin do Hub",
    PO_EMAIL: process.env.PO_EMAIL || "po@indico.net.br",
    PO_NAME: process.env.PO_NAME || "PO da Indico",
    DISPARADOR_URL: `http://localhost:${disp.port}/send`,
    DISPARADOR_API_KEY: "chave-do-disparador-simulado",
    AUTH_LIMIT: "1000",
  });
  // mostra no console cada e-mail que o disparador simulado recebe (com o link)
  const seen = new Set();
  setInterval(() => {
    for (const m of disp.state.messages) {
      if (seen.has(m)) continue;
      seen.add(m);
      const link = /https?:\/\/[^\s"<]+\?t=[A-Za-z0-9_-]+/.exec(m.body.text || "");
      console.log(`[disparador simulado] para ${m.body.to}: ${m.body.subject}${link ? `\n  ${link[0]}` : ""}`);
    }
  }, 500).unref();
  console.log(`Paperclip simulado em http://localhost:${pc.port}, disparador simulado em http://localhost:${disp.port}/__state`);
  require("../server.js");
})();
