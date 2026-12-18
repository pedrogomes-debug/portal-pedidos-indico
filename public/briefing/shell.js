/*
 * Base comum das páginas do Indico Briefing e do Portal do PO (/briefing, /po, /meus-briefings):
 * chamadas à API, sessão do Indico Hub, menu lateral por ferramenta, avisos (toast) e formatação.
 * Nada aqui decide acesso: quem pode ver o quê é decidido no servidor.
 * Sem sessão, manda para a entrada do Hub (/entrar) e volta para cá depois do login.
 */
window.PORTAL = (function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const P = {
    x: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
    ok: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    warn: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3z"/><path d="M12 9v4M12 17h.01"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  };
  const ic = (n, s) => `<svg class="i${s ? " s" : ""}" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;

  const br = (d) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(d || ""); return m ? `${m[3]}/${m[2]}/${m[1]}` : d || ""; };
  const brTime = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "");

  async function api(method, path, body) {
    const opts = { method, credentials: "same-origin", headers: {} };
    if (body !== undefined) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
    return finish(await fetch(path, opts));
  }
  async function apiRaw(path, blob) {
    return finish(await fetch(path, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/octet-stream" }, body: blob }));
  }
  async function finish(res) {
    let data = null;
    try { data = await res.json(); } catch (e) { /* sem corpo */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || "Não foi possível concluir. Tente de novo.");
      err.status = res.status;
      throw err;
    }
    return data;
  }

  let tt;
  function toast(t, bad) {
    document.querySelector(".toast")?.remove();
    const e = document.createElement("div");
    e.className = "toast" + (bad ? " bad" : " ok");
    e.setAttribute("role", bad ? "alert" : "status");
    e.innerHTML = `<span class="ic">${ic(bad ? "x" : "ok")}</span><div class="msg"><b>${bad ? "Atenção" : "Sucesso"}</b></div>`;
    e.querySelector(".msg").append(t);
    const x = document.createElement("button");
    x.className = "x";
    x.setAttribute("aria-label", "Fechar aviso");
    x.innerHTML = ic("close");
    x.onclick = () => e.remove();
    e.append(x);
    document.body.append(e);
    clearTimeout(tt);
    tt = setTimeout(() => e.remove(), 7000);
  }

  // ---- menu (por ferramenta liberada no Hub) ----
  const has = (me, id) => (me.ferramentas || []).some((f) => f.id === id);
  function links(me) {
    const out = [{ sec: "Indico Hub" }, { href: "/", label: "Início", match: () => false }];
    if (me.admin) out.push({ href: "/admin", label: "Administração", match: () => false });
    if (has(me, "briefing")) {
      out.push({ sec: "Briefing" }, { href: "/briefing", label: "Novo briefing", match: (p, h) => p === "/briefing" && !h.startsWith("#/meus") },
        { href: "/briefing#/meus", label: "Meus envios", match: (p, h) => p === "/briefing" && h.startsWith("#/meus") });
    }
    out.push({ sec: "Minhas demandas" }, { href: "/meus-briefings", label: "Briefings para mim", match: (p) => p === "/meus-briefings" });
    if (me.papeis.includes("po")) {
      out.push({ sec: "PO" }, { href: "/po#/fila", label: "Fila do PO", match: (p, h) => p === "/po" && (h === "" || h.startsWith("#/fila") || h.startsWith("#/b/")) },
        { href: "/po#/kanban", label: "Kanban", match: (p, h) => p === "/po" && h.startsWith("#/kanban") },
        { href: "/po#/gantt", label: "Gantt", match: (p, h) => p === "/po" && h.startsWith("#/gantt") },
        { href: "/po#/funcionarios", label: "Pessoas", match: (p, h) => p === "/po" && h.startsWith("#/funcionarios") });
    }
    if (has(me, "pedidos")) out.push({ sec: "Yoda" }, { href: "/pedidos", label: "Pedidos ao Yoda", match: () => false });
    return out;
  }

  function renderNav(me) {
    const p = location.pathname, h = location.hash;
    const items = links(me);
    const side = items.map((l) => (l.sec ? `<div class="navsec">${esc(l.sec)}</div>` : `<a class="navitem${l.match(p, h) ? " on" : ""}" href="${l.href}"${l.match(p, h) ? ' aria-current="page"' : ""}>${esc(l.label)}</a>`)).join("");
    const nav = document.getElementById("nav");
    if (nav) nav.innerHTML = side + `<button class="navitem" id="logout">Sair</button>`;
    const top = document.getElementById("topnav");
    if (top) top.innerHTML = items.filter((l) => l.href).map((l) => `<a class="${l.match(p, h) ? "on" : ""}" href="${l.href}">${esc(l.label)}</a>`).join("") + `<button class="link sm" id="logout-m">Sair</button>`;
    const foot = document.getElementById("sidefoot");
    if (foot) foot.textContent = `${me.nome} · ${me.email}`;
    for (const id of ["logout", "logout-m"]) {
      const b = document.getElementById(id);
      if (b) b.onclick = async () => { try { await api("POST", "/api/auth/sair"); } catch (e) { /* já saiu */ } location.href = "/entrar"; };
    }
  }

  // Sem sessão: vai para a entrada do Hub e volta para esta página (com o #/corrigir/<id> do e-mail, se houver).
  function toLogin() {
    location.replace(`/entrar?next=${encodeURIComponent(location.pathname + location.hash)}`);
  }

  // Carrega a sessão. Sem sessão, redireciona para o login e devolve null.
  async function init({ page, title, lead }) {
    const app = document.getElementById("app");
    if (title) document.getElementById("title").textContent = title;
    if (lead != null) document.getElementById("lead").textContent = lead;
    let me;
    try {
      me = await api("GET", "/api/auth/eu");
    } catch (e) {
      if (e.status === 401) { toLogin(); return null; }
      app.innerHTML = `<div class="card">${esc(e.message)}</div>`;
      return null;
    }
    out.me = me;
    renderNav(me);
    // Esta página pertence a uma ferramenta que a pessoa não tem: avisa e aponta o Hub.
    const need = { "/briefing": "briefing", "/po": "po" }[page];
    if (need && !has(me, need)) {
      document.getElementById("title").textContent = "Sem acesso a esta ferramenta";
      app.innerHTML = `<div class="card"><p>Você não tem acesso a <b>${esc(need === "po" ? "Portal do PO" : "Indico Briefing")}</b>. Peça ao administrador do Indico Hub para liberar.</p><a class="btn" href="/">Voltar ao Hub</a></div>`;
      return null;
    }
    // O PO precisa saber já na entrada que as cópias no Drive não estão sendo feitas.
    if (me.papeis.includes("po") && me.recursos && me.recursos.drive === false) {
      const aviso = document.createElement("div");
      aviso.className = "pend warning";
      aviso.setAttribute("role", "note");
      aviso.innerHTML = `<span class="ic">${ic("warn")}</span><div class="bd"><b>Google Drive não configurado</b><span>Os briefings enviados não estão sendo copiados para o Drive. Peça a quem cuida do servidor para configurar a conta de serviço e a pasta (veja o README); as cópias pendentes sobem sozinhas depois.</span></div>`;
      app.parentNode.insertBefore(aviso, app);
    }
    window.addEventListener("hashchange", () => renderNav(me));
    return me;
  }

  const out = { esc, ic, br, brTime, api, apiRaw, toast, init, me: null };
  return out;
})();
