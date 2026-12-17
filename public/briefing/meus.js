/*
 * "Meus briefings" (/meus-briefings): o funcionário vê só os briefings direcionados a ele,
 * abre o documento e os anexos e atualiza o andamento (a fazer, em andamento, aguardando cliente ou itens, concluído).
 * O servidor confere de novo, a cada mudança, se a pessoa é mesmo a responsável.
 */
(async function () {
  const me = await PORTAL.init({ page: "/meus-briefings" });
  if (!me) return;
  const { esc, ic, api, toast, br } = PORTAL;
  const app = document.getElementById("app");
  const AND = { a_fazer: "A fazer", em_andamento: "Em andamento", aguardando_cliente: "Aguardando aprovação do cliente", aguardando_itens: "Aguardando itens", concluido: "Concluído", cancelado: "Cancelado" };
  const CLS = { a_fazer: "gray", em_andamento: "navy", aguardando_cliente: "gray", aguardando_itens: "gray", concluido: "ok", cancelado: "" };

  if (!me.papeis.includes("funcionario")) {
    app.innerHTML = '<div class="card"><p>Esta área é para funcionários que recebem briefings. Se você deveria ter acesso, peça ao PO para incluir o seu e-mail na lista de funcionários.</p></div>';
    return;
  }

  const route = () => (location.hash.startsWith("#/") && location.hash.length > 3 ? vOne(location.hash.slice(2)) : vList());
  window.addEventListener("hashchange", route);

  const badge = (b) => `<span class="badge ${CLS[b.andamento] || ""}">${esc(AND[b.andamento] || b.andamento)}</span>${b.atrasado ? ` <span class="badge red">${ic("clock", 1)}Atrasado</span>` : ""}`;

  async function vList() {
    document.getElementById("title").textContent = "Meus briefings";
    app.innerHTML = '<div class="card">Carregando…</div>';
    let items;
    try { items = (await api("GET", "/api/meus-briefings")).items; } catch (e) { app.innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
    if (!items.length) { app.innerHTML = '<div class="card"><p>Nenhum briefing foi direcionado a você ainda.</p></div>'; return; }
    app.innerHTML = `<div class="list">${items.map((b) => `<div class="card item"><div class="meta"><span class="mono">${esc(b.protocolo)} · ${esc(b.tipoNome)}</span><span>${badge(b)}</span></div>
      <h2><a href="#/${b.id}">${esc(b.titulo)}</a></h2><p class="small mute">${esc(b.cliente)} · início ${esc(br(b.direcionamento.inicio))} · prazo ${esc(br(b.direcionamento.prazo))}</p>
      <div class="nav">${controls(b)}</div></div>`).join("")}</div>`;
    wire();
  }

  function controls(b) {
    return ["a_fazer", "em_andamento", "aguardando_cliente", "aguardando_itens", "concluido"].map((a) => `<button class="${b.andamento === a ? "go" : ""}" data-set="${a}" data-id="${b.id}" ${b.andamento === a ? 'aria-pressed="true"' : 'aria-pressed="false"'}>${AND[a]}</button>`).join("") + `<a class="btn" href="#/${b.id}">Abrir briefing</a>`;
  }

  function wire() {
    app.querySelectorAll("[data-set]").forEach((b) => b.onclick = async () => {
      if (b.getAttribute("aria-pressed") === "true") return;
      b.disabled = true;
      try { await api("POST", `/api/meus-briefings/${b.dataset.id}/andamento`, { andamento: b.dataset.set }); toast(`Andamento: ${AND[b.dataset.set]}.`); route(); }
      catch (e) { toast(e.message, 1); b.disabled = false; }
    });
  }

  async function vOne(id) {
    app.innerHTML = '<div class="card">Carregando…</div>';
    let b;
    try { b = await api("GET", `/api/briefings/${id}`); } catch (e) { app.innerHTML = `<div class="card">${esc(e.message)} <a href="#">Voltar</a></div>`; return; }
    document.getElementById("title").textContent = b.titulo;
    const d = b.direcionamento;
    app.innerHTML = `<p><a href="#">← Todos os meus briefings</a></p>
      <div class="card"><div class="meta"><span class="mono">${esc(b.protocolo)} · ${esc(b.tipoNome)}</span><span>${badge(b)}</span></div>
      <div class="kv"><div><span>Cliente</span><b>${esc(b.cliente)}</b></div><div><span>Autor</span><b>${esc(b.autor.nome)}</b></div><div><span>Equipe</span><b>${esc(d.equipeNome || "-")}</b></div><div><span>Início</span><b>${esc(br(d.inicio))}</b></div><div><span>Prazo</span><b>${esc(br(d.prazo))}</b></div></div>
      ${d.resumo ? `<p>${esc(d.resumo)}</p>` : ""}<div class="nav" style="margin-top:0">${controls(b)}</div>
      ${b.anexos.length ? `<h3>Anexos</h3><div class="attach">${b.anexos.map((a) => `<a href="/api/briefings/${b.id}/anexos/${a.id}">${esc(a.nome)} (${Math.max(1, Math.round(a.tamanho / 1024))} KB)</a>`).join("")}</div>` : ""}</div>
      <div class="sheet" style="margin-top:16px">${b.documentoHtml}</div>`;
    wire();
  }

  route();
})();
