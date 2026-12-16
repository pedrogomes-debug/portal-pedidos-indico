/*
 * Base comum das páginas do Portal do PO (/briefing, /po, /meus-briefings):
 * chamadas à API, login por link, menu lateral por papel, avisos (toast) e formatação.
 * Nada aqui decide acesso: quem pode ver o quê é decidido no servidor.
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

  // ---- menu ----
  function links(me) {
    const out = [{ sec: "Solicitações" }, { href: "/briefing", label: "Novo briefing", match: (p, h) => p === "/briefing" && !h.startsWith("#/meus") },
      { href: "/briefing#/meus", label: "Meus envios", match: (p, h) => p === "/briefing" && h.startsWith("#/meus") }];
    if (me.papeis.includes("funcionario")) out.push({ href: "/meus-briefings", label: "Meus briefings", match: (p) => p === "/meus-briefings" });
    if (me.papeis.includes("po")) {
      out.push({ sec: "PO" }, { href: "/po#/fila", label: "Fila do PO", match: (p, h) => p === "/po" && (h === "" || h.startsWith("#/fila") || h.startsWith("#/b/")) },
        { href: "/po#/kanban", label: "Kanban", match: (p, h) => p === "/po" && h.startsWith("#/kanban") },
        { href: "/po#/gantt", label: "Gantt", match: (p, h) => p === "/po" && h.startsWith("#/gantt") },
        { href: "/po#/funcionarios", label: "Funcionários", match: (p, h) => p === "/po" && h.startsWith("#/funcionarios") });
    }
    out.push({ sec: "Portal" }, { href: "/", label: "Pedidos ao Yoda", match: () => false });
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
      if (b) b.onclick = async () => { try { await api("POST", "/api/auth/sair"); } catch (e) { /* já saiu */ } location.href = "/briefing"; };
    }
  }

  // ---- login ----
  function showLogin(app, page) {
    document.getElementById("title").textContent = "Entrar";
    const lead = document.getElementById("lead");
    if (lead) lead.hidden = true;
    const expired = new URLSearchParams(location.search).get("login") === "expirado";
    app.innerHTML = `<div class="card login"><h2>Entre com o seu e-mail</h2>
      <p class="mute">Enviamos um link de acesso para o seu e-mail. Não precisa de senha.</p>
      ${expired ? `<div class="pend warning" role="alert"><span class="ic">${ic("warn")}</span><div class="bd"><b>O link venceu ou já foi usado.</b> Peça um novo abaixo.</div></div>` : ""}
      <label for="em">E-mail</label><input id="em" type="email" autocomplete="email" placeholder="voce@indico.net.br">
      <div class="err" id="err"></div><div class="status" id="stt"></div>
      <div class="nav"><button class="go" id="send">Enviar link de acesso</button></div></div>`;
    const em = document.getElementById("em");
    const send = async () => {
      const b = document.getElementById("send");
      document.getElementById("err").textContent = "";
      b.disabled = true;
      try {
        const r = await api("POST", "/api/auth/link", { email: em.value.trim(), next: page });
        document.getElementById("stt").textContent = r.message;
      } catch (e) { document.getElementById("err").innerHTML = ic("x") + esc(e.message); }
      b.disabled = false;
    };
    document.getElementById("send").onclick = send;
    em.onkeydown = (e) => { if (e.key === "Enter") send(); };
    em.focus();
  }

  // Carrega a sessão. Sem sessão, mostra o login e devolve null.
  async function init({ page, title, lead }) {
    const app = document.getElementById("app");
    if (title) document.getElementById("title").textContent = title;
    if (lead != null) document.getElementById("lead").textContent = lead;
    let me;
    try {
      me = await api("GET", "/api/auth/eu");
    } catch (e) {
      if (e.status === 401) {
        // O link do e-mail de ajustes traz #/corrigir/<id>: guarda para voltar depois do login.
        if (location.hash.startsWith("#/corrigir/")) { try { localStorage.setItem("portal.next_hash", location.hash); } catch (x) { /* sem armazenamento */ } }
        showLogin(app, page);
        return null;
      }
      app.innerHTML = `<div class="card">${esc(e.message)}</div>`;
      return null;
    }
    out.me = me;
    try {
      const nx = localStorage.getItem("portal.next_hash");
      if (nx) { localStorage.removeItem("portal.next_hash"); if (page === "/briefing" && !location.hash) location.hash = nx; }
    } catch (x) { /* sem armazenamento */ }
    renderNav(me);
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
