/*
 * Rotas do Portal do PO: login, envio de briefings, fila e decisão do PO (aprovar, pedir ajustes,
 * reprovar), direcionamento, "Meus briefings" dos funcionários, Kanban, Gantt e projetos.
 * `handle()` devolve true quando tratou a rota.
 *
 * Toda decisão de acesso é feita aqui no servidor (requireSession / requirePO / canView).
 * Mudanças de estado são feitas dentro de store.mutate (leitura e gravação síncronas) conferindo
 * o estado esperado; se não bater, responde 409.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { UPLOAD_TYPES, MAX_UPLOAD_BYTES, extOf, cleanName, disposition, matchesMagic } = require("./files");
const { getTipo, TYPES, validateRespostas, DOC } = require("./briefing-schema");
const views = require("./briefing-views");
const agenda = require("./agenda");
const projetosLib = require("./projetos");
const emails = require("./emails");
const { clientIp } = require("./client-ip");

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const MAX_FILES = 20;
const ANDAMENTOS = new Set(["a_fazer", "em_andamento", "aguardando_cliente", "aguardando_itens", "concluido"]);
const FILA_ESTADOS = new Set(["aguardando_aprovacao", "ajustes_solicitados", "aprovado", "reprovado", "todos"]);
const EDITAVEIS = ["enviando", "ajustes_solicitados"];
const EQUIPES = new Set(Object.keys(views.EQUIPES));

function create({ store, auth, mailer, yoda, config, HttpError, sendJson, projetos: projetosFixos, ia, drive }) {
  const projetosAtuais = () => projetosLib.listProjetos(projetosFixos, store.load());
  const filesOf = (b) => views.files(b);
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
  const publicSummary = (id, session) => { const db = store.load(); const b = db.briefings[id]; return views.summary(b, db, { po: session.isPO, autor: b.autor.email === session.email }); };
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
    const respostas = validateRespostas({ tipo, raw: body.respostas, projetos: projetosAtuais(), files: [], session, HttpError, final: false });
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
    if (!EDITAVEIS.includes(current.estado)) throw new HttpError(409, "Este briefing não pode mais ser corrigido.");
    const tipo = getTipo(current.tipo);
    const respostas = validateRespostas({ tipo, raw: body.respostas, projetos: projetosAtuais(), files: filesOf(current), session, HttpError, final: false });
    store.mutate((db) => {
      const b = ownedByAuthor(db, id, session);
      if (!EDITAVEIS.includes(b.estado)) throw new HttpError(409, "Este briefing não pode mais ser corrigido.");
      if (b.estado === "ajustes_solicitados") snapshotIfNeeded(b);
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
    const owned = ownedByAuthor(store.load(), id, session);
    // Anexo por pergunta: a pergunta precisa existir no tipo e aceitar arquivo (k "files" ou `att`).
    // A condição `att(resposta)` não é conferida aqui: a resposta ainda pode mudar até o envio.
    const pergunta = url.searchParams.get("pergunta") || "anexos";
    const tq = (getTipo(owned.tipo) || { qs: [] }).qs.find((q) => q.id === pergunta);
    if (!tq || !(tq.k === "files" || tq.att)) throw new HttpError(400, "Pergunta inválida para anexo.");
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
    const anexo = { id: aid, nome: name, pergunta, tipo: UPLOAD_TYPES[ext], tamanho: data.length, sha256: crypto.createHash("sha256").update(data).digest("hex"), enviadoEm: nowIso() };
    store.mutate((db) => {
      const b = ownedByAuthor(db, id, session);
      if (!EDITAVEIS.includes(b.estado)) throw new HttpError(409, "Os anexos deste briefing estão fechados.");
      if (b.anexos.length >= MAX_FILES) throw new HttpError(400, "Este briefing já tem anexos demais (máximo 20).");
      fs.mkdirSync(path.join(filesDir, id), { recursive: true });
      fs.writeFileSync(filePath(id, aid), data);
      b.anexos.push(anexo);
      b.atualizadoEm = nowIso();
    });
    sendJson(res, 201, { id: aid, nome: name, pergunta, tamanho: data.length });
  }

  function deleteAnexo(req, res, session, id, aid) {
    write(req);
    store.mutate((db) => {
      const b = ownedByAuthor(db, id, session);
      if (!EDITAVEIS.includes(b.estado)) throw new HttpError(409, "Os anexos deste briefing estão fechados.");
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
      if (!EDITAVEIS.includes(b.estado)) throw new HttpError(409, "Este briefing já foi enviado.");
      const tipo = getTipo(b.tipo);
      validateRespostas({ tipo, raw: b.respostas, projetos: projetosAtuais(), files: filesOf(b), session, HttpError });
      const de = b.estado;
      if (de === "ajustes_solicitados") {
        snapshotIfNeeded(b);
        b.versao += 1;
      }
      b.estado = "aguardando_aprovacao";
      b.enviadoEm = nowIso();
      b.atualizadoEm = b.enviadoEm;
      event(b, session.email, "enviado", de, b.estado);
      if (drive) drive.markPending(b); // grava junto com o envio: se o Drive falhar, a cópia fica pendente
    });
    sendJson(res, 200, publicSummary(id, session));
    if (drive) drive.syncBriefing(id).catch(() => {}); // depois de responder: o Drive nunca atrasa nem derruba o envio
  }

  function listMine(req, res, session) {
    const db = store.load();
    const items = Object.values(db.briefings)
      .filter((b) => b.autor.email === session.email)
      .sort((a, b) => b.criadoEm.localeCompare(a.criadoEm))
      .map((b) => views.summary(b, db, { autor: true }));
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

  // Valida equipe, responsável, datas, data de aprovação e resumo da aprovação.
  function parseDirecionamento(body, db, b) {
    const r = body.responsavel;
    if (!EQUIPES.has(body.equipe)) throw new HttpError(400, "Escolha a equipe (Criação ou Desenvolvimento).");
    if (!r || typeof r !== "object") throw new HttpError(400, "Escolha o responsável.");
    const datas = parseDatas(body);
    let responsavel;
    if (r.tipo === "yoda") responsavel = { tipo: "yoda" };
    else if (r.tipo === "funcionario") {
      const f = db.funcionarios[r.funcionarioId];
      if (!f || !f.ativo) throw new HttpError(400, "Escolha um funcionário ativo da lista.");
      responsavel = { tipo: "funcionario", funcionarioId: f.id };
    } else throw new HttpError(400, "Escolha o responsável.");
    const hoje = views.today();
    const dataAprovacao = body.dataAprovacao === undefined || body.dataAprovacao === "" || body.dataAprovacao === null ? hoje : body.dataAprovacao;
    if (!views.validDate(dataAprovacao)) throw new HttpError(400, "Informe uma data de aprovação válida.");
    if (dataAprovacao > hoje) throw new HttpError(400, "A data de aprovação não pode ser futura.");
    return { responsavel, equipe: body.equipe, ...datas, dataAprovacao, ...parseResumo(body.resumo, b) };
  }

  function parseDatas(body) {
    if (!views.validDate(body.inicio)) throw new HttpError(400, "Informe uma data de início válida.");
    if (!views.validDate(body.prazo)) throw new HttpError(400, "Informe um prazo válido.");
    if (body.prazo < body.inicio) throw new HttpError(400, "O prazo não pode ser antes do início.");
    return { inicio: body.inicio, prazo: body.prazo };
  }

  // Resumo do Kanban: até 280 caracteres; vazio = resumo automático. `resumoDoPO` diz se o texto foi
  // escrito pelo PO: o automático vem do texto do solicitante e por isso nunca vai para o cabeçalho
  // da tarefa do Yoda (fora do bloco não confiável).
  function parseResumo(v, b) {
    if (v !== undefined && v !== null && typeof v !== "string") throw new HttpError(400, "Resumo inválido.");
    const t = String(v || "").replace(/\u0000/g, "").trim();
    if (t.length > 280) throw new HttpError(400, 'O campo "Resumo" passou de 280 caracteres.');
    const auto = views.resumoAuto(b);
    const norm = (x) => String(x || "").replace(/\s+/g, " ").trim();
    // Texto vindo da análise do Gemini (aceito sem editar) também não é "do PO": nasceu do texto do solicitante.
    const daIA = norm(views.resumoDaIA(((b.ia || {}).analise || {}).texto));
    const doPO = Boolean(t) && norm(t) !== norm(auto) && !(daIA && norm(t) === daIA);
    return { resumo: t || auto, resumoDoPO: doPO };
  }

  function listFila(req, res, session, url) {
    const estado = url.searchParams.get("estado") || "aguardando_aprovacao";
    if (!FILA_ESTADOS.has(estado)) throw new HttpError(400, "Estado inválido.");
    const db = store.load();
    const list = Object.values(db.briefings).filter((b) => b.estado !== "enviando" && (estado === "todos" || b.estado === estado));
    const asc = estado === "aguardando_aprovacao";
    list.sort((a, b) => (asc ? 1 : -1) * String(a.enviadoEm).localeCompare(String(b.enviadoEm)));
    const contagem = {};
    for (const b of Object.values(db.briefings)) contagem[b.estado] = (contagem[b.estado] || 0) + 1;
    sendJson(res, 200, { items: list.map((b) => views.summary(b, db, { po: true })), contagem });
  }

  async function aprovar(req, res, session, id) {
    write(req);
    const body = await readJson(req);
    const result = store.mutate((db) => {
      const b = getBriefing(db, id);
      if (b.estado !== "aguardando_aprovacao") throw new HttpError(409, "Este briefing não está aguardando aprovação.");
      const dir = parseDirecionamento(body, db, b);
      const { responsavel } = dir;
      const t = nowIso();
      b.estado = "aprovado";
      b.decisoes.push({ versao: b.versao, resultado: "aprovado", comentario: null, ajustes: [], por: session.email, em: t });
      b.direcionamento = { ...dir, por: session.email, em: t };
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

  // Pedir ajustes: o PO aponta o que corrigir (por campo). O briefing volta ao autor, que corrige e
  // reenvia (versão + 1). O e-mail sai mesmo com MAIL_NOTIFY_AUTHOR desligado e, se falhar, a
  // decisão continua valendo (fica registrado em `notificacaoAutor`).
  async function pedirAjustes(req, res, session, id) {
    write(req);
    const body = await readJson(req);
    const comentario = body.comentario === undefined || body.comentario === null || body.comentario === "" ? null : text(body.comentario, "Comentário", 1, 2000);
    if (body.ajustes !== undefined && (!Array.isArray(body.ajustes) || body.ajustes.length > 30)) throw new HttpError(400, "Informe até 30 ajustes.");
    const itens = body.ajustes || [];
    if (!comentario && !itens.length) throw new HttpError(400, "Escreva um comentário ou aponte pelo menos um ajuste.");
    const enviarEmail = body.enviarEmail !== false;
    store.mutate((db) => {
      const b = getBriefing(db, id);
      if (b.estado !== "aguardando_aprovacao") throw new HttpError(409, "Este briefing não está aguardando aprovação.");
      const labels = new Map(DOC.visible(getTipo(b.tipo) || { qs: [] }, b.respostas).map((q) => [q.id, q.l]));
      const ajustes = itens.map((a) => {
        if (!a || typeof a !== "object" || typeof a.campo !== "string") throw new HttpError(400, "Ajuste inválido.");
        if (a.campo !== "geral" && !labels.has(a.campo)) throw new HttpError(400, "Um dos ajustes aponta para um campo que não existe neste briefing.");
        return { campo: a.campo, rotulo: a.campo === "geral" ? "Geral" : labels.get(a.campo), texto: text(a.texto, "Texto do ajuste", 1, 1000) };
      });
      const t = nowIso();
      b.estado = "ajustes_solicitados";
      b.decisoes.push({ versao: b.versao, resultado: "ajustes", comentario, ajustes, por: session.email, em: t });
      b.atualizadoEm = t;
      event(b, session.email, "ajustes_solicitados", "aguardando_aprovacao", "ajustes_solicitados");
    });
    if (enviarEmail) await notifyAjustes(id);
    sendJson(res, 200, publicDetail(id, session));
  }

  async function notifyAjustes(id) {
    const b = store.load().briefings[id];
    const dec = [...b.decisoes].reverse().find((d) => d.resultado === "ajustes");
    if (!dec) return;
    const link = `${config.publicUrl}/briefing#/corrigir/${b.id}`;
    const sent = await mailer.send({ to: b.autor.email, ...emails.ajustesMail(b, dec, link) });
    store.mutate((d) => {
      const cur = d.briefings[id].decisoes.find((x) => x.em === dec.em && x.resultado === "ajustes");
      if (cur) cur.notificacaoAutor = { para: b.autor.email, enviadoEm: sent.ok ? nowIso() : null, erro: sent.ok ? null : "Falha no envio do e-mail." };
    });
    if (!sent.ok) console.error(`E-mail de ajustes não enviado (briefing ${b.protocolo}): ${sent.error || "falha no envio"}`);
  }

  async function reenviarEmailAjustes(req, res, session, id) {
    write(req);
    const b = getBriefing(store.load(), id);
    if (b.estado !== "ajustes_solicitados") throw new HttpError(409, "Este briefing não está com ajustes pedidos.");
    await notifyAjustes(id);
    sendJson(res, 200, publicDetail(id, session));
  }

  // Reprovar é final: o briefing não volta e não pode ser editado.
  async function reprovar(req, res, session, id) {
    write(req);
    const body = await readJson(req);
    const motivo = text(body.motivo, "Motivo da reprovação", 10, 2000);
    store.mutate((db) => {
      const b = getBriefing(db, id);
      if (b.estado !== "aguardando_aprovacao") throw new HttpError(409, "Este briefing não está aguardando aprovação.");
      const t = nowIso();
      b.estado = "reprovado";
      b.decisoes.push({ versao: b.versao, resultado: "reprovado", comentario: motivo, ajustes: [], por: session.email, em: t });
      b.atualizadoEm = t;
      event(b, session.email, "reprovado", "aguardando_aprovacao", "reprovado");
    });
    if (config.mailNotifyAuthor) await notifyAuthor(id, false);
    sendJson(res, 200, publicDetail(id, session));
  }

  const requireYodaBriefing = (id) => {
    const b = getBriefing(store.load(), id);
    if (b.estado !== "aprovado" || b.direcionamento.responsavel.tipo !== "yoda") throw new HttpError(409, "Este briefing não é do Yoda.");
    return b;
  };

  async function driveRetry(req, res, session, id) {
    write(req);
    getBriefing(store.load(), id);
    if (!drive) throw new HttpError(503, "Google Drive não configurado.");
    await drive.syncBriefing(id);
    sendJson(res, 200, publicDetail(id, session));
  }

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

  const filtros = (url) => ({ equipe: url.searchParams.get("equipe") || "", projeto: url.searchParams.get("projeto") || "", de: url.searchParams.get("de") || "", ate: url.searchParams.get("ate") || "" });

  function gantt(req, res, session, url) {
    const db = store.load();
    const out = agenda.gantt(db, filtros(url), { responsavel: url.searchParams.get("responsavel") || "", tipo: url.searchParams.get("tipo") || "", agrupar: url.searchParams.get("agrupar") || "" });
    const responsaveis = [{ id: "yoda", nome: "Yoda (IA)" }, ...Object.values(db.funcionarios).map((f) => ({ id: f.id, nome: f.nome }))];
    sendJson(res, 200, { ...out, filtros: { responsaveis, tipos: TYPES.map((t) => ({ id: t.id, nome: t.n })), projetos: projetosAtuais() } });
    // Atualiza os briefings do Yoda em segundo plano; a próxima abertura já mostra o resultado.
    yoda.syncAll().catch(() => {});
  }

  function kanban(req, res, session, url) {
    const db = store.load();
    sendJson(res, 200, { ...agenda.kanban(db, filtros(url)), filtros: { projetos: projetosAtuais() } });
    yoda.syncAll().catch(() => {});
  }

  // Muda o andamento (Kanban). `concluidoEm` acompanha a entrada e a saída de "concluído".
  function applyAndamento(b, por, andamento) {
    if (b.andamento === andamento) return;
    event(b, por, "andamento", b.andamento, andamento);
    b.andamento = andamento;
    b.concluidoEm = andamento === "concluido" ? nowIso() : null;
    b.atualizadoEm = nowIso();
  }

  async function poAndamento(req, res, session, id) {
    write(req);
    const body = await readJson(req);
    if (!ANDAMENTOS.has(body.andamento)) throw new HttpError(400, "Andamento inválido.");
    store.mutate((db) => {
      const b = getBriefing(db, id);
      if (b.estado !== "aprovado") throw new HttpError(409, "Este briefing não está aprovado.");
      if (b.direcionamento.responsavel.tipo === "yoda") throw new HttpError(409, "O andamento deste briefing vem do Yoda.");
      applyAndamento(b, session.email, body.andamento);
    });
    sendJson(res, 200, publicSummary(id, session));
  }

  // Edita equipe, datas e resumo depois de aprovado. Não troca o responsável.
  async function patchDirecionamento(req, res, session, id) {
    write(req);
    const body = await readJson(req);
    let notify = null;
    store.mutate((db) => {
      const b = getBriefing(db, id);
      if (b.estado !== "aprovado") throw new HttpError(409, "Este briefing não está aprovado.");
      const d = b.direcionamento;
      const next = { equipe: body.equipe === undefined ? d.equipe : body.equipe, inicio: body.inicio === undefined ? d.inicio : body.inicio, prazo: body.prazo === undefined ? d.prazo : body.prazo };
      if (!EQUIPES.has(next.equipe)) throw new HttpError(400, "Escolha a equipe (Criação ou Desenvolvimento).");
      parseDatas(next);
      const resumo = body.resumo === undefined ? { resumo: d.resumo, resumoDoPO: d.resumoDoPO } : parseResumo(body.resumo, b);
      const mudouDatas = next.inicio !== d.inicio || next.prazo !== d.prazo;
      Object.assign(d, next, resumo);
      b.atualizadoEm = nowIso();
      event(b, session.email, "datas", `${d.equipe}`, `${next.inicio} → ${next.prazo}`);
      if (mudouDatas && d.responsavel.tipo === "yoda") notify = { inicio: next.inicio, prazo: next.prazo };
    });
    // Aviso na tarefa do Paperclip: não bloqueia a resposta e uma falha não desfaz a mudança.
    if (notify) yoda.commentOnTask(id, `O PO mudou as datas: início ${notify.inicio}, prazo ${notify.prazo}.`).catch(() => {});
    sendJson(res, 200, publicDetail(id, session));
  }

  // ---------------------------------------------------------------- IA (só quando o PO clica)

  const iaEmAndamento = new Set(); // "briefing:rota": uma análise por vez, para clique duplo não gastar duas chamadas

  async function iaRoute(req, res, session, id, tipoRota, url) {
    write(req);
    if (!ia || !ia.enabled) throw new HttpError(503, "Análise por IA não configurada.");
    const b0 = getBriefing(store.load(), id);
    if (!["aguardando_aprovacao", "ajustes_solicitados", "aprovado"].includes(b0.estado)) throw new HttpError(409, "Este briefing não pode ser analisado agora.");
    const guardado = ((b0.ia || {})[tipoRota === "analise" ? "analise" : "sugestoes"]) || null;
    const refazer = url.searchParams.get("refazer") === "1";
    if (guardado && guardado.versao === b0.versao && !refazer) return sendJson(res, 200, guardado);
    const chave = `${id}:${tipoRota}`;
    if (iaEmAndamento.has(chave)) throw new HttpError(409, "Já há uma análise deste briefing em andamento. Aguarde.");
    iaEmAndamento.add(chave);
    try {
      const doc = views.renderDocRedigido(b0);
      let out;
      if (tipoRota === "analise") {
        const r = await ia.analisar(doc);
        out = { versao: b0.versao, texto: r.texto, modelo: r.modelo, em: nowIso() };
      } else {
        const perguntas = DOC.visible(getTipo(b0.tipo), b0.respostas).map((q) => ({ id: q.id, l: q.l }));
        const r = await ia.sugerir(doc, perguntas);
        out = { versao: b0.versao, itens: r.itens, modelo: r.modelo, em: nowIso() };
      }
      store.mutate((db) => {
        const b = getBriefing(db, id);
        // O briefing mudou enquanto a IA pensava (corrigido, reenviado ou decidido): o resultado é de um texto que não existe mais.
        if (b.versao !== b0.versao || b.estado !== b0.estado || b.atualizadoEm !== b0.atualizadoEm) throw new HttpError(409, "O briefing mudou durante a análise. Analise de novo.");
        b.ia = { ...(b.ia || {}), [tipoRota === "analise" ? "analise" : "sugestoes"]: out };
      });
      sendJson(res, 200, out);
    } finally {
      iaEmAndamento.delete(chave);
    }
  }

  // ---------------------------------------------------------------- projetos

  function listProjetos(req, res) {
    sendJson(res, 200, { items: projetosAtuais() });
  }

  // "+ Novo projeto": por enquanto só o PO (o dono ainda vai decidir se qualquer pessoa pode criar).
  async function addProjeto(req, res, session) {
    write(req);
    const body = await readJson(req);
    const bad = (m) => { throw new HttpError(400, m); };
    const nome = projetosLib.cleanNome(body.nome, bad);
    const r = store.mutate((db) => projetosLib.criarProjeto(db, projetosFixos, nome, session.email, nowIso()));
    sendJson(res, r.criado ? 201 : 200, r.projeto);
  }

  // ---------------------------------------------------------------- funcionários

  const funcView = (f) => ({ id: f.id, nome: f.nome, email: f.email, ativo: f.ativo, equipe: f.equipe || "", criadoEm: f.criadoEm });
  const parseEquipe = (v) => {
    if (v === undefined) return undefined;
    if (v === null || v === "") return "";
    if (!EQUIPES.has(v)) throw new HttpError(400, "Equipe inválida.");
    return v;
  };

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
      const created = { id: crypto.randomUUID(), nome, email, ativo: true, equipe: parseEquipe(body.equipe) || "", criadoEm: nowIso() };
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
      if (body.equipe !== undefined) cur.equipe = parseEquipe(body.equipe);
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
      applyAndamento(b, session.email, body.andamento);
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
      return sendJson(res, 200, { email: s.email, nome: s.nome, papeis: s.papeis, recursos: { ia: Boolean(ia && ia.enabled), drive: Boolean(drive && drive.enabled) } }), true;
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

    if (m === "GET" && p === "/api/briefing/projetos") return listProjetos(req, res), true;
    if (m === "POST" && p === "/api/briefing/projetos") { auth.requirePO(req); return await addProjeto(req, res, session), true; }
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
      if (m === "GET" && p === "/api/po/kanban") return kanban(req, res, session, url), true;
      if (p === "/api/po/funcionarios") {
        if (m === "GET") return listFuncionarios(req, res), true;
        if (m === "POST") return await addFuncionario(req, res), true;
      }
      if ((x = p.match(new RegExp(`^/api/po/funcionarios/(${UUID})$`, "i"))) && m === "PATCH") return await patchFuncionario(req, res, x[1]), true;
      if ((x = p.match(new RegExp(`^/api/po/briefings/(${UUID})/(aprovar|pedir-ajustes|reprovar|reenviar-email-ajustes|andamento|yoda/tentar|drive/tentar|sincronizar|reenviar-email)$`, "i"))) && m === "POST") {
        const fn = { aprovar, "pedir-ajustes": pedirAjustes, reprovar, "reenviar-email-ajustes": reenviarEmailAjustes, andamento: poAndamento, "yoda/tentar": yodaRetry, "drive/tentar": driveRetry, sincronizar, "reenviar-email": reenviarEmail }[x[2]];
        return await fn(req, res, session, x[1]), true;
      }
      if ((x = p.match(new RegExp(`^/api/po/briefings/(${UUID})/direcionamento$`, "i"))) && m === "PATCH") return await patchDirecionamento(req, res, session, x[1]), true;
      if ((x = p.match(new RegExp(`^/api/po/briefings/(${UUID})/ia/(analise|sugestoes)$`, "i"))) && m === "POST") return await iaRoute(req, res, session, x[1], x[2], url), true;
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
