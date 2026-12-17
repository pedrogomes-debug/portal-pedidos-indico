/*
 * "Meus envios" (#/meus) do Indico Briefing: o autor acompanha a situação de cada briefing, vê os
 * ajustes pedidos (com o botão "Corrigir e reenviar") ou o motivo de uma reprovação, e abre o documento.
 */
window.BRF_ENVIOS = function ({ api, esc, ic, toast, br, brTime, setHead, app, startEdit }) {
  const AND = { a_fazer: "A fazer", em_andamento: "Em andamento", aguardando_cliente: "Aguardando aprovação do cliente", aguardando_itens: "Aguardando itens", concluido: "Concluído", cancelado: "Cancelado" };
  const BADGE = { aguardando_aprovacao: "warning", ajustes_solicitados: "warning", aprovado: "ok", reprovado: "critical", enviando: "" };

  async function list() {
    setHead("Meus envios", "Veja a situação de cada briefing que você enviou. Se o PO pedir ajustes, eles aparecem aqui e você corrige e reenvia.");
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

  function ajustesBlock(b) {
    const p = b.ajustesPedidos;
    if (!p) return "";
    return `<div class="pend warning" role="note"><span class="ic">${ic("warn")}</span><div class="bd"><b>Ajustes pedidos</b>${p.comentario ? `<span>${esc(p.comentario)}</span>` : ""}${p.ajustes.length ? `<ul>${p.ajustes.map((a) => `<li><span><b>${esc(a.rotulo)}:</b> ${esc(a.texto)}</span></li>`).join("")}</ul>` : ""}</div></div>`;
  }

  function card(b) {
    const d = b.direcionamento;
    return `<div class="card item"><div class="meta"><span class="mono">${esc(b.protocolo)} · ${esc(b.tipoNome)}</span><span class="badge ${BADGE[b.estado] || ""}">${esc(b.estadoLabel)}${b.versao > 1 ? ` · v${b.versao}` : ""}</span></div>
      <h2>${esc(b.titulo || "(sem título)")}</h2><p class="small mute">${esc(b.cliente)} · enviado em ${esc(brTime(b.enviadoEm || b.criadoEm))}</p>
      ${ajustesBlock(b)}
      ${b.estado === "reprovado" ? `<div class="pend critical" role="note"><span class="ic">${ic("x")}</span><div class="bd"><b>Reprovado pelo PO</b><span>${esc(b.motivoReprovacao || "")}</span><span class="small">A reprovação é definitiva. Para tentar de novo, envie um briefing novo.</span></div></div>` : ""}
      ${b.estado === "aprovado" && d ? `<div class="pend ok"><span class="ic">${ic("ok")}</span><div class="bd"><b>Aprovado</b>${d.equipeNome ? `Equipe: ${esc(d.equipeNome)} · ` : ""}Responsável: ${esc(d.responsavel.nome)} · início ${esc(br(d.inicio))} · prazo ${esc(br(d.prazo))} · andamento: <b>${esc(AND[b.andamento] || b.andamento)}</b>${b.atrasado ? ` <span class="badge critical">${ic("clock", 1)}Atrasado</span>` : ""}</div></div>` : ""}
      <div class="nav">${b.estado === "ajustes_solicitados" ? `<button class="go" data-fix="${b.id}">Corrigir e reenviar</button>` : ""}<button class="link" data-view="${b.id}">Ver documento</button></div>
      <div class="sheet" id="doc-${b.id}" hidden></div></div>`;
  }

  return { list };
};
