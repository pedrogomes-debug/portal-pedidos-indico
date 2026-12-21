/*
 * Indico Hub — lobby (/), entrada (/entrar), convite (/convite), esqueci (/esqueci) e redefinição
 * (/redefinir). No lobby a pessoa escolhe a ferramenta e acompanha as demandas atribuídas a ela.
 * Quem vê o quê é decidido no servidor (/api/auth/eu e /api/hub/painel); a tela só reflete.
 */
(async function () {
  const { esc, ic, icon, br, brTime, api, toast, renderBar, safeNext } = HUB;
  const app = document.getElementById("app");
  const path = location.pathname;
  const qs = new URLSearchParams(location.search);
  const AND = { a_fazer: "A fazer", em_andamento: "Em andamento", aguardando_cliente: "Aguardando aprovação do cliente", aguardando_itens: "Aguardando itens", concluido: "Concluído", cancelado: "Cancelado" };
  const CLS = { a_fazer: "gray", em_andamento: "navy", aguardando_cliente: "warning", aguardando_itens: "warning", concluido: "ok", cancelado: "" };
  const ESTADO = { enviando: ["Rascunho", "gray"], aguardando_aprovacao: ["Aguardando o PO", "warning"], ajustes_solicitados: ["Ajustes pedidos", "warning"], aprovado: ["Aprovado", "ok"], reprovado: ["Reprovado", "critical"] };
  const YODA = { backlog: ["Na fila", "gray"], todo: ["Recebido", "gray"], in_progress: ["Em andamento", "navy"], in_review: ["Em revisão", "navy"], blocked: ["Aguardando informação", "warning"], done: ["Concluído", "ok"], cancelled: ["Cancelado", ""] };

  const pwdField = (id, label, auto) => `<label for="${id}">${label}</label><div class="pwd"><input id="${id}" type="password" autocomplete="${auto}" minlength="8" maxlength="200"><button type="button" data-eye="${id}" aria-label="Mostrar senha">mostrar</button></div>`;
  const wireEyes = () => app.querySelectorAll("[data-eye]").forEach((b) => b.onclick = () => { const i = document.getElementById(b.dataset.eye); i.type = i.type === "password" ? "text" : "password"; b.textContent = i.type === "password" ? "mostrar" : "ocultar"; });
  const onEnter = (ids, fn) => ids.forEach((id) => { const e = document.getElementById(id); if (e) e.onkeydown = (ev) => { if (ev.key === "Enter") fn(); }; });
  const showErr = (id, e) => { document.getElementById(id).innerHTML = ic("x") + esc(e.message || e); };

  // ---------------------------------------------------------------- entrada
  function vLogin() {
    renderBar(null);
    document.title = "Entrar · Indico Hub";
    const motivo = qs.get("motivo");
    app.innerHTML = `<div class="authwrap"><div class="auth card"><h2>Entrar no Indico Hub</h2><p class="lead">Use o e-mail e a senha que você criou pelo convite.</p>
      ${motivo === "sessao" ? `<div class="pend warning" role="alert"><span class="ic">${ic("warn")}</span><div class="bd"><b>Sua sessão terminou.</b> Entre de novo para continuar.</div></div>` : ""}
      <label for="em">E-mail</label><input id="em" type="email" autocomplete="username" placeholder="voce@indico.net.br" autofocus>
      ${pwdField("pw", "Senha", "current-password")}
      <div class="err" id="err"></div>
      <div class="row"><button class="go" id="go">Entrar</button><a href="/esqueci">Esqueci minha senha</a></div>
      <p class="small mute" style="margin:18px 0 0">Ainda não tem acesso? Peça um convite ao administrador do Hub.</p></div></div>`;
    wireEyes();
    const go = async () => {
      const b = document.getElementById("go");
      document.getElementById("err").textContent = "";
      b.disabled = true;
      try {
        await api("POST", "/api/auth/entrar", { email: document.getElementById("em").value.trim(), senha: document.getElementById("pw").value });
        location.replace(safeNext(qs.get("next")));
      } catch (e) { showErr("err", e); b.disabled = false; }
    };
    document.getElementById("go").onclick = go;
    onEnter(["em", "pw"], go);
  }

  // ---------------------------------------------------------------- esqueci
  function vEsqueci() {
    renderBar(null);
    document.title = "Esqueci minha senha · Indico Hub";
    app.innerHTML = `<div class="authwrap"><div class="auth card"><h2>Esqueci minha senha</h2><p class="lead">Informe o seu e-mail. Se ele tiver conta no Hub, você recebe um link para criar uma senha nova.</p>
      <label for="em">E-mail</label><input id="em" type="email" autocomplete="username" placeholder="voce@indico.net.br" autofocus>
      <div class="err" id="err"></div><div class="status" id="stt"></div>
      <div class="row"><button class="go" id="go">Enviar link</button><a href="/entrar">Voltar para a entrada</a></div></div></div>`;
    const go = async () => {
      const b = document.getElementById("go");
      document.getElementById("err").textContent = ""; b.disabled = true;
      try {
        const r = await api("POST", "/api/auth/esqueci", { email: document.getElementById("em").value.trim() });
        document.getElementById("stt").textContent = r.message;
      } catch (e) { showErr("err", e); b.disabled = false; }
    };
    document.getElementById("go").onclick = go;
    onEnter(["em"], go);
  }

  // ---------------------------------------------------------------- convite / redefinir
  async function vToken(tipo) {
    renderBar(null);
    const t = qs.get("t") || "";
    const convite = tipo === "convite";
    document.title = `${convite ? "Criar senha" : "Redefinir senha"} · Indico Hub`;
    let info;
    try { info = await api("GET", `/api/auth/${tipo}?t=${encodeURIComponent(t)}`); } catch (e) {
      app.innerHTML = `<div class="authwrap"><div class="auth card"><h2>${convite ? "Convite inválido" : "Link inválido"}</h2><p class="lead">${esc(e.message)}</p><div class="row">${convite ? "" : '<a class="btn" href="/esqueci">Pedir um link novo</a>'}<a href="/entrar">Ir para a entrada</a></div></div></div>`;
      return;
    }
    app.innerHTML = `<div class="authwrap"><div class="auth card"><h2>${convite ? `Olá, ${esc(info.nome.split(" ")[0])}!` : "Criar uma senha nova"}</h2>
      <p class="lead">${convite ? "Bem-vindo(a) ao Indico Hub. Crie a sua senha para entrar." : `Para a conta <b>${esc(info.email)}</b>.`}</p>
      ${convite ? `<p class="small">Conta: <b>${esc(info.email)}</b></p>${info.ferramentas.length ? `<p class="small mute" style="margin:0">Ferramentas liberadas para você:</p><div class="tools-inline">${info.ferramentas.map((f) => `<span class="badge navy">${esc(f.nome)}</span>`).join("")}</div>` : ""}` : ""}
      ${pwdField("pw", "Senha", "new-password")}
      <p class="small mute" style="margin:4px 0 0">Pelo menos ${info.senhaMinima || 8} caracteres, com letras e números.</p>
      ${pwdField("pw2", "Repita a senha", "new-password")}
      <div class="err" id="err"></div>
      <div class="row"><button class="go" id="go">${convite ? "Criar senha e entrar" : "Salvar senha nova"}</button></div></div></div>`;
    wireEyes();
    document.getElementById("pw").focus();
    const go = async () => {
      const b = document.getElementById("go");
      const pw = document.getElementById("pw").value, pw2 = document.getElementById("pw2").value;
      document.getElementById("err").textContent = "";
      if (pw !== pw2) return showErr("err", "As duas senhas não são iguais.");
      b.disabled = true;
      try {
        await api("POST", `/api/auth/${tipo}`, { t, senha: pw });
        toast(convite ? "Senha criada. Bem-vindo(a)!" : "Senha alterada.");
        location.replace("/");
      } catch (e) { showErr("err", e); b.disabled = false; }
    };
    document.getElementById("go").onclick = go;
    onEnter(["pw", "pw2"], go);
  }

  // ---------------------------------------------------------------- lobby
  const badge = (txt, cls) => `<span class="badge ${cls || ""}">${esc(txt)}</span>`;
  const late = (b) => (b.atrasado ? ` <span class="badge red">${ic("clock", 1)}Atrasado</span>` : "");

  function toolCard(f, extra) {
    return `<a class="tool" href="${esc(f.rota)}"><span class="ico">${icon(f.icone)}</span><h3>${esc(f.nome)}</h3><p>${esc(f.descricao)}</p>${extra || ""}<span class="go">Abrir ${ic("arrow", 1)}</span></a>`;
  }

  function demAtribuida(b) {
    const d = b.direcionamento || {};
    const sel = b.andamento === "cancelado" ? badge("Cancelado") : `<select data-and="${b.id}" aria-label="Andamento de ${esc(b.titulo)}">${Object.keys(AND).filter((k) => k !== "cancelado").map((k) => `<option value="${k}" ${b.andamento === k ? "selected" : ""}>${AND[k]}</option>`).join("")}</select>`;
    return `<div class="dem ${b.atrasado ? "late" : ""} ${b.andamento === "concluido" ? "done" : ""}"><div><b><a href="/meus-briefings#/${b.id}">${esc(b.titulo || "(sem título)")}</a></b>
      <div class="m"><span class="mono">${esc(b.protocolo)}</span> · ${esc(b.tipoNome)} · ${esc(b.cliente || "")} · prazo ${esc(br(d.prazo))}${late(b)}</div></div>
      <div class="lado">${badge(AND[b.andamento] || b.andamento, CLS[b.andamento])}${sel}</div></div>`;
  }

  function demEnviada(b) {
    const [l, c] = ESTADO[b.estado] || [b.estado, ""];
    const href = b.estado === "ajustes_solicitados" ? `/briefing#/corrigir/${b.id}` : `/briefing#/meus`;
    const and = b.estado === "aprovado" && b.andamento ? ` · ${AND[b.andamento] || b.andamento}` : "";
    return `<div class="dem ${b.atrasado ? "late" : ""}"><div><b><a href="${href}">${esc(b.titulo || "(sem título)")}</a></b>
      <div class="m"><span class="mono">${esc(b.protocolo)}</span> · ${esc(b.tipoNome)} · ${esc(brTime(b.enviadoEm || b.atualizadoEm))}${and}${late(b)}</div></div>
      <div class="lado">${badge(l, c)}</div></div>`;
  }

  function demPedido(p) {
    return `<div class="dem" data-pedido="${esc(p.id)}"><div><b><a href="/pedidos#/pedido/${esc(p.id)}">${esc(p.title)}</a></b>
      <div class="m"><span class="mono">${esc(p.identifier || "")}</span> · ${esc(brTime(p.createdAt))}</div></div>
      <div class="lado"><span class="badge gray st">Carregando…</span></div></div>`;
  }

  async function vLobby(me) {
    renderBar(me);
    document.title = "Indico Hub";
    let p;
    try { p = await api("GET", "/api/hub/painel"); } catch (e) { app.innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
    const d = p.demandas;
    const hora = new Date().getHours();
    const saud = hora < 12 ? "Bom dia" : hora < 18 ? "Boa tarde" : "Boa noite";
    const pend = d.atribuidas.filter((b) => b.andamento !== "concluido" && b.andamento !== "cancelado");
    const tools = p.ferramentas.map((f) => {
      let extra = "";
      if (f.id === "po" && d.po) extra = `<span class="cnt">${d.po.aguardando ? badge(`${d.po.aguardando} aguardando aprovação`, "warning") : badge("Fila em dia", "ok")}${d.po.atrasados ? badge(`${d.po.atrasados} atrasado(s)`, "critical") : ""}</span>`;
      if (f.id === "briefing" && d.enviadas.some((b) => b.estado === "ajustes_solicitados")) extra = `<span class="cnt">${badge(`${d.enviadas.filter((b) => b.estado === "ajustes_solicitados").length} briefing(s) para corrigir`, "warning")}</span>`;
      return toolCard(f, extra);
    });
    if (me.admin) tools.push(`<a class="tool admin" href="/admin"><span class="ico">${icon("admin")}</span><h3>Administração</h3><p>Convide pessoas e defina quem acessa cada ferramenta do Hub.</p>${p.pessoas ? `<span class="cnt">${badge(`${p.pessoas.total} pessoa(s)`, "gray")}${p.pessoas.semSenha ? badge(`${p.pessoas.semSenha} sem senha ainda`, "warning") : ""}</span>` : ""}<span class="go">Abrir ${ic("arrow", 1)}</span></a>`);

    app.innerHTML = `<div class="hero"><div><h1>${saud}, ${esc(me.nome.split(" ")[0])}!</h1><p>Escolha uma ferramenta ou acompanhe as suas demandas.</p></div></div>
      <div class="sec"><h2>Ferramentas</h2></div>
      ${tools.length ? `<div class="tools">${tools.join("")}</div>` : `<div class="empty-tools">Nenhuma ferramenta liberada para você ainda. Peça ao administrador do Hub.</div>`}
      <div class="sec"><h2>Minhas demandas</h2><span class="small mute">${pend.length ? `${pend.length} em aberto` : "nada em aberto"}</span></div>
      <div class="cols">
        <div class="panel"><h3>Atribuídas a mim <span class="n">${d.atribuidas.length}</span></h3>${d.atribuidas.length ? d.atribuidas.map(demAtribuida).join("") : '<p class="none">Nenhum briefing foi direcionado a você.</p>'}${d.atribuidas.length ? '<div class="foot"><a href="/meus-briefings">Ver todos os meus briefings</a></div>' : ""}</div>
        ${me.ferramentas.some((f) => f.id === "briefing") ? `<div class="panel"><h3>Briefings que enviei <span class="n">${d.enviadas.length}</span></h3>${d.enviadas.length ? d.enviadas.slice(0, 8).map(demEnviada).join("") : '<p class="none">Você ainda não enviou briefings.</p>'}<div class="foot"><a href="/briefing#/meus">Meus envios</a> · <a href="/briefing">Novo briefing</a></div></div>` : ""}
        ${me.ferramentas.some((f) => f.id === "pedidos") ? `<div class="panel"><h3>Pedidos ao Yoda <span class="n">${d.pedidos.length}</span></h3>${d.pedidos.length ? d.pedidos.slice(0, 8).map(demPedido).join("") : '<p class="none">Você ainda não fez pedidos ao Yoda.</p>'}<div class="foot"><a href="/pedidos#/pedidos">Meus pedidos</a> · <a href="/pedidos">Novo pedido</a></div></div>` : ""}
        ${d.po ? `<div class="panel"><h3>Fila do PO</h3><div class="stats"><div class="stat ${d.po.aguardando ? "warn" : ""}"><b>${d.po.aguardando}</b><span>Aguardando</span></div><div class="stat"><b>${d.po.ajustes}</b><span>Em ajustes</span></div><div class="stat ${d.po.atrasados ? "bad" : ""}"><b>${d.po.atrasados}</b><span>Atrasados</span></div></div><div class="foot"><a href="/po#/fila">Abrir a fila</a> · <a href="/po#/kanban">Kanban</a> · <a href="/po#/gantt">Gantt</a></div></div>` : ""}
      </div>`;

    app.querySelectorAll("[data-and]").forEach((s) => s.onchange = async () => {
      s.disabled = true;
      try { await api("POST", `/api/meus-briefings/${s.dataset.and}/andamento`, { andamento: s.value }); toast(`Andamento: ${AND[s.value]}.`); vLobby(me); }
      catch (e) { toast(e.message, 1); s.disabled = false; }
    });
    // Andamento dos pedidos ao Yoda, pedido a pedido (não trava o painel se o Paperclip demorar).
    for (const el of app.querySelectorAll("[data-pedido]")) {
      api("GET", `/api/requests/${el.dataset.pedido}`).then((r) => {
        const [l, c] = YODA[r.status] || [r.statusLabel || r.status, ""];
        el.querySelector(".st").outerHTML = badge(l, c) + (r.waitingCount ? ` ${badge("Esperando sua resposta", "warning")}` : "");
      }).catch(() => { el.querySelector(".st").textContent = "Indisponível"; });
    }
  }

  // ---------------------------------------------------------------- roteamento por caminho
  if (path === "/convite" || path === "/redefinir") return vToken(path.slice(1));
  if (path === "/esqueci") return vEsqueci();
  let me = null;
  try { me = await api("GET", "/api/auth/eu"); } catch (e) {
    if (e.status === 401) return vLogin();
    app.innerHTML = `<div class="card">${esc(e.message)}</div>`;
    return;
  }
  if (path === "/entrar") { location.replace(safeNext(qs.get("next"))); return; }
  vLobby(me);
})();
