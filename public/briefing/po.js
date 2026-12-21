/*
 * Área do PO (/po): fila de briefings, decisão (aprovar com equipe, datas, responsável e resumo;
 * pedir ajustes por campo; reprovar), funcionários, Kanban e Gantt (po-agenda.js) e a IA (po-ajustes.js).
 * O acesso é decidido no servidor (todas as rotas /api/po/* respondem 403 para quem não é o PO);
 * esta tela só reflete isso.
 */
(async function () {
  const me = await PORTAL.init({ page: "/po" });
  if (!me) return;
  const { esc, ic, api, toast, br, brTime } = PORTAL;
  const app = document.getElementById("app");
  const AND = { a_fazer: "A fazer", em_andamento: "Em andamento", aguardando_cliente: "Aguardando aprovação do cliente", aguardando_itens: "Aguardando itens", concluido: "Concluído", cancelado: "Cancelado" };
  const BADGE = { aguardando_aprovacao: "warning", ajustes_solicitados: "warning", aprovado: "ok", reprovado: "critical" };
  const TABS = [["aguardando_aprovacao", "Aguardando"], ["ajustes_solicitados", "Ajustes"], ["aprovado", "Aprovados"], ["reprovado", "Reprovados"], ["todos", "Todos"]];
  const EQUIPES = Object.entries(window.HUB_EQUIPES || {}); // lista vem de /equipes.js (lib/equipes.js)

  if (!me.papeis.includes("po")) {
    document.getElementById("title").textContent = "Acesso restrito";
    app.innerHTML = '<div class="card"><p>Esta área é só para quem tem a ferramenta Portal do PO. Se você precisa de acesso, peça ao administrador do Indico Hub.</p><a class="btn" href="/">Voltar ao Hub</a></div>';
    return;
  }

  const parse = () => {
    const [path, query = ""] = (location.hash.slice(1) || "/fila").split("?");
    return { path, q: new URLSearchParams(query) };
  };
  const setHead = (t, l) => { document.getElementById("title").textContent = t; document.getElementById("lead").textContent = l || ""; };
  const fail = (e) => { app.innerHTML = `<div class="card"><div class="err">${ic("x")}${esc(e.message)}</div></div>`; };
  const agenda = PO_AGENDA({ api, esc, ic, toast, br, setHead, app, fail, route });
  const decisao = PO_AJUSTES({ api, esc, ic, toast, me });

  async function route() {
    const { path, q } = parse();
    let m;
    if ((m = path.match(/^\/b\/([0-9a-f-]{36})$/i))) return vDetail(m[1]);
    if (path === "/gantt") return agenda.gantt(q);
    if (path === "/kanban") return agenda.kanban(q);
    if (path === "/funcionarios") return vFunc();
    return vFila(q.get("estado") || "aguardando_aprovacao");
  }
  window.addEventListener("hashchange", route);

  const statusBadges = (b) => {
    if (b.estado !== "aprovado") return `<span class="badge ${BADGE[b.estado] || ""}">${esc(b.estadoLabel)}${b.versao > 1 ? ` · v${b.versao}` : ""}</span>${b.reenviado ? ` <span class="badge navy">Reenviado com ajustes · v${b.versao}</span>` : ""}`;
    const cls = { a_fazer: "gray", em_andamento: "navy", concluido: "ok" }[b.andamento] || "";
    return `<span class="badge ${cls}">${esc(AND[b.andamento] || b.andamento)}</span>${b.atrasado ? ` <span class="badge red">${ic("clock", 1)}Atrasado</span>` : ""}`;
  };

  // ---------------------------------------------------------------- fila
  async function vFila(estado) {
    setHead("Fila do PO", "Briefings enviados pelo portal. Abra um para ler o documento completo, aprovar, pedir ajustes ou reprovar.");
    app.innerHTML = '<div class="card">Carregando…</div>';
    let r;
    try { r = await api("GET", `/api/po/briefings?estado=${encodeURIComponent(estado)}`); } catch (e) { return fail(e); }
    const tabs = `<div class="tabs" role="tablist">${TABS.map(([k, l]) => `<a href="#/fila?estado=${k}" class="${k === estado ? "on" : ""}" role="tab" aria-selected="${k === estado}">${l}${k !== "todos" && r.contagem[k] ? ` (${r.contagem[k]})` : ""}</a>`).join("")}</div>`;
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

  const eqOpts = (cur) => EQUIPES.map(([v, l]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${l}</option>`).join("");

  const rotuloAnexo = (b, a) => ((b.campos || []).find((c) => c.id === a.pergunta) || {}).l || "";

  function render(b, funcs) {
    setHead(b.titulo || "Briefing", "");
    const d = b.direcionamento;
    const back = sessionStorage.getItem("po.back") || "#/fila";
    const aguardando = b.estado === "aguardando_aprovacao";
    app.innerHTML = `<p><a href="${esc(back)}">← Voltar</a></p>
      <div class="card detail"><div class="meta"><span class="mono">${esc(b.protocolo)} · ${esc(b.tipoNome)}</span><span>${statusBadges(b)}</span></div>
        <div class="kv"><div><span>Cliente</span><b>${esc(b.cliente || "-")}</b></div><div><span>Autor</span><b>${esc(b.autor.nome)}<br><small>${esc(b.autor.email)}</small></b></div>
        <div><span>Enviado em</span><b>${esc(brTime(b.enviadoEm))}</b></div><div><span>Versão</span><b>${b.versao}</b></div>
        <div><span>Prioridade pedida</span><b>${esc(b.prioridadeSolicitada || "-")}</b></div><div><span>Anexos</span><b>${b.anexos.length}</b></div></div>
        ${d ? directionBlock(b, d) : ""}
        ${driveBlock(b)}
        ${aguardando ? `<p><a href="#decidir" id="goto-decide">Ir para a decisão ↓</a></p>` : ""}
        ${b.estado === "ajustes_solicitados" ? pendingAdjust(b) : ""}
        ${b.reenviado && ultimosAjustes(b) ? `<div class="pend warning" role="note"><span class="ic">${ic("warn")}</span><div class="bd"><b>Reenviado com ajustes · v${b.versao}: o que foi pedido na rodada anterior</b>${ultimosAjustes(b)}</div></div>` : ""}
        ${b.pontosAtencao && b.pontosAtencao.length ? `<div class="pend warning" role="note"><span class="ic">${ic("warn")}</span><div class="bd"><b>Pontos de atenção</b><ul>${b.pontosAtencao.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div></div>` : ""}
        ${b.anexos.length ? `<h3>Anexos</h3><div class="attach">${b.anexos.map((a) => `<a href="/api/briefings/${b.id}/anexos/${a.id}">${esc(a.nome)} (${Math.max(1, Math.round(a.tamanho / 1024))} KB)${rotuloAnexo(b, a) ? ` · ${esc(rotuloAnexo(b, a))}` : ""}</a>`).join("")}</div>` : ""}
        ${b.decisoes.length ? `<h3>Decisões</h3><ul class="tl">${b.decisoes.map(decisaoItem).join("")}</ul>` : ""}
        ${(b.versoesAnteriores || []).map((v) => `<details class="more"><summary>Ver versão anterior · v${v.versao} (substituída)</summary><div class="sheet">${v.documentoHtml}</div></details>`).join("")}
      </div>
      ${aguardando ? decisao.iaHtml(b) : ""}
      <div class="sheet" style="margin-top:16px">${b.documentoHtml}</div>
      ${aguardando ? `<div class="decide" id="decidir">${decisao.html(b)}${approveForm(b, funcs)}${decisao.reprovarHtml()}</div>` : ""}
      <details class="more"><summary>Histórico</summary><ul class="tl">${(b.eventos || []).map((e) => `<li>${esc(brTime(e.em))} · ${esc(e.por)} · ${esc(e.tipo)}${e.de || e.para ? ` (${esc(e.de || "")} → ${esc(e.para || "")})` : ""}</li>`).join("")}</ul></details>`;
    wireDetail(b, funcs);
  }

  const ajustesList = (aj) => (aj && aj.length ? `<ul>${aj.map((a) => `<li><span><b>${esc(a.rotulo)}:</b> ${esc(a.texto)}</span></li>`).join("")}</ul>` : "");
  const ultimosAjustes = (b) => { const d = [...b.decisoes].reverse().find((x) => x.resultado === "ajustes"); return d ? `${d.comentario ? `<span>${esc(d.comentario)}</span>` : ""}${ajustesList(d.ajustes)}` : ""; };
  const decisaoItem = (x) => `<li>v${x.versao}: <b>${esc({ aprovado: "Aprovado", ajustes: "Ajustes pedidos", reprovado: "Reprovado" }[x.resultado] || x.resultado)}</b> por ${esc(x.por)} em ${esc(brTime(x.em))}${x.comentario ? ` — ${esc(x.comentario)}` : ""}${ajustesList(x.ajustes)}${x.notificacaoAutor ? `<br><small>${x.notificacaoAutor.enviadoEm ? `E-mail enviado a ${esc(x.notificacaoAutor.para)} em ${esc(brTime(x.notificacaoAutor.enviadoEm))}.` : `E-mail não enviado: ${esc(x.notificacaoAutor.erro || "falha")}`}</small>` : ""}</li>`;

  // Cópia no Google Drive: mostra "pendente" (com botão) enquanto alguma versão não foi salva.
  function driveBlock(b) {
    const dr = b.drive;
    if (!dr) return "";
    const aviso = dr.incompleto ? `<div class="pend warning" role="note"><span class="ic">${ic("warn")}</span><div class="bd"><b>Cópia no Drive sem alguns anexos</b>${dr.versoes.filter((v) => v.estado === "incompleto").map((v) => `<span>v${esc(v.versao)}: ${esc(v.erro || "")}</span>`).join("")}</div></div>` : "";
    if (!dr.pendente) return aviso || `<p class="small mute">Cópia no Google Drive: ${dr.versoes.length > 1 ? `${dr.versoes.length} versões salvas` : "salva"}.</p>`;
    const erro = (dr.versoes.find((v) => v.estado === "pendente" && v.erro) || {}).erro;
    return `<div class="pend warning" role="note"><span class="ic">${ic("warn")}</span><div class="bd"><b>Cópia no Drive pendente</b><span>O briefing está salvo no portal; a cópia no Google Drive será tentada de novo automaticamente.${erro ? ` ${esc(erro)}` : ""}</span><span><button class="sm" id="driveretry">Tentar de novo agora</button></span></div></div>${aviso}`;
  }

  function pendingAdjust(b) {
    return `<div class="pend warning" role="note"><span class="ic">${ic("warn")}</span><div class="bd"><b>Esperando o autor corrigir</b>${ultimosAjustes(b)}<span><button class="sm" id="reajuste">Reenviar e-mail de ajustes</button></span></div></div>`;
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
    const edit = `<details class="more"><summary>Editar equipe, datas e resumo</summary><div class="form-grid"><div><label for="deq">Equipe</label><select id="deq">${eqOpts(d.equipe)}</select></div><div><label for="dini">Início</label><input id="dini" type="date" value="${esc(d.inicio)}"></div><div><label for="dprz">Entrega (prazo)</label><input id="dprz" type="date" value="${esc(d.prazo)}"></div></div>
      <label for="dres">Resumo para o Kanban</label><textarea id="dres" maxlength="280" style="min-height:70px">${esc(d.resumo || "")}</textarea><p class="small mute">Não troca o responsável. Para o Yoda, as datas novas vão como comentário na tarefa.</p><div class="nav"><button class="go sm" id="savedates">Salvar datas</button></div></details>`;
    return `<div class="pend ${b.atrasado ? "critical" : "ok"}"><span class="ic">${ic(b.atrasado ? "clock" : "ok")}</span><div class="bd"><b>Direcionado a ${esc(r.nome)}${d.equipeNome ? ` · ${esc(d.equipeNome)}` : ""}</b>Início ${esc(br(d.inicio))} · prazo ${esc(br(d.prazo))}${d.dataAprovacao ? ` · aprovado em ${esc(br(d.dataAprovacao))}` : ""}${r.tipo === "yoda" ? " · o andamento vem do Paperclip" : ""}${d.resumo ? `<span class="small">${esc(d.resumo)}</span>` : ""}${extra}${edit}</div></div>`;
  }

  function approveForm(b, funcs) {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    const active = funcs.filter((f) => f.ativo);
    return `<div class="card"><h2>Aprovar e direcionar</h2>
      <div class="form-grid"><div><label for="eq">Equipe</label><select id="eq"><option value="">Escolha</option>${eqOpts("")}</select></div>
      <div><label for="resp">Responsável</label><select id="resp"><option value="">Escolha</option><option value="yoda">Yoda (IA) — cria uma tarefa no Paperclip</option>${active.length ? `<optgroup label="Pessoas do Hub">${active.map((f) => `<option value="${f.id}" data-eq="${esc(f.equipe || "")}">${esc(f.nome)}${f.equipe ? ` · ${esc((window.HUB_EQUIPES || {})[f.equipe] || f.equipe)}` : ""} (${esc(f.email)})</option>`).join("")}</optgroup>` : ""}</select></div></div>
      ${active.length ? "" : '<p class="small mute">Nenhuma pessoa ativa no Hub além de você. <a href="/admin">Convidar pessoas</a>.</p>'}
      <div class="form-grid"><div><label for="ini">Início</label><input id="ini" type="date" value="${today}"></div><div><label for="prz">Entrega (prazo)</label><input id="prz" type="date"></div>
      <div><label for="dap">Data de aprovação</label><input id="dap" type="date" value="${today}" max="${today}"></div></div>
      <label for="res">Resumo para o Kanban (até 280 caracteres)</label><textarea id="res" maxlength="280" style="min-height:80px">${esc(b.resumoAuto || "")}</textarea>
      <div class="err" id="aerr"></div><div class="nav"><button class="go" id="approve">Aprovar</button></div></div>`;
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
    if (q("reajuste")) q("reajuste").onclick = () => act(q("reajuste"), () => post("reenviar-email-ajustes"), "E-mail de ajustes reenviado.");
    if (q("retry")) q("retry").onclick = () => act(q("retry"), () => post("yoda/tentar"), "Nova tentativa feita.");
    if (q("driveretry")) q("driveretry").onclick = () => act(q("driveretry"), () => post("drive/tentar"), "Nova tentativa feita.");
    if (q("sync")) q("sync").onclick = () => act(q("sync"), () => post("sincronizar"), "Status atualizado.");
    if (q("savedates")) q("savedates").onclick = () => act(q("savedates"), () => api("PATCH", `/api/po/briefings/${b.id}/direcionamento`, { equipe: q("deq").value, inicio: q("dini").value, prazo: q("dprz").value, resumo: q("dres").value }), "Datas salvas.");
    if (q("resp")) {
      // Sugere a equipe do funcionário escolhido (o PO pode trocar).
      q("resp").onchange = () => { const eq = q("resp").selectedOptions[0].dataset.eq; if (eq && !q("eq").value) q("eq").value = eq; };
    }
    if (q("approve")) q("approve").onclick = () => {
      const v = q("resp").value, equipe = q("eq").value, inicio = q("ini").value, prazo = q("prz").value;
      const err = !equipe ? "Escolha a equipe." : !v ? "Escolha o responsável." : !inicio ? "Informe o início." : !prazo ? "Informe a entrega." : prazo < inicio ? "A entrega não pode ser antes do início." : !q("dap").value ? "Informe a data de aprovação." : "";
      q("aerr").innerHTML = err ? ic("x") + err : "";
      if (err) return;
      act(q("approve"), () => post("aprovar", { responsavel: v === "yoda" ? { tipo: "yoda" } : { tipo: "funcionario", funcionarioId: v }, equipe, inicio, prazo, dataAprovacao: q("dap").value, resumo: q("res").value.trim() }), "Briefing aprovado e direcionado.");
    };
    decisao.wire(b, post, act);
  }

  // ---------------------------------------------------------------- pessoas
  // O cadastro de quem recebe briefings agora é o cadastro de pessoas do Indico Hub (/admin).
  async function vFunc() {
    setHead("Pessoas", "Quem pode receber briefings são as pessoas do Indico Hub.");
    let items;
    try { items = (await api("GET", "/api/po/funcionarios")).items; } catch (e) { return fail(e); }
    app.innerHTML = `<div class="card"><p>Convites, acessos e desativação ficam na <b>Administração do Indico Hub</b>${me.admin ? "" : " (peça a um administrador)"}.</p>${me.admin ? '<p><a class="btn go" href="/admin">Abrir a administração</a></p>' : ""}
      <table class="grid"><thead><tr><th>Nome</th><th>E-mail</th><th>Equipe</th><th>Situação</th></tr></thead><tbody>${items.map((f) => `<tr><td>${esc(f.nome)}</td><td>${esc(f.email)}</td><td>${esc((EQUIPES.find((e) => e[0] === f.equipe) || [, "—"])[1])}</td><td><span class="badge ${f.ativo ? "ok" : ""}">${f.ativo ? "Ativo" : "Desativado"}</span></td></tr>`).join("") || '<tr><td colspan="4" class="mute">Ninguém ainda.</td></tr>'}</tbody></table></div>`;
  }

  // Lembra de onde veio, para o "Voltar" do detalhe.
  window.addEventListener("hashchange", () => {
    const { path } = parse();
    if (path === "/fila" || path === "/gantt" || path === "/kanban") sessionStorage.setItem("po.back", location.hash || "#/fila");
  });
  route();
})();
