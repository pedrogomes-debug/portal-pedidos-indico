/*
 * Cópia de cada versão enviada de um briefing no Google Drive da Indico (só no servidor).
 *
 * - Credencial: conta de serviço do Google (GOOGLE_SERVICE_ACCOUNT_JSON ou _FILE) e pasta de destino
 *   (GOOGLE_DRIVE_FOLDER_ID). Nunca o login de uma pessoa. Sem os dois, `enabled` é false.
 * - Cada envio (versão 1, 2, ...) vira uma subpasta "<protocolo> - <título> - v<N>" com `briefing.md`
 *   (o documento como estava no envio, sem CPF nem número de cartão) e os anexos.
 * - O briefing nunca se perde por causa do Drive: o envio já foi gravado no portal. O estado de cada
 *   versão fica em `b.drive.versoes[N]` (pendente | ok | incompleto) e é retomado do passo que falhou
 *   (pasta, documento e cada anexo são registrados). `retryPending` (agendado) e o botão do PO tentam de novo.
 * - Sem dependência externa: o token vem de um JWT RS256 assinado com node:crypto; o Drive é chamado por fetch.
 * - Nunca coloca chave, conteúdo do briefing ou corpo bruto de erro em log ou resposta.
 */

const fs = require("node:fs");
const crypto = require("node:crypto");
const { cleanName, UPLOAD_TYPES, extOf } = require("./files");

// Escopo completo de propósito: a pasta de destino foi compartilhada com a conta de serviço por outra pessoa e
// o escopo mais estreito (drive.file) só enxerga o que o próprio app criou, o que pode impedir a busca da pasta
// e a gravação nela. Trocar só depois de testar com a conta real da Indico.
const SCOPE = "https://www.googleapis.com/auth/drive";
const API = "https://www.googleapis.com";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const SEM_DRIVE = "Drive não configurado no servidor.";

const b64u = (x) => Buffer.from(x).toString("base64url");

function loadCredentials(config) {
  let raw = config.googleServiceAccountJson || "";
  if (!raw && config.googleServiceAccountFile) {
    try { raw = fs.readFileSync(config.googleServiceAccountFile, "utf8"); } catch { return null; }
  }
  try {
    const c = JSON.parse(raw);
    return c && c.client_email && c.private_key ? c : null;
  } catch {
    return null;
  }
}

