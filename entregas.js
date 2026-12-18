/*
 * Entregas (artefatos) dos pedidos do Portal.
 *
 * - Lista anexos, documentos e work products de uma tarefa do Paperclip. O colaborador só vê:
 *   anexos, documentos com chave entrega... ou deliverable... e work products com URL https pública.
 * - Faz proxy do download/visualização (a chave do Paperclip nunca vai ao navegador).
 * - Recebe arquivos enviados pelo colaborador e anexa à tarefa.
 *
 * Segurança: só IDs validados (UUID ou chave de documento) entram na URL do Paperclip;
 * todo arquivo é conferido contra a lista da própria tarefa; nada é servido como HTML/SVG
 * executável (Content-Disposition seguro, nosniff, CSP sandbox, só imagens raster inline).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOC_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const MAX_FILES_PER_REQUEST = 20;
const { MAX_UPLOAD_BYTES, UPLOAD_TYPES, MAGIC, extOf, isMarkdownName, cleanName, disposition } = require("./lib/files");

// Só estes tipos podem abrir "dentro" do navegador (prévia). SVG/HTML nunca.
const INLINE_IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

// Convenção de entrega: só documentos com chave `entrega*` ou `deliverable*` são visíveis ao colaborador.
const DELIVERABLE_DOC = /^(entrega|deliverable)/i;

// Link público: https, sem credenciais, e host que não seja localhost/IP interno.
function isPublicHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".lan") || h.endsWith(".home.arpa")) return false;
  if (h.includes(":")) return !(h === "::1" || h === "::" || /^(fc|fd|fe[89ab])/.test(h) || h.startsWith("::ffff:")); // IPv6 privado/loopback
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224);
  }
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return false; // formas numéricas de IP
  return h.includes(".");
}

function safeHttpUrl(value) {
  try {
    const u = new URL(String(value));
    if (u.protocol !== "https:" || u.username || u.password) return null;
    return isPublicHost(u.hostname) ? u.toString() : null;
  } catch {
    return null;
  }
}
const asList = (v) => (Array.isArray(v) ? v : []);

function create({ paperclip, paperclipRaw, HttpError, sendJson, requireAccess, rateLimit, findRequest, loadStore, saveStore, config }) {
  function getUploads(entry) {
    return new Set(asList(entry.uploads));
  }

  async function loadAll(issueId) {
    const [attachments, documents, products] = await Promise.all([
      paperclip("GET", `/issues/${issueId}/attachments`),
      paperclip("GET", `/issues/${issueId}/documents`),
      paperclip("GET", `/issues/${issueId}/work-products`),
    ]);
    return { attachments: asList(attachments), documents: asList(documents), products: asList(products) };
  }

  // GET /api/requests/:id/entregas
  async function list(req, res, id, url) {
    requireAccess(req);
    const entry = findRequest(id, url.searchParams.get("token"), req);
    const { attachments, documents, products } = await loadAll(id);
    const mineIds = getUploads(entry);
    const items = [];

    const attachmentIds = new Set();
    for (const a of attachments) {
      if (!UUID.test(a.id || "")) continue;
      attachmentIds.add(a.id);
      const name = cleanName(a.originalFilename, "arquivo");
      const type = a.contentType || "application/octet-stream";
      items.push({
        id: a.id,
        kind: "file",
        name,
        type,
        size: a.byteSize ?? null,
        createdAt: a.createdAt,
        mine: mineIds.has(a.id),
        preview: INLINE_IMAGES.has(type) ? "image" : isMarkdownName(name, type) ? "markdown" : null,
      });
    }
    for (const d of documents) {
      if (!DOC_KEY.test(d.key || "") || !DELIVERABLE_DOC.test(d.key)) continue;
      items.push({
        id: d.key,
        kind: "document",
        name: cleanName(d.title || d.key, d.key),
        type: "text/markdown",
        size: typeof d.body === "string" ? Buffer.byteLength(d.body) : null,
        createdAt: d.updatedAt || d.createdAt,
        mine: false,
        preview: "markdown",
      });
    }
    for (const p of products) {
      if (p.metadata?.attachmentId && attachmentIds.has(p.metadata.attachmentId)) continue; // já aparece como arquivo
      if (p.type === "artifact" && !p.url) continue;
      const href = safeHttpUrl(p.url);
      if (!href) continue;
      items.push({
        id: p.id,
        kind: "link",
        name: cleanName(p.title || href, "Link"),
        type: p.type || "link",
        size: null,
        createdAt: p.createdAt,
        mine: false,
        preview: null,
        url: href,
      });
    }
    items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    sendJson(res, 200, { items });
  }

  // GET /api/requests/:id/entregas/:kind/:itemId?download=1
  async function fetchItem(req, res, id, kind, itemId, url) {
    requireAccess(req);
    findRequest(id, url.searchParams.get("token"), req);
    const wantDownload = url.searchParams.get("download") === "1";
    const common = { "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store", "Content-Security-Policy": "default-src 'none'; sandbox", "Referrer-Policy": "no-referrer" };

    if (kind === "doc") {
      if (!DOC_KEY.test(itemId) || !DELIVERABLE_DOC.test(itemId)) throw new HttpError(404, "Entrega não encontrada.");
      const doc = await paperclip("GET", `/issues/${id}/documents/${itemId}`).catch(() => null);
      if (!doc || typeof doc.body !== "string") throw new HttpError(404, "Entrega não encontrada.");
      res.writeHead(200, {
        ...common,
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": disposition(wantDownload ? "attachment" : "inline", `${cleanName(doc.title || itemId)}.md`),
      });
      return res.end(doc.body);
    }

    if (kind !== "file" || !UUID.test(itemId)) throw new HttpError(404, "Entrega não encontrada.");
    // O arquivo precisa estar na lista da própria tarefa (nunca confie só no ID recebido).
    const attachments = asList(await paperclip("GET", `/issues/${id}/attachments`));
    const att = attachments.find((a) => a.id === itemId);
    if (!att) throw new HttpError(404, "Entrega não encontrada.");

    const upstream = await paperclipRaw("GET", `/attachments/${att.id}/content`);
    const declared = att.contentType || "application/octet-stream";
    const inlineOk = !wantDownload && INLINE_IMAGES.has(declared);
    const markdown = !wantDownload && isMarkdownName(att.originalFilename, declared);
    // Lê o corpo com limite de tamanho; o Content-Length é sempre o do que realmente enviamos.
    const tooBig = () => new HttpError(413, "Arquivo grande demais para baixar pelo portal.");
    if (Number(upstream.headers.get("content-length") || 0) > MAX_DOWNLOAD_BYTES) throw tooBig();
    const chunks = [];
    let size = 0;
    if (upstream.body) {
      for await (const chunk of upstream.body) {
        size += chunk.length;
        if (size > MAX_DOWNLOAD_BYTES) throw tooBig();
        chunks.push(chunk);
      }
    }
    const buf = Buffer.concat(chunks);
    res.writeHead(200, {
      ...common,
      "Content-Type": inlineOk ? declared : markdown ? "text/plain; charset=utf-8" : "application/octet-stream",
      "Content-Disposition": disposition(inlineOk || markdown ? "inline" : "attachment", att.originalFilename),
      "Content-Length": buf.length,
    });
    res.end(buf);
  }

  // POST /api/requests/:id/anexos?name=arquivo.pdf  (corpo = bytes do arquivo)
  async function upload(req, res, id, url) {
    requireAccess(req);
    rateLimit(req);
    const entry = findRequest(id, url.searchParams.get("token"), req);
    const name = cleanName(url.searchParams.get("name"), "");
    const ext = extOf(name);
    if (!name || !UPLOAD_TYPES[ext]) {
      throw new HttpError(400, `Tipo de arquivo não permitido. Aceitos: ${Object.keys(UPLOAD_TYPES).join(", ")}.`);
    }
    const declared = Number(req.headers["content-length"] || 0);
    if (declared > MAX_UPLOAD_BYTES) throw new HttpError(413, "Arquivo grande demais (máximo 10 MB).");

    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_UPLOAD_BYTES) throw new HttpError(413, "Arquivo grande demais (máximo 10 MB).");
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    if (!data.length) throw new HttpError(400, "O arquivo está vazio.");
    const magic = MAGIC[ext];
    if (magic && !magic.every((b, i) => data[i] === b)) throw new HttpError(400, "O conteúdo do arquivo não bate com o tipo informado.");
    if (ext === "webp" && !(data.subarray(0, 4).toString() === "RIFF" && data.subarray(8, 12).toString() === "WEBP")) {
      throw new HttpError(400, "O conteúdo do arquivo não bate com o tipo informado.");
    }

    const existing = asList(await paperclip("GET", `/issues/${id}/attachments`));
    if (existing.length >= MAX_FILES_PER_REQUEST) throw new HttpError(400, "Este pedido já tem arquivos demais.");

    const form = new FormData();
    form.append("file", new Blob([data], { type: UPLOAD_TYPES[ext] }), name);
    const att = await paperclip("POST", `/companies/${config.companyId}/issues/${id}/attachments`, form);
    if (!att || !UUID.test(att.id || "")) throw new HttpError(502, "O Paperclip não respondeu como esperado. Tente novamente em instantes.");

    const store = loadStore();
    const saved = store.requests[id];
    saved.uploads = [...asList(saved.uploads), att.id];
    saveStore(store);

    await paperclip("POST", `/issues/${id}/comments`, {
      body: `**[Portal] ${entry.name} escreveu:**\n\nAnexei o arquivo **${name}** (${data.length} bytes) a este pedido.`,
    }).catch(() => {});
    sendJson(res, 201, { ok: true, id: att.id, name, size: data.length });
  }

  return { list, fetchItem, upload };
}

module.exports = { create, UUID, MAX_UPLOAD_BYTES, UPLOAD_TYPES };
