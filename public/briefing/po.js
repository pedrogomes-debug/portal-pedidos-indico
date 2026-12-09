/*
 * Área do PO (/po): fila de briefings, decisão (aprovar com início, prazo e responsável, ou
 * recusar com motivo), lista de funcionários e Gantt. O acesso é decidido no servidor
 * (todas as rotas /api/po/* respondem 403 para quem não é o PO); esta tela só reflete isso.
 */
(async function () {
  const me = await PORTAL.init({ page: "/po" });
  if (!me) return;
  const { esc, ic, api, toast, br, brTime } = PORTAL;
  const app = document.getElementById("app");
  const AND = { a_fazer: "A fazer", em_andamento: "Em andamento", concluido: "Concluído", cancelado: "Cancelado" };
  const BADGE = { aguardando_aprovacao: "warning", aprovado: "ok", recusado: "critical" };
  const TABS = [["aguardando_aprovacao", "Aguardando aprovação"], ["aprovado", "Aprovados"], ["recusado", "Recusados"], ["todos", "Todos"]];

  if (!me.papeis.includes("po")) {
    document.getElementById("title").textContent = "Acesso restrito";
    app.innerHTML = '<div class="card"><p>Esta área é só para o PO. Se você precisa de acesso, fale com o PO.</p><a class="btn" href="/briefing">Ir para o formulário de briefing</a></div>';
    return;
  }

  const parse = () => {
    const [path, query = ""] = (location.hash.slice(1) || "/fila").split("?");
    return { path, q: new URLSearchParams(query) };
  };
  const setHead = (t, l) => { document.getElementById("title").textContent = t; document.getElementById("lead").textContent = l || ""; };
  const fail = (e) => { app.innerHTML = `<div class="card"><div class="err">${ic("x")}${esc(e.message)}</div></div>`; };

  async function route() {
    const { path, q } = parse();
    let m;
    if ((m = path.match(/^\/b\/([0-9a-f-]{36})$/i))) return vDetail(m[1]);
    if (path === "/gantt") return vGantt(q);
    if (path === "/funcionarios") return vFunc();
    return vFila(q.get("estado") || "aguardando_aprovacao");
  }
  window.addEventListener("hashchange", route);

  const statusBadges = (b) => {
    if (b.estado !== "aprovado") return `<span class="badge ${BADGE[b.estado] || ""}">${esc(b.estadoLabel)}${b.versao > 1 ? ` · v${b.versao}` : ""}</span>`;
    const cls = { a_fazer: "gray", em_andamento: "navy", concluido: "ok" }[b.andamento] || "";
    return `<span class="badge ${cls}">${esc(AND[b.andamento] || b.andamento)}</span>${b.atrasado ? ` <span class="badge red">${ic("clock", 1)}Atrasado</span>` : ""}`;
  };

  // ---------------------------------------------------------------- fila
  async function vFila(estado) {
    setHead("Fila do PO", "Briefings enviados pelo portal. Abra um para ler o documento completo, aprovar ou recusar.");
    app.innerHTML = '<div class="card">Carregando…</div>';
    let r;
    try { r = await api("GET", `/api/po/briefings?estado=${encodeURIComponent(estado)}`); } catch (e) { return fail(e); }
    const tabs = `<div class="tabs" role="tablist">${TABS.map(([k, l]) => `<a href="#/fila?estado=${k}" class="${k === estado ? "on" : ""}" role="tab" aria-selected="${k === estado}">${l}${k === "aguardando_aprovacao" ? ` (${r.contagem.aguardando_aprovacao})` : ""}</a>`).join("")}</div>`;
    if (!r.items.length) { app.innerHTML = `${tabs}<div class="card"><p>${estado === "aguardando_aprovacao" ? "Nenhum briefing esperando aprovação. 🎉" : "Nada por aqui."}</p></div>`; return; }
    app.innerHTML = `${tabs}<div class="list">${r.items.map((b) => `<a class="qrow" href="#/b/${b.id}"><b>${esc(b.titulo || "(sem título)")}</b>
      <span class="small">${statusBadges(b)} <span class="mono">${esc(b.protocolo)}</span> · ${esc(b.tipoNome)} · ${esc(b.cliente)}</span>
      <span class="small mute">${esc(b.autor.nome)} · ${esc(brTime(b.enviadoEm))} · ${b.anexosTotal} anexo(s)</span></a>`).join("")}</div>`;
  }

  // ---------------------------------------------------------------- detalhe e decisão
  async function vDetail(id) {
    setHead("Briefing", "");
    app.innerHTML = '<div class="card">Carregando…</div>';
    let b, funcs;
    try { [b, funcs] = await Promise.all([api("GET", `/api/briefings/${id}`), api("GET", "/api/po/funcionarios")]); } catch (e) { return fail(e); }
    render(b, funcs.items);
  }

  function render(b, funcs) {
    setHead(b.titulo || "Briefing", "");
    const d = b.direcionamento;
    const back = sessionStorage.getItem("po.back") || "#/fila";
    app.innerHTML = `<p><a href="${esc(back)}">← Voltar</a></p>
      <div class="card detail"><div class="meta"><span class="mono">${esc(b.protocolo)} · ${esc(b.tipoNome)}</span><span>${statusBadges(b)}</span></div>
        <div class="kv"><div><span>Cliente</span><b>${esc(b.cliente || "-")}</b></div><div><span>Autor</span><b>${esc(b.autor.nome)}<br><small>${esc(b.autor.email)}</small></b></div>
        <div><span>Enviado em</span><b>${esc(brTime(b.enviadoEm))}</b></div><div><span>Versão</span><b>${b.versao}</b></div>
        <div><span>Prioridade pedida</span><b>${esc(b.prioridadeSolicitada || "-")}</b></div><div><span>Anexos</span><b>${b.anexos.length}</b></div></div>
        ${d ? directionBlock(b, d) : ""}
        ${b.estado === "aguardando_aprovacao" ? `<p><a href="#decidir" id="goto-decide">Ir para a decisão ↓</a></p>` : ""}
        ${b.pontosAtencao && b.pontosAtencao.length ? `<div class="pend warning" role="note"><span class="ic">${ic("warn")}</span><div class="bd"><b>Pontos de atenção</b><ul>${b.pontosAtencao.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div></div>` : ""}
        ${b.anexos.length ? `<h3>Anexos</h3><div class="attach">${b.anexos.map((a) => `<a href="/api/briefings/${b.id}/anexos/${a.id}">${esc(a.nome)} (${Math.max(1, Math.round(a.tamanho / 1024))} KB)</a>`).join("")}</div>` : ""}
        ${b.decisoes.length ? `<h3>Decisões</h3><ul class="tl">${b.decisoes.map((x) => `<li>v${x.versao}: <b>${esc(x.resultado)}</b> por ${esc(x.por)} em ${esc(brTime(x.em))}${x.motivo ? ` — ${esc(x.motivo)}` : ""}</li>`).join("")}</ul>` : ""}
        ${(b.versoesAnteriores || []).map((v) => `<details class="more"><summary>Versão ${v.versao} (substituída)</summary><div class="sheet">${v.documentoHtml}</div></details>`).join("")}
      </div>
      <div class="sheet" style="margin-top:16px">${b.documentoHtml}</div>
      ${b.estado === "aguardando_aprovacao" ? decideForms(funcs) : ""}
      <details class="more"><summary>Histórico</summary><ul class="tl">${(b.eventos || []).map((e) => `<li>${esc(brTime(e.em))} · ${esc(e.por)} · ${esc(e.tipo)}${e.de || e.para ? ` (${esc(e.de || "")} → ${esc(e.para || "")})` : ""}</li>`).join("")}</ul></details>`;
    wireDetail(b, funcs);
  }

  function directionBlock(b, d) {
    const r = d.responsavel, pc = b.paperclip;
    let extra = "";
    if (r.tipo === "funcionario") {
      const n = b.notificacao;
      extra = `<p class="small">${n && n.enviadoEm ? `E-mail enviado em ${esc(brTime(n.enviadoEm))}.` : `<span class="badge critical">${ic("x", 1)}E-mail não enviado</span> ${esc((n && n.erro) || "")}`} <button class="sm" id="resend">Reenviar e-mail</button></p>`;
    } else if (pc) {
      extra = `<p class="small">${pc.identifier ? `Tarefa no Paperclip: <b>${esc(pc.url ? "" : pc.identifier)}</b>${pc.url ? `<a href="${esc(pc.url)}" target="_blank" rel="noopener">${esc(pc.identifier)}</a>` : ""} · status: ${esc(pc.status || "-")}${pc.sincronizadoEm ? ` · atualizado ${esc(brTime(pc.sincronizadoEm))}` : ""}` : `<span class="badge critical">${ic("x", 1)}Tarefa do Yoda não criada</span>`}
        ${pc.erro ? `<br><span class="err">${ic("x")}${esc(pc.erro)}</span>` : ""}${pc.erroSync ? `<br><span class="err">${ic("x")}${esc(pc.erroSync)} O andamento mostrado pode estar desatualizado.</span>` : ""} <button class="sm" id="retry" ${pc.identifier && !pc.erro ? "hidden" : ""}>Tentar de novo</button> <button class="sm" id="sync" ${pc.identifier ? "" : "hidden"}>Atualizar</button></p>`;
    }
    return `<div class="pend ${b.atrasado ? "critical" : "ok"}"><span class="ic">${ic(b.atrasado ? "clock" : "ok")}</span><div class="bd"><b>Direcionado a ${esc(r.nome)}</b>Início ${esc(br(d.inicio))} · prazo ${esc(br(d.prazo))}${r.tipo === "yoda" ? " · o andamento vem do Paperclip" : ""}${extra}</div></div>`;
  }

  function decideForms(funcs) {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    const active = funcs.filter((f) => f.ativo);
    return `<div class="decide" id="decidir"><div class="card"><h2>Aprovar e direcionar</h2>
      <label for="resp">Responsável</label><select id="resp"><option value="">Escolha</option><option value="yoda">Yoda (IA) — cria uma tarefa no Paperclip</option>${active.length ? `<optgroup label="Funcionários">${active.map((f) => `<option value="${f.id}">${esc(f.nome)} (${esc(f.email)})</option>`).join("")}</optgroup>` : ""}</select>
      ${active.length ? "" : '<p class="small mute">Nenhum funcionário cadastrado. <a href="#/funcionarios">Cadastrar funcionários</a>.</p>'}
      <div class="form-grid"><div><label for="ini">Início</label><input id="ini" type="date" value="${today}"></div><div><label for="prz">Prazo</label><input id="prz" type="date"></div></div>
      <div class="err" id="aerr"></div><div class="nav"><button class="go" id="approve">Aprovar</button></div></div>
      <div class="card"><h2>Recusar</h2><label for="mot">Motivo (quem enviou vai ver)</label><textarea id="mot" style="min-height:110px" placeholder="Explique o que precisa mudar. Mínimo de 10 caracteres."></textarea>
      <div class="err" id="rerr"></div><div class="nav"><button class="danger" id="refuse">Recusar</button></div></div></div>`;
  }

  function wireDetail(b, funcs) {
    const act = async (btn, fn, ok) => {
      btn.disabled = true;
      try { const nb = await fn(); toast(ok); render(nb, funcs); } catch (e) { toast(e.message, 1); btn.disabled = false; }
    };
    const post = (path, body) => api("POST", `/api/po/briefings/${b.id}/${path}`, body);
    const q = (id) => document.getElementById(id);
    if (q("goto-decide")) q("goto-decide").onclick = (e) => { e.preventDefault(); q("decidir").scrollIntoView({ behavior: "smooth" }); };
    if (q("resend")) q("resend").onclick = () => act(q("resend"), () => post("reenviar-email"), "E-mail reenviado.");
    if (q("retry")) q("retry").onclick = () => act(q("retry"), () => post("yoda/tentar"), "Nova tentativa feita.");
    if (q("sync")) q("sync").onclick = () => act(q("sync"), () => post("sincronizar"), "Status atualizado.");
    if (q("approve")) q("approve").onclick = () => {
      const v = q("resp").value, inicio = q("ini").value, prazo = q("prz").value;
      const err = !v ? "Escolha o responsável." : !inicio ? "Informe o início." : !prazo ? "Informe o prazo." : prazo < inicio ? "O prazo não pode ser antes do início." : "";
      q("aerr").innerHTML = err ? ic("x") + err : "";
      if (err) return;
      act(q("approve"), () => post("aprovar", { responsavel: v === "yoda" ? { tipo: "yoda" } : { tipo: "funcionario", funcionarioId: v }, inicio, prazo }), "Briefing aprovado e direcionado.");
    };
    if (q("refuse")) q("refuse").onclick = () => {
      const motivo = q("mot").value.trim();
      q("rerr").innerHTML = motivo.length < 10 ? ic("x") + "Escreva o motivo (mínimo de 10 caracteres)." : "";
      if (motivo.length < 10) return;
      act(q("refuse"), () => post("recusar", { motivo }), "Briefing recusado. O autor vê o motivo.");
    };
  }

  // ---------------------------------------------------------------- funcionários
  async function vFunc() {
    setHead("Funcionários", "Lista de quem pode receber briefings. Quem sai da equipe é desativado, não apagado.");
    app.innerHTML = '<div class="card">Carregando…</div>';
    let items;
    try { items = (await api("GET", "/api/po/funcionarios")).items; } catch (e) { return fail(e); }
    app.innerHTML = `<div class="card"><table class="grid"><thead><tr><th>Nome</th><th>E-mail</th><th>Situação</th><th></th></tr></thead><tbody>${items.map((f) => `<tr data-id="${f.id}"><td>${esc(f.nome)}</td><td>${esc(f.email)}</td><td><span class="badge ${f.ativo ? "ok" : ""}">${f.ativo ? "Ativo" : "Desativado"}</span></td><td><button class="sm" data-edit="${f.id}">Editar</button> <button class="sm ${f.ativo ? "danger" : ""}" data-toggle="${f.id}">${f.ativo ? "Desativar" : "Reativar"}</button></td></tr>`).join("") || '<tr><td colspan="4" class="mute">Nenhum funcionário ainda.</td></tr>'}</tbody></table>
      <h3>Adicionar funcionário</h3><div class="inline-form"><div><label for="fn">Nome</label><input id="fn" maxlength="120"></div><div><label for="fe">E-mail</label><input id="fe" type="email"></div><button class="go" id="fadd">Adicionar</button></div><div class="err" id="ferr"></div></div>`;
    const reload = () => vFunc();
    document.getElementById("fadd").onclick = async () => {
      try { await api("POST", "/api/po/funcionarios", { nome: document.getElementById("fn").value, email: document.getElementById("fe").value }); toast("Funcionário adicionado."); reload(); }
      catch (e) { document.getElementById("ferr").innerHTML = ic("x") + esc(e.message); }
    };
    app.querySelectorAll("[data-toggle]").forEach((b) => b.onclick = async () => {
      const f = items.find((x) => x.id === b.dataset.toggle);
      try { await api("PATCH", `/api/po/funcionarios/${f.id}`, { ativo: !f.ativo }); reload(); } catch (e) { toast(e.message, 1); }
    });
    app.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => {
      const f = items.find((x) => x.id === b.dataset.edit);
      const tr = b.closest("tr");
      tr.innerHTML = `<td><input value="${esc(f.nome)}" maxlength="120" id="en"></td><td><input type="email" value="${esc(f.email)}" id="ee"></td><td></td><td><button class="go sm" id="esave">Salvar</button> <button class="sm" id="ecancel">Cancelar</button></td>`;
      document.getElementById("ecancel").onclick = reload;
      document.getElementById("esave").onclick = async () => {
        try { await api("PATCH", `/api/po/funcionarios/${f.id}`, { nome: document.getElementById("en").value, email: document.getElementById("ee").value }); toast("Dados atualizados."); reload(); } catch (e) { toast(e.message, 1); }
      };
    });
  }

  // ---------------------------------------------------------------- gantt
  const DAY = 86400000;
  const toMs = (d) => Date.parse(`${d}T00:00:00Z`);
  const fmtShort = (ms) => { const d = new Date(ms); return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
  const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

  async function vGantt(q) {
    setHead("Gantt", "Briefings aprovados, do início ao prazo. Clique em uma barra para abrir o briefing.");
    sessionStorage.setItem("po.back", location.hash || "#/gantt");
    const resp = q.get("resp") || "", tipo = q.get("tipo") || "", escala = q.get("escala") === "mes" ? "mes" : "semana";
    app.innerHTML = '<div class="card">Carregando…</div>';
    let g;
    try { g = await api("GET", `/api/po/gantt?responsavel=${encodeURIComponent(resp)}&tipo=${encodeURIComponent(tipo)}`); } catch (e) { return fail(e); }
    const link = (over) => { const p = new URLSearchParams({ resp, tipo, escala, ...over }); for (const [k, v] of [...p]) if (!v) p.delete(k); return `#/gantt?${p}`; };
    const opt = (list, cur) => list.map((x) => `<option value="${esc(x.id)}" ${x.id === cur ? "selected" : ""}>${esc(x.nome)}</option>`).join("");
    const filters = `<div class="filters"><div><label for="fresp">Responsável</label><select id="fresp"><option value="">Todos</option>${opt(g.filtros.responsaveis, resp)}</select></div>
      <div><label for="ftipo">Tipo de briefing</label><select id="ftipo"><option value="">Todos</option>${opt(g.filtros.tipos, tipo)}</select></div>
      <div class="scale" role="group" aria-label="Escala"><a href="${link({ escala: "semana" })}" class="${escala === "semana" ? "on" : ""}">Semana</a><a href="${link({ escala: "mes" })}" class="${escala === "mes" ? "on" : ""}">Mês</a></div>
      <button id="gref">Atualizar</button></div>
      <div class="legend" aria-label="Legenda"><span><i class="sw a_fazer"></i>A fazer</span><span><i class="sw em_andamento"></i>Em andamento</span><span><i class="sw concluido"></i>Concluído</span><span><i class="sw atrasado"></i>Atrasado (prazo vencido e não concluído)</span></div>`;
    app.innerHTML = filters + (g.items.length ? chart(g, escala) + mobile(g) : '<div class="card"><p>Nenhum briefing aprovado com esses filtros.</p></div>');
    document.getElementById("fresp").onchange = (e) => { location.hash = link({ resp: e.target.value }); };
    document.getElementById("ftipo").onchange = (e) => { location.hash = link({ tipo: e.target.value }); };
    document.getElementById("gref").onclick = () => route();
  }

  const barClass = (i) => (i.atrasado ? "atrasado" : i.andamento);
  const barText = (i) => (i.atrasado ? "Atrasado" : AND[i.andamento] || i.andamento);

  function chart(g, escala) {
    const hoje = toMs(g.hoje);
    const starts = g.items.map((i) => toMs(i.direcionamento.inicio)), ends = g.items.map((i) => toMs(i.direcionamento.prazo));
    const min = Math.min(...starts) - DAY, max = Math.max(...ends) + 2 * DAY;
    const total = max - min;
    const pct = (ms) => ((ms - min) / total) * 100;
    const ticks = [];
    if (escala === "mes") {
      const d = new Date(min); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1);
      ticks.push({ ms: min, label: `${MONTHS[new Date(min).getUTCMonth()]}/${String(new Date(min).getUTCFullYear()).slice(2)}` });
      for (let t = d.getTime(); t < max; d.setUTCMonth(d.getUTCMonth() + 1), t = d.getTime()) ticks.push({ ms: t, label: `${MONTHS[d.getUTCMonth()]}/${String(d.getUTCFullYear()).slice(2)}` });
    } else {
      for (let t = min; t < max; t += 7 * DAY) ticks.push({ ms: t, label: fmtShort(t) });
    }
    const tickHtml = (lbl) => ticks.map((t) => `<div class="g-tick" style="left:${pct(t.ms).toFixed(3)}%">${lbl ? esc(t.label) : ""}</div>`).join("");
    const todayHtml = hoje >= min && hoje <= max ? `<div class="g-today" style="left:${pct(hoje).toFixed(3)}%" title="Hoje (${esc(br(g.hoje))})"></div>` : "";
    const rows = g.items.map((i) => {
      const s = toMs(i.direcionamento.inicio), e = toMs(i.direcionamento.prazo) + DAY;
      const label = `${i.titulo} — ${i.direcionamento.responsavel.nome}, ${br(i.direcionamento.inicio)} a ${br(i.direcionamento.prazo)}, ${barText(i)}`;
      return `<div class="g-row"><div class="g-label"><a href="#/b/${i.id}">${esc(i.titulo)}</a><div class="small">${esc(i.direcionamento.responsavel.nome)} · ${esc(i.tipoNome)} · <b>${esc(barText(i))}</b></div></div>
        <div class="g-track">${tickHtml(false)}${todayHtml}<a class="g-bar ${barClass(i)}" href="#/b/${i.id}" style="left:${pct(s).toFixed(3)}%;width:${(((e - s) / total) * 100).toFixed(3)}%" title="${esc(label)}" aria-label="${esc(label)}">${i.atrasado ? ic("clock", 1) : ""}${esc(barText(i))}</a></div></div>`;
    }).join("");
    return `<div class="gantt" role="region" aria-label="Gantt dos briefings"><div class="g-head"><div class="g-label">Briefing</div><div class="g-track g-ticks">${tickHtml(true)}${todayHtml}</div></div>${rows}</div>`;
  }

  function mobile(g) {
    const weeks = new Map();
    for (const i of g.items) {
      const d = new Date(toMs(i.direcionamento.inicio));
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      const key = d.toISOString().slice(0, 10);
      if (!weeks.has(key)) weeks.set(key, []);
      weeks.get(key).push(i);
    }
    return `<div class="g-mobile">${[...weeks].sort().map(([k, list]) => `<div class="g-week">Semana de ${esc(br(k))}</div>${list.map((i) => `<a class="g-item ${i.atrasado ? "atrasado" : ""}" href="#/b/${i.id}"><b>${esc(i.titulo)}</b><div class="small mute">${esc(i.direcionamento.responsavel.nome)} · ${esc(br(i.direcionamento.inicio))} → ${esc(br(i.direcionamento.prazo))}</div><div>${statusBadges(i)}</div></a>`).join("")}`).join("")}</div>`;
  }

  // Lembra de onde veio, para o "Voltar" do detalhe.
  window.addEventListener("hashchange", () => {
    const { path } = parse();
    if (path === "/fila" || path === "/gantt") sessionStorage.setItem("po.back", location.hash || "#/fila");
  });
  route();
})();
