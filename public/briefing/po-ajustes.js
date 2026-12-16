/*
 * Decisão do PO sobre um briefing aguardando aprovação: "Ajustes por campo" (seletor, clique numa
 * linha do documento, sugestões do Gemini), Pedir ajustes, Reprovar e a Análise do Gemini.
 * A IA só aparece quando o servidor diz que ela está ligada (me.recursos.ia). Quem decide é sempre o PO.
 */
window.PO_AJUSTES = function ({ api, esc, ic, toast, me }) {
  let AJ = []; // ajustes em edição: { campo, rotulo, texto }
  const q = (id) => document.getElementById(id);

  function html(b) {
    return `<div class="card" id="ajbox"><h2>Ajustes por campo</h2>
      <p class="small mute">Escolha um campo na lista ou clique numa linha do documento para comentar o que precisa mudar. O autor recebe o texto em cada pergunta.</p>
      <select id="ajsel" aria-label="Comentar um campo"><option value="">Comentar um campo…</option><option value="geral">Geral (sem campo)</option>${b.campos.map((c) => `<option value="${esc(c.id)}">${esc(c.l)}</option>`).join("")}</select>
      <div id="ajlist"></div>
      ${me.recursos && me.recursos.ia ? `<div class="nav" style="margin-top:8px"><button id="sug">Sugerir melhorias</button><button class="link sm" id="sugall" hidden>adicionar todas</button></div><div id="sugs"></div>` : ""}
      <label for="com">Comentário geral (opcional se houver ajustes)</label><textarea id="com" style="min-height:90px"></textarea>
      <label class="chk"><input type="checkbox" id="mail" checked> Enviar e-mail ao autor com o botão "Corrigir o briefing"</label>
      <div class="err" id="jerr"></div><div class="nav"><button class="go" id="pedir">Pedir ajustes</button></div></div>`;
  }

  function reprovarHtml() {
    return `<div class="card"><h2>Reprovar</h2><p class="small mute">Reprovar é <b>final</b>: o briefing não volta para correção. Para o autor corrigir, use "Pedir ajustes".</p>
      <label for="mot">Motivo (quem enviou vai ver)</label><textarea id="mot" style="min-height:110px" placeholder="Mínimo de 10 caracteres."></textarea>
      <div class="err" id="rerr"></div><div class="nav"><button class="danger" id="refuse">Reprovar</button></div></div>`;
  }

  function iaHtml(b) {
    if (!(me.recursos && me.recursos.ia)) return "";
    const a = b.ia && b.ia.analise;
    return `<div class="card" id="iabox"><h2>Análise do Gemini</h2><p class="small mute">O briefing só é enviado à API do Gemini quando você clica. A IA sugere; quem decide é você.</p>
      <div class="nav"><button id="analisar">${a && a.versao === b.versao ? "Refazer a análise" : "Analisar com Gemini"}</button></div>
      <div id="iaout">${a && a.versao === b.versao ? analiseHtml(a) : ""}</div></div>`;
  }
  const analiseHtml = (a) => `<div class="ai">${esc(a.texto)}</div><p class="small mute">${esc(a.modelo)}</p>`;

  const rotuloDe = (b, campo) => (campo === "geral" ? "Geral" : (b.campos.find((c) => c.id === campo) || {}).l || campo);

  function add(b, campo, texto = "") {
    const ex = AJ.find((a) => a.campo === campo && campo !== "geral");
    if (ex) { if (texto && !ex.texto) ex.texto = texto; } else AJ.push({ campo, rotulo: rotuloDe(b, campo), texto });
    draw();
    const box = document.querySelector(`#ajlist [data-i="${AJ.findIndex((a) => a.campo === campo)}"] textarea`);
    if (box) box.focus();
  }

  function draw() {
    const l = q("ajlist");
    if (!l) return;
    l.innerHTML = AJ.map((a, i) => `<div class="ajuste" data-i="${i}"><b>${esc(a.rotulo)}</b><textarea aria-label="Ajuste para ${esc(a.rotulo)}" maxlength="1000" placeholder="O que precisa mudar neste campo?">${esc(a.texto)}</textarea><button class="link sm" data-rm="${i}">remover</button></div>`).join("");
    l.querySelectorAll("textarea").forEach((t) => t.oninput = () => { AJ[+t.closest("[data-i]").dataset.i].texto = t.value; });
    l.querySelectorAll("[data-rm]").forEach((x) => x.onclick = () => { AJ.splice(+x.dataset.rm, 1); draw(); });
  }

  // `act(btn, fn, okMsg)` vem do detalhe: executa, avisa e redesenha.
  function wire(b, post, act) {
    AJ = [];
    if (!q("ajbox")) return;
    q("ajsel").onchange = (e) => { if (e.target.value) add(b, e.target.value); e.target.value = ""; };
    document.querySelectorAll(".sheet [data-campo]").forEach((el) => {
      if (el.closest("details")) return; // versões antigas não recebem ajuste
      el.classList.add("clicavel");
      el.title = "Clique para comentar este campo";
      el.onclick = () => add(b, el.dataset.campo);
    });
    if (q("sug")) q("sug").onclick = async () => {
      q("sug").disabled = true;
      try {
        const r = await api("POST", `/api/po/briefings/${b.id}/ia/sugestoes${b.ia && b.ia.sugestoes ? "?refazer=1" : ""}`);
        q("sugs").innerHTML = r.itens.length ? r.itens.map((s, i) => `<div class="sug"><b>${esc(s.rotulo)}</b><span>${esc(s.sugestao)}</span><button class="sm" data-add="${i}">Adicionar</button></div>`).join("") : '<p class="small mute">Nenhuma sugestão.</p>';
        q("sugall").hidden = !r.itens.length;
        const addOne = (s) => add(b, s.campo, s.sugestao);
        q("sugs").querySelectorAll("[data-add]").forEach((x) => x.onclick = () => addOne(r.itens[+x.dataset.add]));
        q("sugall").onclick = () => r.itens.forEach(addOne);
      } catch (e) { toast(e.message, 1); }
      q("sug").disabled = false;
    };
    q("pedir").onclick = () => {
      const comentario = q("com").value.trim();
      const ajustes = AJ.filter((a) => a.texto.trim()).map((a) => ({ campo: a.campo, texto: a.texto.trim() }));
      const err = AJ.some((a) => !a.texto.trim()) ? "Há campos selecionados sem comentário: escreva o ajuste ou remova o campo." : !comentario && !ajustes.length ? "Escreva um comentário geral ou comente pelo menos um campo." : "";
      q("jerr").innerHTML = err ? ic("x") + esc(err) : "";
      if (err) return;
      act(q("pedir"), () => post("pedir-ajustes", { comentario: comentario || undefined, ajustes, enviarEmail: q("mail").checked }), "Ajustes pedidos. O briefing voltou para o autor.");
    };
    q("refuse").onclick = () => {
      const motivo = q("mot").value.trim();
      q("rerr").innerHTML = motivo.length < 10 ? ic("x") + "Escreva o motivo (mínimo de 10 caracteres)." : "";
      if (motivo.length < 10) return;
      if (!confirm("Reprovar é final: o autor não poderá corrigir este briefing. Continuar?")) return;
      act(q("refuse"), () => post("reprovar", { motivo }), "Briefing reprovado. O autor vê o motivo.");
    };
    if (q("analisar")) q("analisar").onclick = async () => {
      q("analisar").disabled = true;
      q("iaout").innerHTML = '<p class="small mute">Analisando…</p>';
      try {
        const a = await api("POST", `/api/po/briefings/${b.id}/ia/analise${b.ia && b.ia.analise && b.ia.analise.versao === b.versao ? "?refazer=1" : ""}`);
        q("iaout").innerHTML = analiseHtml(a);
        // O "RESUMO" da análise preenche o resumo do Kanban, se o campo estiver vazio ou ainda for o automático.
        const m = /RESUMO:?\s*([\s\S]*?)\n\s*ESTÁ CLARO/i.exec(a.texto), rf = q("res");
        if (m && rf && (!rf.value.trim() || rf.value === b.resumoAuto)) rf.value = m[1].trim().slice(0, 280);
      } catch (e) { q("iaout").innerHTML = `<div class="err">${ic("x")}${esc(e.message)}</div>`; }
      q("analisar").disabled = false;
    };
  }

  return { html, reprovarHtml, iaHtml, wire };
};
