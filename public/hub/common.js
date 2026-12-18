/*
 * Base das páginas do Indico Hub (lobby e admin): chamadas à API, barra superior com a conta,
 * avisos (toast), ícones e formatação. Nada aqui decide acesso: quem pode ver o quê é decidido
 * no servidor; a tela só reflete o que /api/auth/eu e /api/hub/painel devolvem.
 */
window.HUB = (function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const P = {
    x: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
    ok: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    warn: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3z"/><path d="M12 9v4M12 17h.01"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    briefing: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    yoda: '<path d="M12 3v3M5 8l-2 2M19 8l2 2"/><rect x="5" y="8" width="14" height="11" rx="3"/><circle cx="9.5" cy="13" r="1"/><circle cx="14.5" cy="13" r="1"/><path d="M9 17h6"/>',
    po: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2"/>',
    admin: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17.5" cy="9.5" r="2.5"/><path d="M16 14.5a5 5 0 0 1 5.5 5"/>',
    home: '<path d="m3 11 9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  };
  const ic = (n, s) => `<svg class="i${s ? " s" : ""}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || P.ok}</svg>`;
  const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${P[n] || P.briefing}</svg>`;

  const br = (d) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(d || ""); return m ? `${m[3]}/${m[2]}/${m[1]}` : d || ""; };
  const brTime = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "");
  const initials = (n) => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "?";

  async function api(method, path, body) {
    const opts = { method, credentials: "same-origin", headers: {} };
    if (body !== undefined) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
    const res = await fetch(path, opts);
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
    e.innerHTML = `<span class="ic">${ic(bad ? "x" : "ok")}</span><div class="msg"><b>${bad ? "Atenção" : "Pronto"}</b></div>`;
    e.querySelector(".msg").append(t);
    const x = document.createElement("button");
    x.className = "x"; x.setAttribute("aria-label", "Fechar aviso"); x.innerHTML = ic("close"); x.onclick = () => e.remove();
    e.append(x);
    document.body.append(e);
    clearTimeout(tt);
    tt = setTimeout(() => e.remove(), 7000);
  }

  // Barra superior: início, admin (se for admin), nome e sair. Sem sessão, fica só a marca.
  function renderBar(me) {
    const nav = document.getElementById("hubnav");
    if (!nav) return;
    if (!me) { nav.innerHTML = ""; return; }
    const here = location.pathname;
    nav.innerHTML = `<a href="/" class="${here === "/" ? "on" : ""}">${ic("home")}<span class="lbl">Início</span></a>` +
      (me.admin ? `<a href="/admin" class="${here === "/admin" ? "on" : ""}">${ic("admin")}<span class="lbl">Administração</span></a>` : "") +
      `<span class="who"><span class="avatar" aria-hidden="true">${esc(initials(me.nome))}</span><span><b>${esc(me.nome)}</b><span>${esc(me.email)}</span></span></span>` +
      `<button type="button" id="hub-sair">Sair</button>`;
    document.getElementById("hub-sair").onclick = async () => { try { await api("POST", "/api/auth/sair"); } catch (e) { /* já saiu */ } location.href = "/entrar"; };
  }

  // Só caminhos internos conhecidos valem como destino depois do login.
  const DESTINOS = new Set(["/", "/pedidos", "/briefing", "/po", "/meus-briefings", "/admin"]);
  function safeNext(n) {
    try {
      const u = new URL(n || "/", location.origin);
      if (u.origin !== location.origin || !DESTINOS.has(u.pathname)) return "/";
      return u.pathname + (u.hash || "");
    } catch (e) { return "/"; }
  }
  const toLogin = () => { location.replace(`/entrar?next=${encodeURIComponent(location.pathname + location.hash)}`); };

  return { esc, ic, icon, br, brTime, initials, api, toast, renderBar, safeNext, toLogin };
})();
