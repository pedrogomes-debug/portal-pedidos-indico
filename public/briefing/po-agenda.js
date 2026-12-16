/*
 * Kanban (6 colunas, "Atrasado" automático) e Gantt por equipe do PO.
 * Os dados (coluna, conflitos, entregas por mês) vêm calculados do servidor; aqui só se desenha.
 * Cards do Yoda não se movem: o andamento deles vem do Paperclip.
 */
window.PO_AGENDA = function ({ api, esc, ic, toast, br, setHead, app, fail, route }) {
  const EQ = { criacao: "Criação", desenvolvimento: "Desenvolvimento" };
  const MOVER = [["a_fazer", "A fazer"], ["em_andamento", "Em andamento"], ["aguardando_cliente", "Aguardando aprovação do cliente"], ["aguardando_itens", "Aguardando itens"], ["concluido", "Concluído"]];
  const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const ANDAMENTO = Object.fromEntries(MOVER);
  const teamChip = (i) => `<span class="chip eq-${esc(i.direcionamento.equipe || "none")}">${esc(i.direcionamento.equipeNome || "Sem equipe")} · ${esc(br(i.direcionamento.prazo))}</span>`;

  function filtersHtml(f, q, extra = "") {
    const opt = (list, cur) => list.map((x) => `<option value="${esc(x.id)}" ${x.id === cur ? "selected" : ""}>${esc(x.nome)}</option>`).join("");
    return `<div class="filters"><div><label for="feq">Equipe</label><select id="feq"><option value="">Todas</option>${opt(Object.entries(EQ).map(([id, nome]) => ({ id, nome })), q.get("equipe") || "")}</select></div>
      <div><label for="fpr">Projeto</label><select id="fpr"><option value="">Todos</option>${opt(f.projetos, q.get("projeto") || "")}</select></div>
      <div><label for="fde">De</label><input id="fde" type="date" value="${esc(q.get("de") || "")}"></div><div><label for="fat">Até</label><input id="fat" type="date" value="${esc(q.get("ate") || "")}"></div>${extra}</div>`;
  }
  const wireFilters = (base, q, keys) => {
    const go = () => {
      const p = new URLSearchParams(q);
      for (const [k, id] of keys) { const v = document.getElementById(id).value; if (v) p.set(k, v); else p.delete(k); }
      location.hash = `#/${base}?${p}`;
    };
    for (const [, id] of keys) document.getElementById(id).onchange = go;
  };
  const apiQuery = (q) => new URLSearchParams([...q].filter(([k, v]) => v && !["escala"].includes(k)));

  // ---------------------------------------------------------------- kanban
  async function kanban(q) {
    setHead("Kanban", "Briefings aprovados por etapa. Arraste o card ou use \"Mover para…\". \"Atrasado\" é automático (prazo vencido e não concluído).");
    app.innerHTML = '<div class="card">Carregando…</div>';
    let k;
    try { k = await api("GET", `/api/po/kanban?${apiQuery(q)}`); } catch (e) { return fail(e); }
    const mover = (i) => (i.direcionamento.responsavel.tipo === "yoda" ? `<span class="chip yoda" title="O andamento vem do Yoda (Paperclip)">Yoda</span>` : `<select class="mv" data-mv="${i.id}" aria-label="Mover ${esc(i.titulo)} para"><option value="">Mover para…</option>${MOVER.map(([v, l]) => `<option value="${v}" ${v === i.andamento ? "disabled" : ""}>${esc(l)}</option>`).join("")}</select>`);
    const card = (i) => `<article class="kcard${i.coluna === "atrasado" ? " late" : ""}" ${i.direcionamento.responsavel.tipo === "yoda" ? "" : 'draggable="true"'} data-id="${i.id}">
      <div class="small mute">${esc(i.tipoNome)}</div><b>${esc(i.titulo)}</b><div class="small mute">${esc(i.cliente)} · <span class="mono">${esc(i.protocolo)}</span></div>
      ${i.direcionamento.resumo ? `<p class="resumo">${esc(i.direcionamento.resumo)}</p>` : ""}
      ${i.coluna === "atrasado" ? `<span class="badge critical">${ic("clock", 1)}Atrasado · ${esc(ANDAMENTO[i.etapa] || i.etapa)}</span>` : ""}
      <div class="chips">${teamChip(i)}</div><div class="small">${esc(i.direcionamento.responsavel.nome)}</div>
      <div class="kact">${mover(i)}<a class="btn sm" href="#/b/${i.id}">Abrir</a></div></article>`;
    app.innerHTML = filtersHtml(k.filtros, q) + `<div class="kanban">${k.colunas.map((c) => { const its = k.items.filter((i) => i.coluna === c.id); return `<section class="kcol ${c.id}" data-col="${c.id}" aria-label="${esc(c.nome)}"><h3>${esc(c.nome)} <span class="badge">${its.length}</span></h3>${its.map(card).join("") || '<p class="small mute">Nenhum card.</p>'}</section>`; }).join("")}</div>`;
    wireFilters("kanban", q, [["equipe", "feq"], ["projeto", "fpr"], ["de", "fde"], ["ate", "fat"]]);
    const move = async (id, andamento) => {
      try { await api("POST", `/api/po/briefings/${id}/andamento`, { andamento }); toast(`Movido para ${ANDAMENTO[andamento]}.`); } catch (e) { toast(e.message, 1); }
      route();
    };
    app.querySelectorAll("[data-mv]").forEach((s) => s.onchange = () => s.value && move(s.dataset.mv, s.value));
    app.querySelectorAll(".kcard[draggable]").forEach((c) => c.ondragstart = (e) => { e.dataTransfer.setData("text/plain", c.dataset.id); e.dataTransfer.effectAllowed = "move"; });
    app.querySelectorAll(".kcol").forEach((col) => {
      if (col.dataset.col === "atrasado") return; // automático: não dá para soltar aqui
      col.ondragover = (e) => { e.preventDefault(); col.classList.add("over"); };
      col.ondragleave = () => col.classList.remove("over");
      col.ondrop = (e) => { e.preventDefault(); col.classList.remove("over"); const id = e.dataTransfer.getData("text/plain"); if (id) move(id, col.dataset.col); };
    });
  }

  // ---------------------------------------------------------------- gantt
  const DAY = 86400000;
  const toMs = (d) => Date.parse(`${d}T00:00:00Z`);
  const fmtShort = (ms) => { const d = new Date(ms); return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
  const MES3 = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const barClass = (i) => (i.atrasado ? "atrasado" : i.andamento === "concluido" ? "concluido" : `eq-${i.direcionamento.equipe || "none"}`);
  const barText = (i) => (i.atrasado ? "Atrasado" : ANDAMENTO[i.andamento] || i.andamento);
  const mesNome = (m) => `${MESES[+m.slice(5) - 1]} de ${m.slice(0, 4)}`;

  async function gantt(q) {
    setHead("Gantt", "Briefings aprovados por equipe, do início ao prazo. Clique em uma barra para abrir o briefing.");
    const escala = q.get("escala") === "mes" ? "mes" : "semana", agrupar = q.get("agrupar") || "projeto";
    app.innerHTML = '<div class="card">Carregando…</div>';
    let g;
    try { g = await api("GET", `/api/po/gantt?${apiQuery(q)}&agrupar=${encodeURIComponent(agrupar)}`); } catch (e) { return fail(e); }
    const link = (over) => { const p = new URLSearchParams(q); for (const [k, v] of Object.entries(over)) p.set(k, v); return `#/gantt?${p}`; };
    const extra = `<div><label for="fag">Agrupar por</label><select id="fag">${[["projeto", "Projeto"], ["equipe", "Equipe"], ["responsavel", "Responsável"]].map(([v, l]) => `<option value="${v}" ${v === agrupar ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="scale" role="group" aria-label="Escala"><a href="${link({ escala: "semana" })}" class="${escala === "semana" ? "on" : ""}">Semana</a><a href="${link({ escala: "mes" })}" class="${escala === "mes" ? "on" : ""}">Mês</a></div>`;
    const legend = `<div class="legend" aria-label="Legenda"><span><i class="sw eq-criacao"></i>Criação</span><span><i class="sw eq-desenvolvimento"></i>Desenvolvimento</span><span><i class="sw concluido"></i>Concluído</span><span><i class="sw atrasado"></i>Atrasado</span><span><i class="sw conflito"></i>Mesma equipe, mesmo dia de entrega</span></div>`;
    const aviso = g.conflitos.length ? `<div class="pend warning" role="note"><span class="ic">${ic("warn")}</span><div class="bd"><b>${g.conflitos.length} dia(s) com mais de uma entrega da mesma equipe</b><ul>${g.conflitos.map((c) => `<li>${esc(br(c.data))} · ${esc(EQ[c.equipe])}: ${c.itens.map((i) => `<a href="#/b/${i.id}">${esc(i.titulo)}</a>`).join(", ")}</li>`).join("")}</ul></div></div>` : "";
    app.innerHTML = filtersHtml(g.filtros, q, extra) + legend + aviso + (g.items.length ? chart(g, escala, agrupar) + mobile(g) + meses(g) : '<div class="card"><p>Nenhum briefing aprovado com esses filtros.</p></div>');
    wireFilters("gantt", q, [["equipe", "feq"], ["projeto", "fpr"], ["de", "fde"], ["ate", "fat"], ["agrupar", "fag"]]);
  }

  const groupKey = (i, agrupar) => (agrupar === "equipe" ? i.direcionamento.equipeNome || "Sem equipe" : agrupar === "responsavel" ? i.direcionamento.responsavel.nome : i.cliente || "Sem projeto");

  function chart(g, escala, agrupar) {
    const hoje = toMs(g.hoje);
    const min = Math.min(...g.items.map((i) => toMs(i.direcionamento.inicio))) - DAY, max = Math.max(...g.items.map((i) => toMs(i.direcionamento.prazo))) + 2 * DAY;
    const total = max - min, pct = (ms) => ((ms - min) / total) * 100;
    const ticks = [];
    if (escala === "mes") {
      const d = new Date(min); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1);
      ticks.push({ ms: min, label: `${MES3[new Date(min).getUTCMonth()]}/${String(new Date(min).getUTCFullYear()).slice(2)}` });
      for (let t = d.getTime(); t < max; d.setUTCMonth(d.getUTCMonth() + 1), t = d.getTime()) ticks.push({ ms: t, label: `${MES3[d.getUTCMonth()]}/${String(d.getUTCFullYear()).slice(2)}` });
    } else for (let t = min; t < max; t += 7 * DAY) ticks.push({ ms: t, label: fmtShort(t) });
    const tickHtml = (lbl) => ticks.map((t) => `<div class="g-tick" style="left:${pct(t.ms).toFixed(3)}%">${lbl ? esc(t.label) : ""}</div>`).join("");
    const todayHtml = hoje >= min && hoje <= max ? `<div class="g-today" style="left:${pct(hoje).toFixed(3)}%" title="Hoje (${esc(br(g.hoje))})"></div>` : "";
    const nPorDia = (i) => g.conflitos.find((c) => c.data === i.direcionamento.prazo && c.equipe === i.direcionamento.equipe)?.itens.length || 0;
    const groups = new Map();
    for (const i of g.items) { const k = groupKey(i, agrupar); groups.set(k, [...(groups.get(k) || []), i]); }
    const row = (i) => {
      const s = toMs(i.direcionamento.inicio), e = toMs(i.direcionamento.prazo) + DAY, n = nPorDia(i);
      const label = `${i.titulo} — ${i.direcionamento.equipeNome || "sem equipe"}, ${i.direcionamento.responsavel.nome}, ${br(i.direcionamento.inicio)} a ${br(i.direcionamento.prazo)}, ${barText(i)}${n > 1 ? `, ${n} entregas da equipe neste dia` : ""}`;
      return `<div class="g-row"><div class="g-label"><a href="#/b/${i.id}">${esc(i.titulo)}</a><div class="small">${esc(i.direcionamento.equipeNome || "Sem equipe")} · ${esc(i.direcionamento.responsavel.nome)} · <b>${esc(barText(i))}</b></div></div>
        <div class="g-track">${tickHtml(false)}${todayHtml}<a class="g-bar ${barClass(i)}${n > 1 ? " conflito" : ""}" href="#/b/${i.id}" style="left:${pct(s).toFixed(3)}%;width:${(((e - s) / total) * 100).toFixed(3)}%" title="${esc(label)}" aria-label="${esc(label)}">${i.atrasado ? ic("clock", 1) : ""}${esc(barText(i))}${n > 1 ? ` · ${n} no dia` : ""}</a></div></div>`;
    };
    return `<div class="gantt" role="region" aria-label="Gantt dos briefings"><div class="g-head"><div class="g-label">Briefing</div><div class="g-track g-ticks">${tickHtml(true)}${todayHtml}</div></div>${[...groups].map(([k, list]) => `<div class="g-group">${esc(k)}</div>${list.map(row).join("")}`).join("")}</div>`;
  }

  function mobile(g) {
    const weeks = new Map();
    for (const i of g.items) {
      const d = new Date(toMs(i.direcionamento.inicio));
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      const key = d.toISOString().slice(0, 10);
      weeks.set(key, [...(weeks.get(key) || []), i]);
    }
    return `<div class="g-mobile">${[...weeks].sort().map(([k, list]) => `<div class="g-week">Semana de ${esc(br(k))}</div>${list.map((i) => `<a class="g-item ${i.atrasado ? "atrasado" : ""}" href="#/b/${i.id}"><b>${esc(i.titulo)}</b><div class="small mute">${esc(i.direcionamento.responsavel.nome)} · ${esc(br(i.direcionamento.inicio))} → ${esc(br(i.direcionamento.prazo))}</div><div>${teamChip(i)} <span class="badge ${i.atrasado ? "critical" : ""}">${esc(barText(i))}</span>${i.conflito ? ' <span class="badge warning">Entrega no mesmo dia</span>' : ""}</div></a>`).join("")}`).join("")}</div>`;
  }

  function meses(g) {
    return g.porMes.map((m) => `<section class="card" style="margin-top:14px"><h3 style="margin-top:0">Entregas de ${esc(mesNome(m.mes))}</h3><ul class="entregas">${m.entregas.map((e) => `<li class="${e.conflito ? "conflito" : ""}"><b>${esc(br(e.prazo))}</b> <a href="#/b/${e.id}">${esc(e.titulo)}</a> <span class="small mute">${esc(e.cliente || "")}</span> ${e.equipe ? `<span class="chip eq-${esc(e.equipe)}">${esc(EQ[e.equipe])}</span>` : ""}${e.conflito ? ` <span class="badge warning">${ic("warn", 1)}mesmo dia</span>` : ""}</li>`).join("")}</ul></section>`).join("");
  }

  return { kanban, gantt };
};
