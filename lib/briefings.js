/*
 * Rotas do Portal do PO: login, envio de briefings, fila e decisão do PO, direcionamento,
 * "Meus briefings" dos funcionários e Gantt. `handle()` devolve true quando tratou a rota.
 *
 * Toda decisão de acesso é feita aqui no servidor (requireSession / requirePO / canView).
 * Mudanças de estado são feitas dentro de store.mutate (leitura e gravação síncronas) conferindo
 * o estado esperado; se não bater, responde 409.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { UPLOAD_TYPES, MAX_UPLOAD_BYTES, extOf, cleanName, disposition, matchesMagic } = require("./files");
const { getTipo, TYPES, validateRespostas } = require("./briefing-schema");
const views = require("./briefing-views");
const emails = require("./emails");
const { clientIp } = require("./client-ip");

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const MAX_FILES = 20;
const ANDAMENTOS = new Set(["a_fazer", "em_andamento", "concluido"]);
const FILA_ESTADOS = new Set(["aguardando_aprovacao", "aprovado", "recusado", "todos"]);

function create({ store, auth, mailer, yoda, config, HttpError, sendJson, projetos }) {
  const filesDir = path.join(store.dir, "briefing-files");
  const filePath = (bid, aid) => path.join(filesDir, bid, aid);
  const nowIso = () => new Date().toISOString();

  // ---- limite de escritas (separado do portal antigo: um briefing pode ter 20 anexos) ----
  const writes = new Map();
  function rateLimit(req) {
    const ip = clientIp(req, config.trustProxy);
    const t = Date.now();
    const recent = (writes.get(ip) || []).filter((x) => t - x < 10 * 60 * 1000);
    if (recent.length >= config.writeLimit) throw new HttpError(429, "Muitas ações seguidas. Aguarde alguns minutos.");
    recent.push(t);
    writes.set(ip, recent);
  }
  setInterval(() => { const t = Date.now(); for (const [ip, ts] of writes) if (!ts.some((x) => t - x < 600000)) writes.delete(ip); }, 600000).unref();

  async function readJson(req, max = 64 * 1024) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > max) throw new HttpError(413, "Pedido grande demais.");
      chunks.push(chunk);
    }
    try {
      const v = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("shape");
      return v;
    } catch {
      throw new HttpError(400, "JSON inválido.");
    }
  }

  const text = (value, field, min, max) => {
    const v = typeof value === "string" ? value.trim() : "";
    if (v.length < min) throw new HttpError(400, min > 1 ? `"${field}" precisa ter pelo menos ${min} caracteres.` : `Preencha o campo "${field}".`);
    if (v.length > max) throw new HttpError(400, `O campo "${field}" passou de ${max} caracteres.`);
    return v;
  };

  const write = (req, opts) => { auth.checkWrite(req, opts); rateLimit(req); };

  function getBriefing(db, id) {
    const b = db.briefings[id];
    if (!b) throw new HttpError(404, "Briefing não encontrado.");
    return b;
  }

  function viewable(db, id, session) {
    const b = db.briefings[id];
    if (!b || !views.canView(b, session)) throw new HttpError(404, "Briefing não encontrado.");
    return b;
  }

  function ownedByAuthor(db, id, session) {
    const b = db.briefings[id];
    if (!b || b.autor.email !== session.email) throw new HttpError(404, "Briefing não encontrado.");
    return b;
  }

  const event = (b, por, tipo, de, para) => b.eventos.push({ em: nowIso(), por, tipo, ...(de !== undefined ? { de } : {}), ...(para !== undefined ? { para } : {}) });
  const publicSummary = (id, session) => { const db = store.load(); return views.summary(db.briefings[id], db, { po: session.isPO }); };
  const publicDetail = (id, session) => { const db = store.load(); return views.detail(db.briefings[id], db, session, config); };

  // ---------------------------------------------------------------- autor

  function derived(A) {
    return { titulo: String(A.titulo || "").slice(0, 200), cliente: A.cliente || "", prioridadeSolicitada: A.prioridade || "" };
  }

  async function createBriefing(req, res, session) {
    write(req);
    const body = await readJson(req, 256 * 1024);
    const tipo = getTipo(body.tipo);
    if (!tipo) throw new HttpError(400, "Tipo de briefing desconhecido.");
    const respostas = validateRespostas({ tipo, raw: body.respostas, projetos, files: [], session, HttpError });
    const id = crypto.randomUUID();
    const t = nowIso();
    const b = store.mutate((db) => {
      let protocolo = views.newProtocolo();
      while (Object.values(db.briefings).some((x) => x.protocolo === protocolo)) protocolo = views.newProtocolo();
      const created = {
        id, protocolo, tipo: tipo.id, tipoNome: tipo.n, ...derived(respostas), respostas,
        autor: { email: session.email, nome: respostas.solicitante || session.nome },
        anexos: [], estado: "enviando", versao: 1, versoesAnteriores: [], decisoes: [],
        direcionamento: null, andamento: null, paperclip: null, notificacao: null,
        eventos: [], criadoEm: t, atualizadoEm: t, enviadoEm: null,
      };
      event(created, session.email, "criado");
      db.briefings[id] = created;
      return created;
    });
    sendJson(res, 201, { id: b.id, protocolo: b.protocolo, estado: b.estado });
  }

  function snapshotIfNeeded(b) {
    if (!b.versoesAnteriores.some((v) => v.versao === b.versao)) {
      b.versoesAnteriores.push({ versao: b.versao, respostas: b.respostas, enviadoEm: b.enviadoEm });
    }
  }

  async function updateBriefing(req, res, session, id) {
    write(req);
    const body = await readJson(req, 256 * 1024);
    const current = ownedByAuthor(store.load(), id, session);
    if (!["recusado", "enviando"].includes(current.estado)) throw new HttpError(409, "Este briefing não pode mais ser corrigido.");
    const tipo = getTipo(current.tipo);
    const respostas = validateRespostas({ tipo, raw: body.respostas, projetos, files: current.anexos.map((a) => ({ name: a.nome })), session, HttpError });
    store.mutate((db) => {
      const b = ownedByAuthor(db, id, session);
      if (!["recusado", "enviando"].includes(b.estado)) throw new HttpError(409, "Este briefing não pode mais ser corrigido.");
      if (b.estado === "recusado") snapshotIfNeeded(b);
      b.respostas = respostas;
      Object.assign(b, derived(respostas));
      b.autor.nome = respostas.solicitante || b.autor.nome;
      b.atualizadoEm = nowIso();
      event(b, session.email, "corrigido");
    });
    sendJson(res, 200, { ok: true });
  }

  async function uploadAnexo(req, res, session, id, url) {
    write(req, { upload: true });
    ownedByAuthor(store.load(), id, session);
    const name = cleanName(url.searchParams.get("name"), "");
    const ext = extOf(name);
    if (!name || !UPLOAD_TYPES[ext]) throw new HttpError(400, `Tipo de arquivo não permitido. Aceitos: ${Object.keys(UPLOAD_TYPES).join(", ")}.`);
    if (Number(req.headers["content-length"] || 0) > MAX_UPLOAD_BYTES) throw new HttpError(413, "Arquivo grande demais (máximo 10 MB).");
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_UPLOAD_BYTES) throw new HttpError(413, "Arquivo grande demais (máximo 10 MB).");
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    if (!data.length) throw new HttpError(400, "O arquivo está vazio.");
    if (!matchesMagic(ext, data)) throw new HttpError(400, "O conteúdo do arquivo não bate com o tipo informado.");
    const aid = crypto.randomUUID();
    const anexo = { id: aid, nome: name, tipo: UPLOAD_TYPES[ext], tamanho: data.length, sha256: crypto.createHash("sha256").update(data).digest("hex"), enviadoEm: nowIso() };
    store.mutate((db) => {
      const b = ownedByAuthor(db, id, session);
      if (!["enviando", "recusado"].includes(b.estado)) throw new HttpError(409, "Os anexos deste briefing estão fechados.");
      if (b.anexos.length >= MAX_FILES) throw new HttpError(400, "Este briefing já tem anexos demais (máximo 20).");
      fs.mkdirSync(path.join(filesDir, id), { recursive: true });
      fs.writeFileSync(filePath(id, aid), data);
      b.anexos.push(anexo);
      b.atualizadoEm = nowIso();
    });
    sendJson(res, 201, { id: aid, nome: name, tamanho: data.length });
  }

  function deleteAnexo(req, res, session, id, aid) {
    write(req);
    store.mutate((db) => {
      const b = ownedByAuthor(db, id, session);
      if (!["enviando", "recusado"].includes(b.estado)) throw new HttpError(409, "Os anexos deste briefing estão fechados.");
      const i = b.anexos.findIndex((a) => a.id === aid);
      if (i < 0) throw new HttpError(404, "Anexo não encontrado.");
      b.anexos.splice(i, 1);
    });
    // Banco primeiro, arquivo depois: se a gravação falhar o anexo continua inteiro.
    try { fs.rmSync(filePath(id, aid), { force: true }); } catch { console.error("Arquivo de anexo removido do banco, mas não apagado do disco."); }
    sendJson(res, 200, { ok: true });
  }

  function downloadAnexo(req, res, session, id, aid) {
    const db = store.load();
    const b = viewable(db, id, session);
    const a = b.anexos.find((x) => x.id === aid);
    if (!a) throw new HttpError(404, "Anexo não encontrado.");
    let data;
    try { data = fs.readFileSync(filePath(id, aid)); } catch { throw new HttpError(404, "Anexo não encontrado."); }
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": disposition("attachment", a.nome),
      "Content-Length": data.length,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    res.end(data);
  }

  function enviar(req, res, session, id) {
    write(req);
    store.mutate((db) => {
      const b = ownedByAuthor(db, id, session);
      if (!["enviando", "recusado"].includes(b.estado)) throw new HttpError(409, "Este briefing já foi enviado.");
      const tipo = getTipo(b.tipo);
      validateRespostas({ tipo, raw: b.respostas, projetos, files: b.anexos.map((a) => ({ name: a.nome })), session, HttpError });
      const de = b.estado;
      if (de === "recusado") {
        snapshotIfNeeded(b);
        b.versao += 1;
      }
      b.estado = "aguardando_aprovacao";
      b.enviadoEm = nowIso();
      b.atualizadoEm = b.enviadoEm;
      event(b, session.email, "enviado", de, b.estado);
    });
    sendJson(res, 200, publicSummary(id, session));
  }

  function listMine(req, res, session) {
    const db = store.load();
    const items = Object.values(db.briefings)
      .filter((b) => b.autor.email === session.email)
      .sort((a, b) => b.criadoEm.localeCompare(a.criadoEm))
      .map((b) => views.summary(b, db));
    sendJson(res, 200, { items });
  }

  async function getOne(req, res, session, id) {
    let db = store.load();
    const b = viewable(db, id, session);
    if (session.isPO && b.paperclip && b.paperclip.issueId && b.estado === "aprovado") {
      await Promise.race([yoda.syncOne(id).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
    }
    db = store.load();
    sendJson(res, 200, views.detail(db.briefings[id], db, session, config));
  }

  // ---------------------------------------------------------------- PO

  function parseDirecionamento(body, db) {
    const r = body.responsavel;
    if (!r || typeof r !== "object") throw new HttpError(400, "Escolha o responsável.");
    if (!views.validDate(body.inicio)) throw new HttpError(400, "Informe uma data de início válida.");
    if (!views.validDate(body.prazo)) throw new HttpError(400, "Informe um prazo válido.");
    if (body.prazo < body.inicio) throw new HttpError(400, "O prazo não pode ser antes do início.");
    if (r.tipo === "yoda") return { tipo: "yoda" };
    if (r.tipo === "funcionario") {
      const f = db.funcionarios[r.funcionarioId];
      if (!f || !f.ativo) throw new HttpError(400, "Escolha um funcionário ativo da lista.");
      return { tipo: "funcionario", funcionarioId: f.id };
    }
    throw new HttpError(400, "Escolha o responsável.");
  }

  function listFila(req, res, session, url) {
    const estado = url.searchParams.get("estado") || "aguardando_aprovacao";
    if (!FILA_ESTADOS.has(estado)) throw new HttpError(400, "Estado inválido.");
    const db = store.load();
    const list = Object.values(db.briefings).filter((b) => b.estado !== "enviando" && (estado === "todos" || b.estado === estado));
    const asc = estado === "aguardando_aprovacao";
    list.sort((a, b) => (asc ? 1 : -1) * String(a.enviadoEm).localeCompare(String(b.enviadoEm)));
    const contagem = { aguardando_aprovacao: 0 };
    for (const b of Object.values(db.briefings)) if (b.estado === "aguardando_aprovacao") contagem.aguardando_aprovacao += 1;
    sendJson(res, 200, { items: list.map((b) => views.summary(b, db, { po: true })), contagem });
  }

  async function aprovar(req, res, session, id) {
    write(req);
    const body = await readJson(req);
    const result = store.mutate((db) => {
      const b = getBriefing(db, id);
      if (b.estado !== "aguardando_aprovacao") throw new HttpError(409, "Este briefing não está aguardando aprovação.");
      const responsavel = parseDirecionamento(body, db);
      const t = nowIso();
      b.estado = "aprovado";
      b.decisoes.push({ versao: b.versao, resultado: "aprovado", motivo: null, por: session.email, em: t });
      b.direcionamento = { responsavel, inicio: body.inicio, prazo: body.prazo, por: session.email, em: t };
      b.andamento = "a_fazer";
      b.paperclip = responsavel.tipo === "yoda" ? { issueId: null, identifier: null, status: null, sincronizadoEm: null, erro: null, anexosEnviados: [] } : null;
      b.notificacao = null;
      b.atualizadoEm = t;
      event(b, session.email, "aprovado", "aguardando_aprovacao", "aprovado");
      return { tipo: responsavel.tipo };
    });
    if (result.tipo === "yoda") await yoda.ensureTask(id);
    else await notifyEmployee(id);
    if (config.mailNotifyAuthor) await notifyAuthor(id, true);
    sendJson(res, 200, publicDetail(id, session));
  }

  async function notifyEmployee(id) {
    const db = store.load();
    const b = db.briefings[id];
    const f = db.funcionarios[b.direcionamento.responsavel.funcionarioId];
    const link = `${config.publicUrl}/meus-briefings#/${b.id}`;
    const sent = await mailer.send({ to: f.email, ...emails.assignedMail(b, link) });
    store.mutate((d) => { d.briefings[id].notificacao = { enviadoEm: sent.ok ? nowIso() : null, erro: sent.ok ? null : sent.error || "Falha no envio." }; });
    return sent;
  }

  async function notifyAuthor(id, aprovado) {
    const b = store.load().briefings[id];
    const sent = await mailer.send({ to: b.autor.email, ...emails.decisionMail(b, `${config.publicUrl}/briefing#/meus`, aprovado) });
    if (!sent.ok) console.error(`E-mail ao autor não enviado (briefing ${b.protocolo}): ${sent.error || "falha no envio"}`);
  }

  async function recusar(req, res, session, id) {
    write(req);
    const body = await readJson(req);
    const motivo = text(body.motivo, "Motivo da recusa", 10, 2000);
    store.mutate((db) => {
      const b = getBriefing(db, id);
      if (b.estado !== "aguardando_aprovacao") throw new HttpError(409, "Este briefing não está aguardando aprovação.");
      const t = nowIso();
      b.estado = "recusado";
      b.decisoes.push({ versao: b.versao, resultado: "recusado", motivo, por: session.email, em: t });
      b.atualizadoEm = t;
      event(b, session.email, "recusado", "aguardando_aprovacao", "recusado");
    });
    if (config.mailNotifyAuthor) await notifyAuthor(id, false);
    sendJson(res, 200, publicDetail(id, session));
  }

  const requireYodaBriefing = (id) => {
    const b = getBriefing(store.load(), id);
    if (b.estado !== "aprovado" || b.direcionamento.responsavel.tipo !== "yoda") throw new HttpError(409, "Este briefing não é do Yoda.");
    return b;
  };

  async function yodaRetry(req, res, session, id) {
    write(req);
    requireYodaBriefing(id);
    await yoda.ensureTask(id);
    sendJson(res, 200, publicDetail(id, session));
  }

  async function sincronizar(req, res, session, id) {
    write(req);
    requireYodaBriefing(id);
    const after = await yoda.syncOne(id, { force: true });
    if (after && after.paperclip && after.paperclip.erroSync) throw new HttpError(502, "Não foi possível consultar o Paperclip agora. Tente de novo em instantes.");
    sendJson(res, 200, publicDetail(id, session));
  }

  async function reenviarEmail(req, res, session, id) {
    write(req);
    const b = getBriefing(store.load(), id);
    if (b.estado !== "aprovado" || b.direcionamento.responsavel.tipo !== "funcionario") throw new HttpError(409, "Este briefing não foi direcionado a um funcionário.");
    await notifyEmployee(id);
    sendJson(res, 200, publicDetail(id, session));
  }

  function gantt(req, res, session, url) {
    const db = store.load();
    const hoje = views.today();
    const fResp = url.searchParams.get("responsavel") || "";
    const fTipo = url.searchParams.get("tipo") || "";
    const all = Object.values(db.briefings).filter((b) => b.estado === "aprovado" && b.andamento !== "cancelado");
    const items = all
      .map((b) => views.summary(b, db, { po: true }))
      .filter((s) => (!fResp || s.direcionamento.responsavel.id === fResp) && (!fTipo || s.tipo === fTipo))
      .sort((a, b) => a.direcionamento.inicio.localeCompare(b.direcionamento.inicio) || a.direcionamento.prazo.localeCompare(b.direcionamento.prazo));
    const responsaveis = [{ id: "yoda", nome: "Yoda (IA)" }, ...Object.values(db.funcionarios).map((f) => ({ id: f.id, nome: f.nome }))];
    sendJson(res, 200, { hoje, items, filtros: { responsaveis, tipos: TYPES.map((t) => ({ id: t.id, nome: t.n })) } });
    // Atualiza os briefings do Yoda em segundo plano; a próxima abertura já mostra o resultado.
    yoda.syncAll().catch(() => {});
  }

  // ---------------------------------------------------------------- funcionários

  const funcView = (f) => ({ id: f.id, nome: f.nome, email: f.email, ativo: f.ativo, criadoEm: f.criadoEm });

  function listFuncionarios(req, res) {
    const items = Object.values(store.load().funcionarios).map(funcView).sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
    sendJson(res, 200, { items });
  }

  async function addFuncionario(req, res) {
    write(req);
    const body = await readJson(req);
    const nome = text(body.nome, "Nome", 1, 120);
    const email = auth.normalizeEmail(body.email);
    if (!email) throw new HttpError(400, "Informe um e-mail válido.");
    const f = store.mutate((db) => {
      if (Object.values(db.funcionarios).some((x) => x.email === email)) throw new HttpError(409, "Já existe um funcionário com este e-mail.");
      const created = { id: crypto.randomUUID(), nome, email, ativo: true, criadoEm: nowIso() };
      db.funcionarios[created.id] = created;
      return created;
    });
    sendJson(res, 201, funcView(f));
  }

  async function patchFuncionario(req, res, id) {
    write(req);
    const body = await readJson(req);
    const f = store.mutate((db) => {
      const cur = db.funcionarios[id];
      if (!cur) throw new HttpError(404, "Funcionário não encontrado.");
      if (body.nome !== undefined) cur.nome = text(body.nome, "Nome", 1, 120);
      if (body.email !== undefined) {
        const email = auth.normalizeEmail(body.email);
        if (!email) throw new HttpError(400, "Informe um e-mail válido.");
        if (Object.values(db.funcionarios).some((x) => x.id !== id && x.email === email)) throw new HttpError(409, "Já existe um funcionário com este e-mail.");
        cur.email = email;
      }
      if (body.ativo !== undefined) {
        if (typeof body.ativo !== "boolean") throw new HttpError(400, "Valor inválido para ativo.");
        cur.ativo = body.ativo;
      }
      return cur;
    });
    sendJson(res, 200, funcView(f));
  }

  // ---------------------------------------------------------------- funcionário

  function listAssigned(req, res, session) {
    const db = store.load();
    const fid = session.funcionario.id;
    const items = Object.values(db.briefings)
      .filter((b) => b.estado === "aprovado" && b.direcionamento.responsavel.tipo === "funcionario" && b.direcionamento.responsavel.funcionarioId === fid)
      .sort((a, b) => a.direcionamento.prazo.localeCompare(b.direcionamento.prazo))
      .map((b) => views.summary(b, db));
    sendJson(res, 200, { items });
  }

  async function setAndamento(req, res, session, id) {
    write(req);
    const body = await readJson(req);
    if (!ANDAMENTOS.has(body.andamento)) throw new HttpError(400, "Andamento inválido.");
    store.mutate((db) => {
      const b = db.briefings[id];
      const r = b && b.estado === "aprovado" && b.direcionamento.responsavel;
      if (!r || r.tipo !== "funcionario" || r.funcionarioId !== session.funcionario.id) throw new HttpError(404, "Briefing não encontrado.");
      if (b.andamento !== body.andamento) {
        event(b, session.email, "andamento", b.andamento, body.andamento);
        b.andamento = body.andamento;
        b.atualizadoEm = nowIso();
      }
    });
    sendJson(res, 200, publicSummary(id, session));
  }

  // ---------------------------------------------------------------- roteamento

  async function handle(req, res, url) {
    const p = url.pathname;
    const m = req.method;
    let x;

    if (m === "GET" && p === "/auth/entrar") {
      const r = auth.consumeLink(url.searchParams.get("t"));
      if (!r) { res.writeHead(302, { Location: "/briefing?login=expirado", "Cache-Control": "no-store" }); res.end(); return true; }
      res.writeHead(302, { Location: r.next, "Set-Cookie": r.cookie, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
      res.end();
      return true;
    }
    if (!p.startsWith("/api/")) return false;

    if (m === "POST" && p === "/api/auth/link") {
      auth.checkWrite(req);
      return sendJson(res, 200, await auth.requestLink(req, await readJson(req))), true;
    }
    if (m === "GET" && p === "/api/auth/eu") {
      const s = auth.requireSession(req);
      return sendJson(res, 200, { email: s.email, nome: s.nome, papeis: s.papeis }), true;
    }
    if (m === "POST" && p === "/api/auth/sair") {
      auth.checkWrite(req);
      const cookie = auth.logout(req);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Set-Cookie": cookie, "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: true }));
      return true;
    }

    const isBriefingApi = /^\/api\/(briefings?|po|meus-briefings)(\/|$)/.test(p);
    if (!isBriefingApi) return false;
    const session = auth.requireSession(req);

    if (m === "GET" && p === "/api/briefing/projetos") return sendJson(res, 200, { items: projetos }), true;
    if (m === "POST" && p === "/api/briefings") return await createBriefing(req, res, session), true;
    if (m === "GET" && p === "/api/briefings/meus") return listMine(req, res, session), true;

    if ((x = p.match(new RegExp(`^/api/briefings/(${UUID})$`, "i")))) {
      if (m === "GET") return await getOne(req, res, session, x[1]), true;
      if (m === "PUT") return await updateBriefing(req, res, session, x[1]), true;
    }
    if ((x = p.match(new RegExp(`^/api/briefings/(${UUID})/anexos$`, "i"))) && m === "POST") return await uploadAnexo(req, res, session, x[1], url), true;
    if ((x = p.match(new RegExp(`^/api/briefings/(${UUID})/anexos/(${UUID})$`, "i")))) {
      if (m === "GET") return downloadAnexo(req, res, session, x[1], x[2]), true;
      if (m === "DELETE") return deleteAnexo(req, res, session, x[1], x[2]), true;
    }
    if ((x = p.match(new RegExp(`^/api/briefings/(${UUID})/enviar$`, "i"))) && m === "POST") return enviar(req, res, session, x[1]), true;

    if (p.startsWith("/api/po/")) {
      auth.requirePO(req);
      if (m === "GET" && p === "/api/po/briefings") return listFila(req, res, session, url), true;
      if (m === "GET" && p === "/api/po/gantt") return gantt(req, res, session, url), true;
      if (p === "/api/po/funcionarios") {
        if (m === "GET") return listFuncionarios(req, res), true;
        if (m === "POST") return await addFuncionario(req, res), true;
      }
      if ((x = p.match(new RegExp(`^/api/po/funcionarios/(${UUID})$`, "i"))) && m === "PATCH") return await patchFuncionario(req, res, x[1]), true;
      if ((x = p.match(new RegExp(`^/api/po/briefings/(${UUID})/(aprovar|recusar|yoda/tentar|sincronizar|reenviar-email)$`, "i"))) && m === "POST") {
        const fn = { aprovar, recusar, "yoda/tentar": yodaRetry, sincronizar, "reenviar-email": reenviarEmail }[x[2]];
        return await fn(req, res, session, x[1]), true;
      }
    }

    if (p === "/api/meus-briefings" && m === "GET") { auth.requireFuncionario(req); return listAssigned(req, res, session), true; }
    if ((x = p.match(new RegExp(`^/api/meus-briefings/(${UUID})/andamento$`, "i"))) && m === "POST") {
      auth.requireFuncionario(req);
      return await setAndamento(req, res, session, x[1]), true;
    }
    return false;
  }

  return { handle, filePath };
}

module.exports = { create };
