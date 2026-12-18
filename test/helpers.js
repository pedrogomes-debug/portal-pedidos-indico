/*
 * Apoio dos testes do Indico Hub: sobe o Paperclip simulado e o Hub real (processo filho, pasta
 * de dados temporária) e dá um cliente HTTP com cookie de sessão e Origin certo.
 *
 * Login: o Hub só aceita quem foi convidado. O PO dos testes é também o admin (HUB_ADMIN_EMAIL):
 * na subida ele recebe o convite no outbox simulado; `login(email)` aceita o convite (cria a
 * senha) na primeira vez e entra com a senha nas seguintes. Para outros e-mails, o admin convida
 * a pessoa pela API (com Briefing e Pedidos) e a pessoa aceita o convite do outbox.
 */
const { spawn } = require("node:child_process");
const net = require("node:net");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { start: startMock } = require("./mock-paperclip");

const API_KEY = "chave-de-teste-nao-vazar-0123456789";
const YODA_ID = "0a11b5c5-bfe7-4ea7-9328-c765033a2bd2";
const PO = "patrick.ueda@indico.net.br";
const SENHA = "Senha-de-teste-123";

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

const prettyName = (email) => email.split("@")[0].split(/[._-]+/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join(" ");

async function startPortal({ env = {}, dir, mock } = {}) {
  const ownMock = !mock;
  mock = mock || (await startMock(0));
  const dataDir = dir || fs.mkdtempSync(path.join(os.tmpdir(), "portal-test-"));
  const port = await freePort();
  const base = `http://localhost:${port}`;
  let child;
  try { return await boot(); } catch (e) { if (child) child.kill(); if (ownMock) await mock.close(); throw e; }
  async function boot() {
  child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      PAPERCLIP_URL: `http://localhost:${mock.port}`,
      PAPERCLIP_PORTAL_API_KEY: API_KEY,
      PAPERCLIP_COMPANY_ID: "d71b6eca-1010-4f43-a36d-e4e2bd3f6cc5",
      YODA_AGENT_ID: YODA_ID,
      PORTAL_PUBLIC_URL: base,
      HUB_ADMIN_EMAIL: PO,
      HUB_ADMIN_NAME: "Patrick Ueda",
      PO_EMAIL: PO,
      PO_NAME: "Patrick Ueda",
      BRIEFING_WRITE_LIMIT: "100000",
      AUTH_LIMIT: "100000",
      BRIEFING_SYNC_INTERVAL_MS: "3600000",
      SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: "", MAIL_FROM: "", MAIL_NOTIFY_AUTHOR: "",
      DISPARADOR_URL: "", DISPARADOR_API_KEY: "",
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
  function outbox() { return fs.existsSync(outboxFile) ? fs.readFileSync(outboxFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []; }

  // O convite do admin é emitido logo depois do listen; espera ele aparecer no outbox (só no modo simulado).
  if (!env.DISPARADOR_URL && !env.SMTP_HOST) for (let i = 0; i < 100 && !outbox().some((m) => m.to === (env.HUB_ADMIN_EMAIL || PO).toLowerCase()); i++) await new Promise((r) => setTimeout(r, 50));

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

  const conviteLink = (email) => {
    const mail = outbox().filter((m) => m.to === email && /convite|acesso ao Indico Hub/i.test(m.subject)).pop();
    const m = mail && /https?:\/\/[^\s"<]+\/convite\?t=([A-Za-z0-9_-]+)/.exec(mail.text);
    return m ? { link: m[0], token: m[1] } : null;
  };

  const takeCookie = (c, r) => {
    const sc = r.headers.get("set-cookie");
    if (!sc) throw new Error(`sem cookie: ${r.status} ${r.text}`);
    c.cookie = sc.split(";")[0];
    c.setCookie = sc;
  };

  // Aceita o convite mais recente do e-mail (cria a senha) e devolve um cliente logado.
  async function aceitarConvite(email, senha = SENHA) {
    const found = conviteLink(email);
    if (!found) throw new Error(`nenhum convite para ${email}`);
    const c = client();
    const r = await c.request("POST", "/api/auth/convite", { json: { t: found.token, senha } });
    if (r.status !== 200) throw new Error(`convite falhou: ${r.status} ${r.text}`);
    takeCookie(c, r);
    c.link = found.link;
    return c;
  }

  // Entra com e-mail e senha.
  async function entrar(email, senha = SENHA) {
    const c = client();
    const r = await c.request("POST", "/api/auth/entrar", { json: { email, senha } });
    if (r.status !== 200) throw new Error(`login falhou: ${r.status} ${r.text}`);
    takeCookie(c, r);
    return c;
  }

  let adminClient = null;
  async function admin() {
    if (adminClient) return adminClient;
    const adminEmail = (env.HUB_ADMIN_EMAIL || PO).toLowerCase();
    adminClient = conviteLink(adminEmail) && !(await entrarOk(adminEmail)) ? await aceitarConvite(adminEmail) : await entrar(adminEmail);
    return adminClient;
  }
  async function entrarOk(email) {
    const r = await client().request("POST", "/api/auth/entrar", { json: { email, senha: SENHA } });
    return r.status === 200;
  }

  // Garante que a pessoa existe (o admin convida se preciso), aceita o convite e entra.
  // Opções: ferramentas (padrão: briefing e pedidos), papel.
  async function login(email, { ferramentas, papel, nome } = {}) {
    email = email.toLowerCase();
    if (await entrarOk(email)) return entrar(email);
    const adm = await admin();
    if (await entrarOk(email)) return entrar(email); // era o próprio admin, que acabou de aceitar o convite
    const lista = (await adm.request("GET", "/api/admin/usuarios")).body.items;
    const existing = lista.find((u) => u.email === email);
    if (!existing) {
      const r = await adm.request("POST", "/api/admin/usuarios", { json: { nome: nome || prettyName(email), email, ferramentas: ferramentas || ["briefing", "pedidos"], papel: papel || "usuario" } });
      if (r.status !== 201) throw new Error(`convite não criado: ${r.status} ${r.text}`);
    } else if (!existing.senhaDefinida && !conviteLink(email)) {
      await adm.request("POST", `/api/admin/usuarios/${existing.id}/convite`);
    }
    return aceitarConvite(email);
  }

  async function stop() {
    child.kill();
    await new Promise((r) => (child.exitCode !== null ? r() : child.once("exit", r)));
    if (ownMock) await mock.close();
    if (!dir) fs.rmSync(dataDir, { recursive: true, force: true });
  }

  return { base, mock, dataDir, client, login, admin, entrar, aceitarConvite, conviteLink, outbox, stop, logs: () => logs };
  }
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

module.exports = { startPortal, validAjuste, Q_ANEXO, validBucket, validBeneficio, PNG, API_KEY, YODA_ID, PO, SENHA, addDays };
