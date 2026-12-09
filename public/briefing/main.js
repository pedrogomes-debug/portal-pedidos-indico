/*
 * Briefing passo a passo dentro do portal (/briefing).
 *
 * Mesmo passo a passo e mesmos modelos (types.js) da versão que rodava no claude.ai, mas o envio
 * agora vai para a fila do PO do portal: POST /api/briefings, anexos, POST .../enviar.
 * O documento (doc.js) e as pendências são os mesmos que o servidor usa para validar.
 * Também tem a tela "Meus envios" (#/meus), onde o autor vê a situação, o motivo de uma recusa
 * e corrige e reenvia.
 */
(async function () {
  const me = await PORTAL.init({ page: "/briefing" });
  if (!me) return;

  const { esc, ic, api, apiRaw, toast, br, brTime } = PORTAL;
  const DOC = window.BRF_DOC;
  const TYPES = window.BRF_TYPES || [];
  const app = document.getElementById("app");
  const MAX_FILES = 20, MAX_BYTES = 10 * 1024 * 1024;
  const ACCEPT = ".png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.md,.csv,.json,.docx,.xlsx,.pptx,.zip";

  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem espaço */ } },
  };
  const DRAFT = "portal.brf_draft", CLIENTS = "portal.brf_clients";
  const KEEP = ["solicitante", "email", "cliente", "projId", "projeto", "contato"];
  let st = LS.get(DRAFT, null) || { screen: "type", type: null, cur: null, A: {} };
  if (st.screen !== "doc") st.screen = "type";
  let PROJ = [];

  // ---- anexos: ficam no IndexedDB até o envio ----
  const IDB = {
    db: null,
    async open() {
      if (!this.db) this.db = await new Promise((ok, no) => { const r = indexedDB.open("portal-brf", 1); r.onupgradeneeded = () => r.result.createObjectStore("files"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      return this.db;
    },
    async put(list) { try { const db = await this.open(); db.transaction("files", "readwrite").objectStore("files").put(list.map((f) => ({ name: f.name, type: f.type, blob: f })), "draft"); } catch (e) { /* sem IndexedDB */ } },
    async get() {
      try {
        const db = await this.open();
        return await new Promise((ok) => { const r = db.transaction("files").objectStore("files").get("draft"); r.onsuccess = () => ok((r.result || []).map((x) => new File([x.blob], x.name, { type: x.type }))); r.onerror = () => ok([]); });
      } catch (e) { return []; }
    },
  };
  let FILES = [];
  const setFiles = (l) => { FILES = l; IDB.put(l); };
  const save = () => LS.set(DRAFT, st);
  const T = () => TYPES.find((t) => t.id === st.type);
  const QS = () => DOC.visible(T(), st.A);
  const allFiles = () => [...(st.existing || []), ...FILES].map((f) => ({ name: f.name }));
  const empty = (q, v) => DOC.empty(q, v, st.A, allFiles());
  const fmt = (q, v) => DOC.fmt(q, v, allFiles());
  const pend = () => DOC.pend(T(), st.A, allFiles());
  const TAG = { obr: ["Obrigatório", "obr"], opt: ["Opcional", ""], cond: ["Se aplicável", ""] };
  const AND = { a_fazer: "A fazer", em_andamento: "Em andamento", concluido: "Concluído", cancelado: "Cancelado" };

  function setHead(title, lead) {
    document.getElementById("title").textContent = title;
    const l = document.getElementById("lead");
    l.textContent = lead || "";
    l.hidden = !lead;
  }

  const route = () => (location.hash.startsWith("#/meus") ? vMeus() : render());
  window.addEventListener("hashchange", route);

  function render() {
    save();
    const s = st.screen;
    if (s === "type") setHead("Novo briefing", "Escolha o tipo de solicitação. Depois, responda uma pergunta por vez; no fim o briefing vai direto para a fila do PO.");
    else if (s === "doc") setHead("Briefing enviado", "");
    else setHead(st.edit ? "Corrigir briefing" : "Novo briefing", "");
    if (s === "type") return vType();
    if (s === "q") return vQ();
    if (s === "review") return vRev();
    if (s === "doc") return vDoc();
  }

  // ---------------------------------------------------------------- escolha do tipo
  function vType() {
    app.innerHTML = `<div class="types">${TYPES.map((t) => `<button class="type" data-t="${t.id}"><b>${esc(t.n)}</b><span>${esc(t.d)}</span></button>`).join("")}</div>
      ${st.type && st.cur && T() ? `<div class="draftbar"><span class="small mute">Você tem um rascunho em andamento.</span><button id="resume">Continuar o rascunho de ${esc(T().n)}</button><button class="danger" id="discard">Descartar rascunho</button></div>` : ""}`;
    const dc = document.getElementById("discard");
    if (dc) dc.onclick = () => { st = { screen: "type", type: null, cur: null, A: {} }; setFiles([]); render(); };
    app.querySelectorAll("[data-t]").forEach((b) => b.onclick = () => {
      if (st.type !== b.dataset.t) {
        const k = {};
        KEEP.forEach((x) => { if (st.A[x]) k[x] = st.A[x]; });
        st.A = k; st.bid = null; st.prot = null; st.upl = []; st.existing = []; st.edit = null;
        setFiles([]); st.seen = 0;
      }
      st.type = b.dataset.t;
      if (!st.A.solicitante) st.A.solicitante = me.nome;
      st.A.email = me.email;
      st.screen = "q";
      st.cur = QS()[0].id;
      render();
    });
    const r = document.getElementById("resume");
    if (r) r.onclick = () => { st.screen = "q"; render(); };
  }

  // ---------------------------------------------------------------- perguntas
  function tableHTML(q, v) {
    const rows = v && v.length ? v : [{}];
    st.A[q.id] = rows;
    return rows.map((r, i) => `<div class="piece" data-i="${i}">${q.cols.map((c) => `<div><label>${esc(c.l)}</label>${c.t === "select" ? `<select data-k="${c.k}"><option value="">Escolha</option>${c.o.map((o) => `<option ${r[c.k] === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>` : `<input data-k="${c.k}" type="${c.t === "date" ? "date" : c.t === "number" ? "number" : "text"}" ${c.t === "number" ? 'min="1"' : ""} placeholder="${esc(c.ph || "")}" value="${esc(r[c.k])}">`}</div>`).join("")}${rows.length > 1 ? `<button class="rm danger sm" data-rm="${i}">Remover linha</button>` : ""}</div>`).join("") + `<button id="add" class="sm">+ Adicionar linha</button>`;
  }

  function filesInput(v) {
    const ex = st.existing || [];
    return `<input id="ff" type="file" multiple accept="${ACCEPT}"><ul class="files">${ex.map((f, i) => `<li>${esc(f.name)} <span class="mute">(já enviado)</span> <button class="link sm" data-xr="${i}">remover</button></li>`).join("")}${FILES.map((f, i) => `<li>${esc(f.name)} <span class="mute">(${(f.size / 1048576).toFixed(1)} MB)</span> <button class="link sm" data-fr="${i}">remover</button></li>`).join("")}</ul>
      <textarea id="f" style="min-height:100px" placeholder="O que é cada arquivo? Links do Figma, Drive etc. também podem ir aqui.">${esc(v)}</textarea>
      <p class="small mute">Até ${MAX_FILES} arquivos de 10 MB cada (imagens, PDF, documentos, planilhas, apresentações, zip). Eles vão junto com o briefing para o PO.</p>`;
  }

  function input(q, v) {
    if (q.k === "long") return `<textarea id="f" placeholder="Escreva aqui">${esc(v)}</textarea><p class="small mute">Ctrl + Enter para continuar</p>`;
    if (q.k === "date") return `<input id="f" type="date" value="${esc(v)}">`;
    if (q.k === "email") return `<input id="f" type="email" autocomplete="email" value="${esc(me.email)}" readonly><p class="small mute">Este é o e-mail com que você entrou. Ele não pode ser alterado.</p>`;
    if (q.k === "project") return `<div class="opts">${PROJ.map((p) => `<button class="opt ${st.A.projId === p.id ? "sel" : ""}" data-p="${esc(p.id)}" data-n="${esc(p.nome)}">${esc(p.nome)}</button>`).join("")}</div><p class="small mute" style="margin-top:10px">Não encontrou o projeto? Peça para incluírem na lista de projetos do portal.</p>`;
    if (q.k === "client") { const cs = LS.get(CLIENTS, []); return `<input id="f" list="cl" autocomplete="off" value="${esc(v)}"><datalist id="cl">${cs.map((c) => `<option value="${esc(c)}">`).join("")}</datalist>`; }
    if (q.k === "choice") { const isO = v && !q.o.includes(v); return `<div class="opts">${q.o.map((o) => `<button class="opt ${v === o ? "sel" : ""}" data-o="${esc(o)}">${esc(o)}</button>`).join("")}${q.other ? `<button class="opt ${isO ? "sel" : ""}" data-o="__o">Outro</button>` : ""}</div>${q.other ? `<input id="fo" placeholder="Descreva" style="margin-top:10px" ${isO ? "" : "hidden"} value="${isO ? esc(v) : ""}">` : ""}`; }
    if (q.k === "multi") { const sel = v || [], oth = sel.find((x) => /^Outro/.test(x)); return `<div class="checks">${q.o.map((o) => `<label><input type="checkbox" data-m="${esc(o)}" ${sel.includes(o) ? "checked" : ""}>${esc(o)}</label>`).join("")}${q.other ? `<label><input type="checkbox" data-m="__o" ${oth ? "checked" : ""}>Outro</label><input id="fo" placeholder="Descreva o outro item" value="${oth ? esc(oth.replace(/^Outro:?\s*/, "")) : ""}">` : ""}</div>`; }
    if (q.k === "table") return tableHTML(q, v);
    if (q.k === "files") return filesInput(v);
    if (q.k === "accept") return `<label class="chk"><input id="f" type="checkbox" ${v ? "checked" : ""}> Confirmo que as informações estão corretas e completas para a equipe começar.</label>`;
    return `<input id="f" type="text" value="${esc(v)}">`;
  }

  function ruler(cur) {
    const used = [...new Set(QS().map((q) => q.s))].sort();
    const S = T().secs;
    return `<ol class="ruler" aria-label="Seções do briefing">${used.map((j) => { const d = used.indexOf(j) < used.indexOf(cur); return `<li class="${j === cur ? "on" : d ? "done" : ""}"${j === cur ? ' aria-current="step"' : ""}>${d ? ic("ok", 1) : ""}${esc(S[j])}</li>`; }).join("")}</ol>`;
  }

  function banner() {
    return st.edit && st.edit.motivo ? `<div class="pend critical" role="note"><span class="ic">${ic("x")}</span><div class="bd"><b>O PO recusou a versão ${esc(st.edit.versao)}</b><span>${esc(st.edit.motivo)}</span></div></div>` : "";
  }

  function vQ() {
    const qs = QS();
    let i = qs.findIndex((q) => q.id === st.cur);
    if (i < 0) { i = 0; st.cur = qs[0].id; }
    const q = qs[i], v = st.A[q.id], [tl, tc] = TAG[q.r];
    app.innerHTML = `${banner()}${ruler(q.s)}<div class="card"><div class="meta"><span>${esc(T().n)} · pergunta ${i + 1} de ${qs.length}</span><span class="tag ${tc}">${tl}</span></div>
      <h2>${esc(q.l)}</h2>${q.h ? `<p class="mute">${esc(q.h)}</p>` : ""}${input(q, v)}<div class="err" id="err"></div>
      <div class="nav"><button id="back">${i ? "Voltar" : st.edit ? "Voltar à revisão" : "Trocar tipo"}</button><span class="sp"></span>${st.seen ? '<button class="link" id="rv">Ir para a revisão</button>' : ""}${q.r !== "obr" && q.k !== "accept" ? '<button id="skip">Pular</button>' : ""}<button class="go" id="next">${i === qs.length - 1 ? "Ir para a validação" : "Continuar"}</button></div></div>`;
    const f = document.getElementById("f");
    if (f && f.type !== "checkbox" && q.k !== "files" && q.k !== "email") f.focus();
    const grab = () => {
      if (q.k === "table" || q.k === "project") return;
      if (q.k === "multi") {
        const sel = [...app.querySelectorAll("[data-m]:checked")].map((x) => x.dataset.m).filter((x) => x !== "__o");
        const oc = app.querySelector('[data-m="__o"]');
        if (oc && oc.checked) { const tx = document.getElementById("fo").value.trim(); sel.push(tx ? "Outro: " + tx : "Outro"); }
        st.A[q.id] = sel; return;
      }
      if (q.k === "choice") { const fo = document.getElementById("fo"); if (fo && !fo.hidden) st.A[q.id] = fo.value.trim(); return; }
      if (q.k === "accept") { st.A[q.id] = f.checked; return; }
      if (q.k === "email") { st.A[q.id] = me.email; return; }
      if (f) st.A[q.id] = f.value;
    };
    const step = (d) => {
      const qs2 = QS(), j = qs2.findIndex((x) => x.id === q.id) + d;
      if (j < 0) { if (st.edit) { st.screen = "review"; return render(); } st.screen = "type"; return render(); }
      if (j >= qs2.length || (d > 0 && q.k === "accept")) { st.screen = "review"; st.seen = 1; return render(); }
      st.cur = qs2[j].id; render();
    };
    const go = (d) => {
      grab();
      if (d > 0 && q.r === "obr" && empty(q, st.A[q.id])) { document.getElementById("err").innerHTML = ic("x") + (q.k === "table" ? "Preencha pelo menos uma linha." : "Esta resposta é obrigatória."); return; }
      if (q.k === "client" && st.A.cliente) {
        const cs = LS.get(CLIENTS, []);
        const c = st.A.cliente.trim().replace(/\s+/g, " ");
        const hit = cs.find((x) => x.toLowerCase() === c.toLowerCase());
        st.A.cliente = hit || c;
        if (!hit) { cs.push(c); cs.sort((a, b) => a.localeCompare(b, "pt")); LS.set(CLIENTS, cs); }
      }
      step(d);
    };
    document.getElementById("next").onclick = () => go(1);
    document.getElementById("back").onclick = () => go(-1);
    const sk = document.getElementById("skip"); if (sk) sk.onclick = () => { grab(); step(1); };
    const rv = document.getElementById("rv"); if (rv) rv.onclick = () => { grab(); st.screen = "review"; render(); };
    if (f && q.k !== "files" && q.k !== "accept") f.onkeydown = (e) => { if (e.key === "Enter" && (q.k !== "long" || e.ctrlKey || e.metaKey)) { e.preventDefault(); go(1); } };
    app.querySelectorAll("[data-p]").forEach((b) => b.onclick = () => { st.A.projId = b.dataset.p; st.A.cliente = b.dataset.n; go(1); });
    app.querySelectorAll("[data-o]").forEach((b) => b.onclick = () => {
      const fo = document.getElementById("fo");
      if (b.dataset.o === "__o") { fo.hidden = false; fo.focus(); app.querySelectorAll(".opt").forEach((x) => x.classList.toggle("sel", x === b)); return; }
      if (fo) fo.hidden = true;
      st.A[q.id] = b.dataset.o; go(1);
    });
    if (q.k === "table") {
      app.querySelectorAll(".piece").forEach((p) => p.querySelectorAll("[data-k]").forEach((el) => el.oninput = el.onchange = () => { st.A[q.id][+p.dataset.i][el.dataset.k] = el.value; save(); }));
      document.getElementById("add").onclick = () => { st.A[q.id].push({}); render(); };
      app.querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => { st.A[q.id].splice(+b.dataset.rm, 1); render(); });
    }
    if (q.k === "files") {
      document.getElementById("ff").onchange = (e) => {
        grab();
        const add = [...e.target.files];
        const big = add.find((x) => x.size > MAX_BYTES);
        if (big) { toast(`"${big.name}" passa de 10 MB.`, 1); return; }
        if ((st.existing || []).length + FILES.length + add.length > MAX_FILES) { toast(`Máximo de ${MAX_FILES} arquivos por briefing.`, 1); return; }
        setFiles([...FILES, ...add]); render();
      };
      app.querySelectorAll("[data-fr]").forEach((b) => b.onclick = () => { grab(); setFiles(FILES.filter((_, i) => i !== +b.dataset.fr)); render(); });
      app.querySelectorAll("[data-xr]").forEach((b) => b.onclick = async () => {
        grab();
        const x = st.existing[+b.dataset.xr];
        try { await api("DELETE", `/api/briefings/${st.bid}/anexos/${x.id}`); st.existing.splice(+b.dataset.xr, 1); render(); } catch (e) { toast(e.message, 1); }
      });
    }
  }

  // ---------------------------------------------------------------- revisão e envio
  function vRev() {
    const qs = QS(), P = pend(), blk = P.filter((p) => p.block), S = T().secs;
    app.innerHTML = `${banner()}<div class="card rev"><h2>Valide o seu briefing</h2><p class="mute">${esc(T().n)} · confira cada resposta. Depois do seu ok, o briefing vai para a fila do PO${st.edit ? " (reenvio, versão " + (st.edit.versao + 1) + ")" : ""}.</p>${P.length ? `<div class="pend ${blk.length ? "critical" : "warning"}" role="${blk.length ? "alert" : "note"}"><span class="ic">${ic(blk.length ? "x" : "warn")}</span><div class="bd"><b>${blk.length ? "Crítico · Falta completar para enviar" : "Atenção · Pontos de atenção (vão junto no documento)"}</b><ul>${P.map((p) => `<li><span class="badge ${p.block ? "critical" : "warning"}">${ic(p.block ? "x" : "warn", 1)}${p.block ? "Crítico" : "Atenção"}</span><span>${esc(p.m)}</span><button class="link sm" data-e="${p.id}">corrigir</button></li>`).join("")}</ul></div></div>` : `<div class="pend ok"><span class="ic">${ic("ok")}</span><div class="bd"><b>OK · Briefing completo.</b> Nenhuma pendência encontrada.</div></div>`}
      ${S.map((s, j) => { const it = qs.filter((q) => q.s === j); return it.length ? `<h3>${esc(s)}</h3><dl>${it.map((q) => `<div class="row"><dt>${esc(q.l)}</dt><dd>${esc(fmt(q, st.A[q.id])) || '<span class="mute">—</span>'}</dd><button class="link sm" data-e="${q.id}">editar</button></div>`).join("")}</dl>` : ""; }).join("")}
      <div class="pend" style="margin-top:22px"><label class="chk"><input id="okv" type="checkbox" ${blk.length ? "disabled" : ""}> Validei as informações: estão corretas e completas para a equipe começar.</label></div>
      <div class="nav"><button id="back">Voltar às perguntas</button><span class="sp"></span><button class="go" id="send" disabled>${st.edit ? "Corrigir e reenviar" : "Validar e enviar"}</button></div>
      <div class="status" id="stt"></div></div>`;
    app.querySelectorAll("[data-e]").forEach((b) => b.onclick = () => { st.cur = b.dataset.e; st.screen = "q"; render(); });
    document.getElementById("back").onclick = () => { st.screen = "q"; render(); };
    const cb = document.getElementById("okv"), sb = document.getElementById("send");
    cb.onchange = () => { sb.disabled = !(cb.checked && !blk.length); };
    sb.onclick = async () => {
      const lock = (v) => { sb.disabled = v; cb.disabled = v; app.querySelectorAll("[data-e],#back").forEach((x) => x.disabled = v); };
      lock(true);
      const say = (t) => { document.getElementById("stt").textContent = t; };
      try {
        if (!st.bid) {
          say("Criando o briefing…");
          const c = await api("POST", "/api/briefings", { tipo: st.type, respostas: st.A });
          st.bid = c.id; st.prot = c.protocolo; save();
        } else {
          say("Atualizando o briefing…");
          await api("PUT", `/api/briefings/${st.bid}`, { respostas: st.A });
        }
        st.upl = st.upl || [];
        for (const f of FILES) {
          const key = `${f.name}|${f.size}`;
          if (st.upl.includes(key)) continue;
          say(`Enviando ${f.name}…`);
          await apiRaw(`/api/briefings/${st.bid}/anexos?name=${encodeURIComponent(f.name)}`, f);
          st.upl.push(key); save();
        }
        say("Enviando para a fila do PO…");
        await api("POST", `/api/briefings/${st.bid}/enviar`);
        st.when = new Date().toLocaleString("pt-BR");
        st.sentFiles = [...(st.existing || []).map((f) => f.name), ...FILES.map((f) => f.name)];
        st.screen = "doc"; setFiles([]); st.existing = []; render();
        toast("Briefing enviado para a fila do PO.");
      } catch (e) {
        say(`Não foi possível enviar: ${e.message} Os arquivos já enviados ficam salvos; é só tentar de novo.`);
        toast(e.message, 1);
        lock(false); sb.disabled = !cb.checked;
      }
    };
  }

  function vDoc() {
    const files = (st.sentFiles || []).map((name) => ({ name }));
    const html = DOC.renderHtml(T(), st.A, files, { protocolo: st.prot, quando: st.when, autorNome: st.A.solicitante, autorEmail: me.email, status: "Aguardando aprovação do PO", pendencias: DOC.pend(T(), st.A, files).filter((p) => !p.block) });
    app.innerHTML = `<div class="pend ok" role="status"><span class="ic">${ic("ok")}</span><div class="bd"><b>OK · Briefing enviado</b> Protocolo <span class="proto">${esc(st.prot)}</span> · situação: <b>Aguardando aprovação do PO</b>. Você acompanha em <a href="/briefing#/meus">Meus envios</a>${st.edit ? "" : ""}.</div></div>
      <div class="nav" style="margin:0 0 14px"><button id="cp">Copiar texto</button><span class="sp"></span><button class="go" id="new">Novo briefing</button></div>
      <div class="sheet" id="sheet">${html}</div>`;
    document.getElementById("new").onclick = () => { st = { screen: "type", type: null, cur: null, A: {} }; setFiles([]); render(); };
    document.getElementById("cp").onclick = async (e) => { try { await navigator.clipboard.writeText(document.getElementById("sheet").innerText); e.target.textContent = "Copiado"; } catch (x) { e.target.textContent = "Não foi possível copiar"; } };
  }

  // ---------------------------------------------------------------- meus envios
  const BADGE = { aguardando_aprovacao: "warning", aprovado: "ok", recusado: "critical", enviando: "" };

  async function vMeus() {
    setHead("Meus envios", "Veja a situação de cada briefing que você enviou. Se o PO recusar, o motivo aparece aqui e você pode corrigir e reenviar.");
    app.innerHTML = '<div class="card">Carregando…</div>';
    let items;
    try { items = (await api("GET", "/api/briefings/meus")).items; } catch (e) { app.innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
    if (!items.length) { app.innerHTML = `<div class="card"><p>Você ainda não enviou nenhum briefing.</p><a class="btn go" href="/briefing">Novo briefing</a></div>`; return; }
    app.innerHTML = `<div class="list">${items.map(card).join("")}</div>`;
    app.querySelectorAll("[data-view]").forEach((b) => b.onclick = async () => {
      const box = document.getElementById("doc-" + b.dataset.view);
      if (!box.hidden) { box.hidden = true; b.textContent = "Ver documento"; return; }
      try { box.innerHTML = (await api("GET", `/api/briefings/${b.dataset.view}`)).documentoHtml; box.hidden = false; b.textContent = "Ocultar documento"; } catch (e) { toast(e.message, 1); }
    });
    app.querySelectorAll("[data-fix]").forEach((b) => b.onclick = () => startEdit(b.dataset.fix));
  }

  function card(b) {
    const d = b.direcionamento;
    return `<div class="card item"><div class="meta"><span class="mono">${esc(b.protocolo)} · ${esc(b.tipoNome)}</span><span class="badge ${BADGE[b.estado] || ""}">${esc(b.estadoLabel)}${b.versao > 1 ? ` · v${b.versao}` : ""}</span></div>
      <h2>${esc(b.titulo || "(sem título)")}</h2><p class="small mute">${esc(b.cliente)} · enviado em ${esc(brTime(b.enviadoEm || b.criadoEm))}</p>
      ${b.estado === "recusado" ? `<div class="pend critical" role="note"><span class="ic">${ic("x")}</span><div class="bd"><b>Recusado pelo PO</b><span>${esc(b.motivoRecusa || "")}</span></div></div>` : ""}
      ${b.estado === "aprovado" && d ? `<div class="pend ok"><span class="ic">${ic("ok")}</span><div class="bd"><b>Aprovado</b>Responsável: ${esc(d.responsavel.nome)} · início ${esc(br(d.inicio))} · prazo ${esc(br(d.prazo))} · andamento: <b>${esc(AND[b.andamento] || b.andamento)}</b>${b.atrasado ? ` <span class="badge critical">${ic("clock", 1)}Atrasado</span>` : ""}</div></div>` : ""}
      <div class="nav">${b.estado === "recusado" ? `<button class="go" data-fix="${b.id}">Corrigir e reenviar</button>` : ""}<button class="link" data-view="${b.id}">Ver documento</button></div>
      <div class="sheet" id="doc-${b.id}" hidden></div></div>`;
  }

  async function startEdit(id) {
    try {
      const d = await api("GET", `/api/briefings/${id}`);
      st = { screen: "review", type: d.tipo, cur: null, A: { ...d.respostas }, seen: 1, bid: d.id, prot: d.protocolo, upl: [], existing: d.anexos.map((a) => ({ id: a.id, name: a.nome })), edit: { versao: d.versao, motivo: d.motivoRecusa } };
      setFiles([]);
      history.replaceState(null, "", "/briefing");
      render();
    } catch (e) { toast(e.message, 1); }
  }

  // ---------------------------------------------------------------- início
  ["nav-new"].forEach((id) => { const b = document.getElementById(id); if (b) b.onclick = () => { st.screen = "type"; render(); }; });
  IDB.get().then((l) => { if (l.length && !FILES.length) { FILES = l; if (st.screen !== "type" && !location.hash.startsWith("#/meus")) render(); } });
  try { PROJ = (await api("GET", "/api/briefing/projetos")).items; } catch (e) { PROJ = []; }
  if (!TYPES.length) app.innerHTML = '<div class="card">Não foi possível carregar os modelos de briefing. Recarregue a página.</div>';
  else route();
})();