function create({ store, config, buildDoc, filePath, now = () => new Date() }) {
  const cred = config.googleDriveFolderId ? loadCredentials(config) : null;
  const enabled = Boolean(cred);
  const base = (config.googleDriveApiBase || API).replace(/\/+$/, "");
  const tokenUrl = config.googleTokenUrl || (cred && cred.token_uri) || "https://oauth2.googleapis.com/token";
  const parent = config.googleDriveFolderId;
  const inflight = new Map(); // "briefing:versão" -> promessa em andamento
  let token = null; // { value, exp }

  if (config.googleDriveFolderId && !cred) console.error("Drive: GOOGLE_DRIVE_FOLDER_ID definido, mas a conta de serviço está ausente ou inválida.");

  async function accessToken() {
    if (token && token.exp - 60000 > now().getTime()) return token.value;
    const iat = Math.floor(now().getTime() / 1000);
    const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = b64u(JSON.stringify({ iss: cred.client_email, scope: SCOPE, aud: tokenUrl, iat, exp: iat + 3600 }));
    const sig = crypto.sign("RSA-SHA256", Buffer.from(`${head}.${claims}`), cred.private_key).toString("base64url");
    const res = await fetch(tokenUrl, {
      method: "POST", signal: AbortSignal.timeout(20000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${sig}` }),
    });
    if (!res.ok) throw new Error(`token ${res.status}`);
    const j = await res.json();
    if (!j.access_token) throw new Error("token sem access_token");
    token = { value: j.access_token, exp: now().getTime() + (Number(j.expires_in) || 3600) * 1000 };
    return token.value;
  }

  async function api(method, path, { json, body, headers } = {}) {
    const res = await fetch(`${base}${path}`, {
      method, signal: AbortSignal.timeout(60000), body: json ? JSON.stringify(json) : body,
      headers: { Authorization: `Bearer ${await accessToken()}`, ...(json ? { "Content-Type": "application/json" } : {}), ...headers },
    });
    if (res.status === 401) token = null;
    if (!res.ok) throw new Error(`drive ${method} ${res.status}`);
    return res.json();
  }

  // "incompleto": a cópia terminou, mas algum anexo não existia mais (apagado pelo autor); `faltando` diz qual.
  const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");

  // Procura antes de criar: uma tentativa anterior pode ter criado a pasta e perdido a resposta.
  async function ensureFolder(name) {
    const q = `name='${esc(name)}' and '${esc(parent)}' in parents and mimeType='${FOLDER_MIME}' and trashed=false`;
    const found = await api("GET", `/drive/v3/files?${new URLSearchParams({ q, fields: "files(id)", pageSize: "1", supportsAllDrives: "true", includeItemsFromAllDrives: "true" })}`);
    if (found.files && found.files[0]) return found.files[0].id;
    const made = await api("POST", "/drive/v3/files?supportsAllDrives=true&fields=id", { json: { name, mimeType: FOLDER_MIME, parents: [parent] } });
    if (!made.id) throw new Error("pasta sem id");
    return made.id;
  }

  // Procura antes de enviar: o envio anterior pode ter chegado ao Drive e perdido a resposta.
  async function findFile(folderId, name) {
    const q = `name='${esc(name)}' and '${esc(folderId)}' in parents and mimeType!='${FOLDER_MIME}' and trashed=false`;
    const found = await api("GET", `/drive/v3/files?${new URLSearchParams({ q, fields: "files(id)", pageSize: "1", supportsAllDrives: "true", includeItemsFromAllDrives: "true" })}`);
    return found.files && found.files[0] ? found.files[0].id : null;
  }

  async function upload(folderId, name, mime, data) {
    const existente = await findFile(folderId, name);
    if (existente) return existente;
    const boundary = `b${crypto.randomBytes(12).toString("hex")}`;
    const meta = JSON.stringify({ name, parents: [folderId] });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`),
      Buffer.from(data), Buffer.from(`\r\n--${boundary}--`),
    ]);
    const r = await api("POST", "/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id", { body, headers: { "Content-Type": `multipart/related; boundary=${boundary}` } });
    if (!r.id) throw new Error("arquivo sem id");
    return r.id;
  }

  const patchVersao = (id, versao, patch) => store.mutate((db) => {
    const b = db.briefings[id];
    if (!b || !b.drive || !b.drive.versoes[versao]) return null;
    Object.assign(b.drive.versoes[versao], patch);
    return b.drive.versoes[versao];
  });

  // Chamado no envio (dentro de store.mutate): registra a versão como pendente, com o documento daquele momento.
  function markPending(b) {
    b.drive = b.drive || { versoes: {} };
    b.drive.versoes[b.versao] = {
      estado: "pendente", doc: buildDoc(b), anexos: b.anexos.map((a) => ({ id: a.id, nome: a.nome })),
      pastaId: null, docEnviado: false, anexosEnviados: [], ignorados: [], faltando: [], tentativas: 0, erro: enabled ? null : SEM_DRIVE, ultimaTentativaEm: null, concluidoEm: null,
    };
  }

  // Copia uma versão para o Drive, retomando do passo que falhou. Nunca lança.
  function syncVersion(id, versao) {
    const key = `${id}:${versao}`;
    if (inflight.has(key)) return inflight.get(key); // quem pede de novo espera a tentativa em curso
    const p = copyVersion(id, versao).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  async function copyVersion(id, versao) {
    let v = ((store.load().briefings[id] || {}).drive || { versoes: {} }).versoes[versao];
    if (!v || v.estado !== "pendente") return;
    const b = store.load().briefings[id];
    if (!enabled) { if (v.erro !== SEM_DRIVE) patchVersao(id, versao, { erro: SEM_DRIVE }); return; } // sem Drive não regrava o banco a cada tentativa
    patchVersao(id, versao, { tentativas: v.tentativas + 1, ultimaTentativaEm: now().toISOString() });
    try {
      if (!v.pastaId) {
        const pastaId = await ensureFolder(cleanName(`${b.protocolo} - ${b.titulo} - v${versao}`, b.protocolo));
        v = patchVersao(id, versao, { pastaId });
      }
      if (!v.docEnviado) {
        await upload(v.pastaId, "briefing.md", "text/markdown; charset=UTF-8", Buffer.from(v.doc == null ? buildDoc(b) : v.doc, "utf8"));
        v = patchVersao(id, versao, { docEnviado: true });
      }
      const usados = new Set(["briefing.md"]);
      const atuais = new Set(b.anexos.map((x) => x.id));
      for (const a of v.anexos) {
        if (v.anexosEnviados.includes(a.id) || v.ignorados.includes(a.id)) continue;
        let data = null;
        // Anexo que saiu do briefing não vai ao Drive; arquivo sumido do disco também não pode ir.
        if (atuais.has(a.id)) {
          try { data = fs.readFileSync(filePath(id, a.id)); } catch (err) { if (err && err.code !== "ENOENT") throw err; }
        }
        if (!data) {
          // O autor apagou o anexo antes da cópia: não trava as outras partes, mas a versão NÃO fica "ok".
          v = patchVersao(id, versao, { ignorados: [...v.ignorados, a.id], faltando: [...(v.faltando || []), { id: a.id, nome: a.nome }] });
          continue;
        }
        let name = cleanName(a.nome);
        for (let n = 2; usados.has(name); n++) name = `${n}-${cleanName(a.nome)}`;
        usados.add(name);
        await upload(v.pastaId, name, UPLOAD_TYPES[extOf(a.nome)] || "application/octet-stream", data);
        v = patchVersao(id, versao, { anexosEnviados: [...v.anexosEnviados, a.id] });
      }
      const faltando = v.faltando || [];
      if (faltando.length) {
        patchVersao(id, versao, { estado: "incompleto", erro: `Cópia sem ${faltando.length > 1 ? "os anexos" : "o anexo"} ${faltando.map((f) => `"${f.nome}"`).join(", ")}: apagado antes de ir para o Drive.`, concluidoEm: now().toISOString() });
        console.warn(`Drive: versão ${versao} do briefing ${b.protocolo} copiada sem ${faltando.length} anexo(s) apagado(s).`);
      } else {
        patchVersao(id, versao, { estado: "ok", erro: null, concluidoEm: now().toISOString() });
      }
    } catch (err) {
      console.error(`Drive: cópia do briefing falhou (${String(err && err.message).replace(/[^\w ]/g, "").slice(0, 40)}).`);
      patchVersao(id, versao, { erro: "O Google Drive não respondeu como esperado. Nova tentativa automática em instantes." });
    }
  }

  const pendentes = (id) => Object.entries(((store.load().briefings[id] || {}).drive || { versoes: {} }).versoes).filter(([, v]) => v.estado === "pendente").map(([n]) => Number(n));

  async function syncBriefing(id) {
    for (const n of pendentes(id)) await syncVersion(id, n);
  }

  async function retryPending() {
    if (!enabled) return; // sem Drive não há o que tentar (e nada é regravado no banco a cada ciclo)
    const ids = Object.values(store.load().briefings).filter((b) => b.drive && Object.values(b.drive.versoes).some((v) => v.estado === "pendente")).map((b) => b.id);
    for (const id of ids) await syncBriefing(id);
  }

  function startRetrying() {
    if (!enabled) return null;
    const timer = setInterval(() => { retryPending().catch(() => {}); }, config.driveRetryIntervalMs);
    timer.unref();
    retryPending().catch(() => {});
    return timer;
  }

  return { enabled, markPending, syncVersion, syncBriefing, retryPending, startRetrying };
}

// Resumo para a tela: "pendente" enquanto falta copiar; "incompleto" quando copiou sem algum anexo apagado.
function status(b) {
  const vs = Object.entries((b.drive && b.drive.versoes) || {}).map(([n, v]) => ({ versao: Number(n), estado: v.estado, erro: v.erro || null, tentativas: v.tentativas, concluidoEm: v.concluidoEm || null }));
  if (!vs.length) return null;
  return { pendente: vs.some((v) => v.estado === "pendente"), incompleto: vs.some((v) => v.estado === "incompleto"), versoes: vs };
}

module.exports = { create, status };
