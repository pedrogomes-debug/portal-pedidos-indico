#!/usr/bin/env node
/*
 * Sobe o Indico Hub no Google Cloud Run.
 *
 *   node scripts/deploy-gcp.js --projeto meu-projeto [--regiao us-east1] [--servico indico-hub]
 *                              [--bucket nome-do-bucket] [--env .env] [--url https://hub.indico.net.br] [--simular]
 *
 * O que faz, nesta ordem:
 *  1. Liga as APIs (Cloud Run, Cloud Build, Artifact Registry, Secret Manager, Cloud Storage).
 *  2. Cria o bucket dos dados, se não existir. Ele é montado em /dados e vira o DATA_DIR
 *     (usuarios, briefings, pedidos, anexos e outbox): o Hub guarda tudo em arquivos.
 *  3. Lê o .env: chaves e senhas vão para o Secret Manager; o resto vira variável de ambiente.
 *     Um valor no formato "secret:<nome>" (ex.: PAPERCLIP_PORTAL_API_KEY=secret:portal-paperclip-api-key)
 *     liga a variável a um segredo que JÁ existe no projeto, sem o valor passar pela sua máquina.
 *  4. Dá à conta de serviço do Cloud Run acesso ao bucket e aos segredos.
 *  5. `gcloud run deploy --source .` (o Cloud Build monta a imagem; não precisa de Docker local),
 *     com 1 instância fixa: o armazenamento em arquivo não aceita duas instâncias escrevendo.
 *  6. Se PORTAL_PUBLIC_URL não estiver no .env nem em --url, usa a URL estável do Cloud Run,
 *     https://<serviço>-<número do projeto>.<região>.run.app, já no primeiro deploy: a verificação
 *     de Origin, o cookie Secure e os links dos e-mails (inclusive o convite do admin) dependem dela.
 *
 * Precisa do gcloud instalado e logado (`gcloud auth login`). Com --simular só mostra os comandos.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const RAIZ = path.join(__dirname, "..");
const SEGREDOS = new Set(["PAPERCLIP_PORTAL_API_KEY", "DISPARADOR_API_KEY", "GEMINI_API_KEY", "SMTP_PASS", "GOOGLE_SERVICE_ACCOUNT_JSON"]);
// Não vão para o Cloud Run: PORT é definido por ele, DATA_DIR aponta para o bucket, e o arquivo da
// conta de serviço não existe lá (use GOOGLE_SERVICE_ACCOUNT_JSON).
const IGNORADAS = new Set(["PORT", "DATA_DIR", "GOOGLE_SERVICE_ACCOUNT_FILE"]);

const args = parseArgs(process.argv.slice(2));
const simular = Boolean(args.simular);
const projeto = args.projeto || gcloudConfig("project");
if (!projeto) falhar("Informe o projeto: --projeto <id-do-projeto> (ou `gcloud config set project ...`).");
const regiao = args.regiao || "us-east1";
const servico = args.servico || "indico-hub";
// Se o serviço já existe na região, continua com o bucket que ele monta: assim um deploy sem --bucket
// nunca cria um bucket vazio por engano e sobe o Hub sem os dados.
function bucketAtual() {
  if (simular || args.bucket) return null;
  const saida = gcloud(["run", "services", "describe", servico, "--project", projeto, "--region", regiao, "--format=value(spec.template.spec.volumes[0].csi.volumeAttributes.bucketName)"], { capturar: true, podeFalhar: true });
  return saida ? saida.trim() || null : null;
}
const bucket = args.bucket || bucketAtual() || `${projeto}-${servico}-dados`;
const envFile = path.resolve(RAIZ, args.env || ".env");

const env = lerEnv(envFile);
if (!env.HUB_ADMIN_EMAIL) console.warn("Aviso: HUB_ADMIN_EMAIL não está no .env; o Hub não terá admin até você definir.");

console.log(`Projeto ${projeto} · região ${regiao} · serviço ${servico} · bucket gs://${bucket}${simular ? " · SIMULAÇÃO" : ""}`);

// 1. APIs
gcloud(["services", "enable", "run.googleapis.com", "cloudbuild.googleapis.com", "artifactregistry.googleapis.com", "secretmanager.googleapis.com", "storage.googleapis.com", "--project", projeto]);

// Conta de serviço padrão do Cloud Run
const numero = simular ? "123456789" : gcloud(["projects", "describe", projeto, "--format=value(projectNumber)"], { capturar: true }).trim();
const contaServico = `${numero}-compute@developer.gserviceaccount.com`;
const urlPublica = (args.url || env.PORTAL_PUBLIC_URL || `https://${servico}-${numero}.${regiao}.run.app`).replace(/\/+$/, "");
console.log(`URL pública: ${urlPublica}`);

// 2. Bucket
const existe = simular ? false : gcloud(["storage", "buckets", "describe", `gs://${bucket}`, "--project", projeto], { capturar: true, podeFalhar: true }) !== null;
if (!existe) gcloud(["storage", "buckets", "create", `gs://${bucket}`, "--project", projeto, "--location", regiao, "--uniform-bucket-level-access", "--public-access-prevention"]);
gcloud(["storage", "buckets", "add-iam-policy-binding", `gs://${bucket}`, `--member=serviceAccount:${contaServico}`, "--role=roles/storage.objectAdmin", "--project", projeto], { capturar: true });

// O Cloud Build lê o código de run-sources-<projeto>-<região>. Na primeira vez numa região a conta de
// serviço ainda não tem acesso a ele e o deploy falha com storage.objects.get; então criamos e liberamos antes.
const fontes = `gs://run-sources-${projeto}-${regiao}`;
if (!simular && gcloud(["storage", "buckets", "describe", fontes, "--project", projeto], { capturar: true, podeFalhar: true }) === null) {
  gcloud(["storage", "buckets", "create", fontes, "--project", projeto, "--location", regiao, "--uniform-bucket-level-access", "--public-access-prevention"]);
}
gcloud(["storage", "buckets", "add-iam-policy-binding", fontes, `--member=serviceAccount:${contaServico}`, "--role=roles/storage.objectViewer", "--project", projeto], { capturar: true, podeFalhar: true });

// 3. Segredos e variáveis
const variaveis = { NODE_ENV: "production", DATA_DIR: "/dados", TRUST_PROXY: "true" };
const secretsFlag = [];
for (const [chave, valor] of Object.entries(env)) {
  if (IGNORADAS.has(chave) || valor === "") continue;
  const existente = valor.match(/^secret:([A-Za-z0-9_-]+)$/);
  if (existente) {
    const nome = existente[1];
    if (!simular && gcloud(["secrets", "describe", nome, "--project", projeto], { capturar: true, podeFalhar: true }) === null) falhar(`O segredo ${nome} (em ${chave}) não existe no projeto ${projeto}.`);
    gcloud(["secrets", "add-iam-policy-binding", nome, `--member=serviceAccount:${contaServico}`, "--role=roles/secretmanager.secretAccessor", "--project", projeto], { capturar: true });
    secretsFlag.push(`${chave}=${nome}:latest`);
    console.log(`${chave} ligada ao segredo existente ${nome}.`);
  } else if (SEGREDOS.has(chave)) {
    const nome = `${servico}-${chave.toLowerCase().replace(/_/g, "-")}`;
    gravarSegredo(nome, valor);
    gcloud(["secrets", "add-iam-policy-binding", nome, `--member=serviceAccount:${contaServico}`, "--role=roles/secretmanager.secretAccessor", "--project", projeto], { capturar: true });
    secretsFlag.push(`${chave}=${nome}:latest`);
  } else {
    variaveis[chave] = valor;
  }
}
variaveis.PORTAL_PUBLIC_URL = urlPublica;

const envYaml = path.join(os.tmpdir(), `indico-hub-env-${process.pid}.yaml`);
fs.writeFileSync(envYaml, Object.entries(variaveis).map(([k, v]) => `${k}: ${JSON.stringify(String(v))}`).join("\n") + "\n");

// 5. Deploy
try {
  const deploy = [
    "run", "deploy", servico, "--source", RAIZ, "--project", projeto, "--region", regiao, "--platform", "managed",
    "--allow-unauthenticated", "--port", "8080", "--memory", "512Mi", "--cpu", "1",
    "--min-instances", "1", "--max-instances", "1", "--no-cpu-throttling", "--timeout", "300",
    "--execution-environment", "gen2",
    "--add-volume", `name=dados,type=cloud-storage,bucket=${bucket}`,
    "--add-volume-mount", "volume=dados,mount-path=/dados",
    "--env-vars-file", envYaml,
    "--quiet",
  ];
  if (secretsFlag.length) deploy.push("--set-secrets", secretsFlag.join(","));
  gcloud(deploy);
} finally {
  fs.rmSync(envYaml, { force: true });
}

// 6. Pronto
console.log(`\nIndico Hub no ar: ${urlPublica}`);
console.log(`Dados em gs://${bucket}. Logs: gcloud run services logs read ${servico} --region ${regiao} --project ${projeto}`);
console.log("Só essa URL passa na verificação de Origin: para um domínio próprio, mapeie-o no Cloud Run e escreva PORTAL_PUBLIC_URL=https://seu-dominio no .env (ou rode de novo com --url).");

// ----------------------------------------------------------------------------------------------

function gravarSegredo(nome, valor) {
  const tmp = path.join(os.tmpdir(), `indico-hub-segredo-${process.pid}-${nome}`);
  fs.writeFileSync(tmp, valor, { mode: 0o600 });
  try {
    const existe = simular ? false : gcloud(["secrets", "describe", nome, "--project", projeto], { capturar: true, podeFalhar: true }) !== null;
    if (existe) gcloud(["secrets", "versions", "add", nome, "--data-file", tmp, "--project", projeto], { capturar: true });
    else gcloud(["secrets", "create", nome, "--data-file", tmp, "--replication-policy", "automatic", "--project", projeto], { capturar: true });
    console.log(`Segredo ${nome} ${existe ? "atualizado" : "criado"}.`);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function gcloud(argv, { capturar = false, podeFalhar = false } = {}) {
  const mostrar = argv.map((a) => (/[\s,=:]/.test(a) && !a.startsWith("--") ? JSON.stringify(a) : a)).join(" ");
  if (simular) {
    console.log(`$ gcloud ${mostrar}`);
    return capturar ? "" : undefined;
  }
  if (!capturar) console.log(`$ gcloud ${mostrar}`);
  const res = spawnSync(gcloudBin(), argv, {
    cwd: RAIZ,
    env: gcloudEnv(),
    stdio: capturar ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
    shell: process.platform === "win32",
    windowsVerbatimArguments: false,
  });
  if (res.error) falhar(`Não consegui rodar o gcloud (${res.error.message}). Instale o Google Cloud SDK e rode "gcloud auth login".`);
  if (res.status !== 0) {
    if (podeFalhar) return null;
    if (capturar) process.stderr.write(res.stderr || "");
    falhar(`gcloud ${argv.slice(0, 3).join(" ")} falhou (código ${res.status}).`);
  }
  return capturar ? res.stdout : undefined;
}

function gcloudBin() {
  return process.platform === "win32" ? "gcloud.cmd" : "gcloud";
}

// No Windows o gcloud precisa de um Python; se nenhum estiver configurado, usa o que vem com o SDK.
function gcloudEnv() {
  const env = { ...process.env, CLOUDSDK_CORE_DISABLE_PROMPTS: "1" };
  if (process.platform === "win32" && !env.CLOUDSDK_PYTHON) {
    const where = spawnSync("where", ["gcloud.cmd"], { encoding: "utf8" });
    const bin = (where.stdout || "").split(/\r?\n/).find(Boolean);
    if (bin) {
      const python = path.join(path.dirname(bin), "..", "platform", "bundledpython", "python.exe");
      if (fs.existsSync(python)) env.CLOUDSDK_PYTHON = python;
    }
  }
  return env;
}

function gcloudConfig(chave) {
  const out = spawnSync(gcloudBin(), ["config", "get-value", chave], { env: gcloudEnv(), encoding: "utf8", shell: process.platform === "win32" });
  const v = (out.stdout || "").trim();
  return v && v !== "(unset)" ? v : "";
}

function lerEnv(file) {
  const env = {};
  if (!fs.existsSync(file)) {
    console.warn(`Aviso: ${file} não existe; subindo sem variáveis além das padrão.`);
    return env;
  }
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!a.startsWith("--")) continue;
    const nome = a.slice(2);
    const prox = list[i + 1];
    if (prox === undefined || prox.startsWith("--")) out[nome] = true;
    else { out[nome] = prox; i++; }
  }
  return out;
}

function falhar(msg) {
  console.error(msg);
  process.exit(1);
}
