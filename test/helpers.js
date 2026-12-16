/*
 * Apoio dos testes do Portal do PO: sobe o Paperclip simulado e o portal real (processo filho,
 * pasta de dados temporária) e dá um cliente HTTP com cookie de sessão e Origin certo.
 * O login usa o link que o portal "envia" por e-mail, lido do outbox do modo simulado.
 */
const { spawn } = require("node:child_process");
const net = require("node:net");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { start: startMock } = require("./mock-paperclip");

const API_KEY = "chave-de-teste-nao-vazar-0123456789";
const YODA_ID = "0a11b5c5-bfe7-4ea7-9328-c765033a2bd2";

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

async function startPortal({ env = {}, dir, mock } = {}) {
  const ownMock = !mock;
  mock = mock || (await startMock(0));
  const dataDir = dir || fs.mkdtempSync(path.join(os.tmpdir(), "portal-test-"));
  const port = await freePort();
  const base = `http://localhost:${port}`;
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      PAPERCLIP_URL: `http://localhost:${mock.port}`,
      PAPERCLIP_PORTAL_API_KEY: API_KEY,
      PAPERCLIP_COMPANY_ID: "d71b6eca-1010-4f43-a36d-e4e2bd3f6cc5",
      YODA_AGENT_ID: YODA_ID,
      PORTAL_ACCESS_CODE: "codigo-teste",
      PORTAL_PUBLIC_URL: base,
      PO_EMAIL: "patrick.ueda@indico.net.br",
      ALLOWED_EMAIL_DOMAINS: "indico.net.br",
      BRIEFING_WRITE_LIMIT: "100000",
      AUTH_LINK_LIMIT: "100000",
      BRIEFING_SYNC_INTERVAL_MS: "3600000",
      SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: "", MAIL_FROM: "", MAIL_NOTIFY_AUTHOR: "",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (d) => { logs += d; });
  child.stderr.on("data", (d) => { logs += d; });
  for (let i = 0; i < 100; i++) {
    try { await fetch(`${base}/api/auth/eu`); break; } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 100));
    if (child.exitCode !== null) throw new Error(`portal não subiu: ${logs}`);
  }

  const outboxFile = path.join(dataDir, "outbox.jsonl");
  const outbox = () => (fs.existsSync(outboxFile) ? fs.readFileSync(outboxFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

  function client(cookieInit = "") {
    let cookie = cookieInit;
    async function request(method, url, { json, raw, origin = base, headers = {} } = {}) {
      const h = { ...headers };
      if (origin) h.Origin = origin;
      if (cookie) h.Cookie = cookie;
      let body;
      if (json !== undefined) { h["Content-Type"] = "application/json"; body = JSON.stringify(json); }
      if (raw !== undefined) { h["Content-Type"] = "application/octet-stream"; body = raw; }
      const res = await fetch(base + url, { method, headers: h, body, redirect: "manual" });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      return { status: res.status, body: data, headers: res.headers, text };
    }
    return { request, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
  }

  // Pede o link, lê o e-mail simulado e entra. Devolve um cliente já autenticado.
  async function login(email) {
    const c = client();
    const before = outbox().length;
    const r = await c.request("POST", "/api/auth/link", { json: { email } });
    if (r.status !== 200) throw new Error(`link falhou: ${r.status} ${r.text}`);
    const mail = outbox().slice(before).find((m) => m.to === email);
    if (!mail) throw new Error(`nenhum e-mail para ${email}`);
    const link = /https?:\/\/[^\s"<]+\/auth\/entrar\?t=[A-Za-z0-9_-]+/.exec(mail.text)[0];
    const res = await fetch(link, { redirect: "manual" });
    const setCookie = res.headers.get("set-cookie");
    if (res.status !== 302 || !setCookie) throw new Error(`login falhou: ${res.status}`);
    c.cookie = setCookie.split(";")[0];
    c.link = link;
    c.setCookie = setCookie;
    return c;
  }

  async function stop() {
    child.kill();
    await new Promise((r) => (child.exitCode !== null ? r() : child.once("exit", r)));
    if (ownMock) await mock.close();
    if (!dir) fs.rmSync(dataDir, { recursive: true, force: true });
  }

  return { base, mock, dataDir, client, login, outbox, stop, logs: () => logs };
}

// Briefing válido do tipo "bucket" (poucas perguntas obrigatórias).
const validBucket = (over = {}) => ({
  tipo: "bucket",
  respostas: {
    solicitante: "Ana Autora",
    cliente: "BTB",
    projId: "btb",
    contato: "Maria Souza - maria@cliente.com",
    titulo: "cliente-projeto-arquivos",
    funcao: "Guardar as bases enviadas pelo cliente e receber arquivos de uma integração semanal.",
    acessos: [{ nome: "Ana", email: "ana@indico.net.br", tipo: "Leitura e escrita" }],
    ...over,
  },
});

// Briefing válido do tipo "beneficio" (outro tipo, para testar o filtro do Gantt).
const validBeneficio = (over = {}) => ({
  tipo: "beneficio",
  respostas: {
    solicitante: "Ana Autora", cliente: "BTB", projId: "btb", contato: "Maria, maria@cliente.com",
    titulo: "20% de desconto em todo o site", nomeben: "Loja X",
    descricao: "O participante ganha 20% de desconto em toda a loja virtual do parceiro.",
    modo: "1. Acesse pelo link; 2. Escolha os produtos; 3. Use o código no carrinho.",
    imagem: "Logo enviado por e-mail.", resgate: "https://loja.example/resgate", vigencia: "01/01 a 31/03", regras: "Nenhuma",
    ...over,
  },
});

// Briefing válido do tipo "ajuste": tem pergunta que aceita anexo ("evidencias"), ao contrário do bucket.
const Q_ANEXO = "evidencias";
const validAjuste = (over = {}) => ({
  tipo: "ajuste",
  respostas: {
    solicitante: "Ana Autora", cliente: "BTB", projId: "btb", contato: "Maria Souza - maria@cliente.com",
    limite: addDays(20), titulo: "Ajuste no extrato", prioridade: "Média",
    oque: "Trocar o texto do botão de resgate na tela de extrato para deixar mais claro.",
    onde: "Tela de extrato", motivo: "Os participantes não entendem o texto atual do botão.",
    atual: "O botão diz Resgatar e confunde quem quer só consultar.", esperado: "O botão deve dizer Resgatar prêmio.",
    regras: "Nenhuma", erro: "Não",
    ...over,
  },
});

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

const addDays = (n) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

module.exports = { startPortal, validAjuste, Q_ANEXO, validBucket, validBeneficio, PNG, API_KEY, YODA_ID, addDays };
