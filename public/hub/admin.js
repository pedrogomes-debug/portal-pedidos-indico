/*
 * Administração do Indico Hub (/admin): convidar pessoas, definir papel (admin ou usuário),
 * ferramentas liberadas e equipe, desativar/reativar e reenviar convite.
 * Todas as regras (último admin, não desativar a si mesmo, e-mail repetido) são do servidor;
 * a tela só mostra a mensagem que ele devolve.
 */
(async function () {
  const { esc, ic, api, toast, renderBar, brTime, toLogin } = HUB;
  const app = document.getElementById("app");
  const EQUIPES = [["", "Sem equipe"], ...Object.entries(window.HUB_EQUIPES || {})]; // lista vem de /equipes.js (lib/equipes.js)
  let me;
  try { me = await api("GET", "/api/auth/eu"); } catch (e) { if (e.status === 401) return toLogin(); app.innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
  renderBar(me);
  if (!me.admin) {
    app.innerHTML = `<div class="hero"><div><h1>Administração</h1></div></div><div class="card"><p>Esta área é só para administradores do Hub.</p><a class="btn" href="/">Voltar ao início</a></div>`;
    return;
  }
  document.title = "Administração · Indico Hub";

  let data = { items: [], ferramentas: [] };
  let filtro = "";

  const eqOpts = (v) => EQUIPES.map(([k, l]) => `<option value="${k}" ${k === v ? "selected" : ""}>${l}</option>`).join("");
  const chk = (prefix, sel) => data.ferramentas.map((f) => `<label><input type="checkbox" name="${prefix}" value="${f.id}" ${sel.includes(f.id) ? "checked" : ""}> ${esc(f.nome)}</label>`).join("");
  const checked = (root, name) => [...root.querySelectorAll(`input[name="${name}"]:checked`)].map((i) => i.value);

  function situacao(u) {
    if (!u.ativo) return '<span class="badge">Desativado</span>';
    if (u.senhaDefinida) return `<span class="badge ok">${ic("ok", 1)}Senha criada</span>${u.ultimoAcessoEm ? `<div class="small mute">último acesso ${esc(brTime(u.ultimoAcessoEm))}</div>` : ""}`;
    if (u.convite && u.convite.erro) return `<span class="badge critical">${ic("x", 1)}Convite não enviado</span><div class="small mute">${esc(u.convite.erro)}</div>`;
    if (u.convite && u.convite.enviadoEm) {
      const vencido = u.convite.expiraEm && new Date(u.convite.expiraEm) < new Date();
      return `<span class="badge ${vencido ? "critical" : "warning"}">${ic("clock", 1)}${vencido ? "Convite vencido" : "Convite enviado"}</span><div class="small mute">${esc(brTime(u.convite.enviadoEm))}</div>`;
    }
    if (u.convite && u.convite.linkGeradoEm) {
      const vencido = u.convite.expiraEm && new Date(u.convite.expiraEm) < new Date();
      return `<span class="badge ${vencido ? "critical" : "warning"}">${ic("clock", 1)}${vencido ? "Link vencido" : "Link de convite gerado"}</span><div class="small mute">${esc(brTime(u.convite.linkGeradoEm))}</div>`;
    }
    return '<span class="badge warning">Sem convite</span>';
  }

  // Caixa com o link gerado (aparece uma vez, logo abaixo da linha da pessoa).
  function caixaLink(tr, r) {
    tr.parentNode.querySelectorAll("tr.linkrow").forEach((x) => x.remove());
    const row = document.createElement("tr"); row.className = "linkrow";
    const horas = Math.max(1, Math.round((new Date(r.expiraEm) - Date.now()) / 36e5));
    const validade = horas >= 48 ? `${Math.round(horas / 24)} dias` : `${horas} hora${horas > 1 ? "s" : ""}`;
    row.innerHTML = `<td colspan="6"><div class="linkbox"><b>${r.tipo === "convite" ? "Link de convite" : "Link para redefinir a senha"} de ${esc(r.usuario.nome)}</b>
      <div class="small mute">Vale ${validade}, serve uma vez só e não será mostrado de novo. Qualquer link anterior enviado por e-mail deixou de valer. Mande por um canal em que você tenha certeza de que é a própria pessoa.</div>
      <div class="linkline"><input readonly value="${esc(r.link)}" aria-label="Link"><button class="btn go" type="button">Copiar</button><button class="btn" type="button" data-close>Fechar</button></div></div></td>`;
    const inp = row.querySelector("input"); const cp = row.querySelector(".go");
    cp.onclick = async () => { try { await navigator.clipboard.writeText(r.link); toast("Link copiado."); } catch { inp.select(); toast("Selecione e copie o link.", 1); } };
    row.querySelector("[data-close]").onclick = () => row.remove();
    tr.after(row); inp.focus(); inp.select();
  }

  function row(u) {
    const self = u.id === me.id;
    return `<tr data-id="${u.id}" class="${u.ativo ? "" : "off"}">
      <td><div class="nm">${esc(u.nome)}${self ? '<span class="me-tag">você</span>' : ""}</div><div class="em">${esc(u.email)}</div></td>
      <td><select data-f="papel" ${self ? "disabled" : ""}><option value="usuario" ${u.papel === "usuario" ? "selected" : ""}>Usuário</option><option value="admin" ${u.papel === "admin" ? "selected" : ""}>Admin</option></select></td>
      <td><div class="chk">${chk(`t-${u.id}`, u.ferramentas)}</div></td>
      <td><select data-f="equipe">${eqOpts(u.equipe)}</select></td>
      <td>${situacao(u)}</td>
      <td><div class="acts"><button class="btn go" data-save="${u.id}" disabled>Salvar</button>
        ${!u.senhaDefinida && u.ativo ? `<button class="btn" data-invite="${u.id}">${u.convite && u.convite.enviadoEm ? "Reenviar convite" : "Enviar convite"}</button>` : ""}
        ${u.ativo ? `<button class="btn" data-link="${u.id}" title="Gera o link e mostra aqui, para você passar à pessoa quando o e-mail não chega">${u.senhaDefinida ? "Gerar link de redefinição" : "Gerar link de convite"}</button>` : ""}
        ${self ? "" : `<button class="btn" data-toggle="${u.id}">${u.ativo ? "Desativar" : "Reativar"}</button>`}</div></td></tr>`;
  }

  function render() {
    const q = filtro.trim().toLowerCase();
    const items = data.items.filter((u) => !q || u.nome.toLowerCase().includes(q) || u.email.toLowerCase().includes(q));
    const ativos = data.items.filter((u) => u.ativo).length;
    app.innerHTML = `<div class="hero"><div><h1>Administração</h1><p>${data.items.length} pessoa(s), ${ativos} ativa(s). Cada pessoa vê no lobby só as ferramentas marcadas aqui.</p></div></div>
      <div class="card"><h2 style="margin-top:0">Convidar pessoa</h2><p class="small mute">A pessoa recebe um e-mail do Indico Hub com um link para criar a senha (vale 7 dias).</p>
        <div class="admin-grid"><div><label for="n-nome">Nome</label><input id="n-nome" maxlength="120" autocomplete="off"></div><div><label for="n-email">E-mail</label><input id="n-email" type="email" autocomplete="off" placeholder="nome@indico.net.br"></div>
        <div><label for="n-papel">Papel</label><select id="n-papel"><option value="usuario">Usuário</option><option value="admin">Admin</option></select></div><div><label for="n-eq">Equipe</label><select id="n-eq">${eqOpts("")}</select></div></div>
        <label>Ferramentas liberadas</label><div class="chk" id="n-tools">${chk("n-tools", ["briefing", "pedidos"])}</div>
        <div class="err" id="n-err" style="margin-top:10px"></div><div class="nav" style="margin-top:14px"><button class="go" id="n-go">Convidar</button></div></div>
      <div class="sec"><h2>Pessoas e acessos</h2></div>
      <div class="filterbar"><input id="busca" placeholder="Buscar por nome ou e-mail" value="${esc(filtro)}" aria-label="Buscar"></div>
      <div class="tablewrap"><table class="people"><thead><tr><th>Pessoa</th><th>Papel</th><th>Ferramentas</th><th>Equipe</th><th>Situação</th><th></th></tr></thead>
      <tbody>${items.map(row).join("") || '<tr><td colspan="6" class="mute" style="padding:18px">Ninguém encontrado.</td></tr>'}</tbody></table></div>`;

    const busca = document.getElementById("busca");
    busca.oninput = () => { filtro = busca.value; render(); busca.focus(); busca.setSelectionRange(busca.value.length, busca.value.length); };

    document.getElementById("n-go").onclick = async () => {
      const b = document.getElementById("n-go"); const err = document.getElementById("n-err");
      err.textContent = ""; b.disabled = true;
      try {
        const u = await api("POST", "/api/admin/usuarios", { nome: document.getElementById("n-nome").value, email: document.getElementById("n-email").value, papel: document.getElementById("n-papel").value, equipe: document.getElementById("n-eq").value, ferramentas: checked(document.getElementById("n-tools"), "n-tools") });
        toast(u.convite && u.convite.enviadoEm ? `Convite enviado para ${u.email}.` : `Pessoa criada, mas o convite não foi enviado: ${(u.convite && u.convite.erro) || "verifique o e-mail configurado"}.`, !(u.convite && u.convite.enviadoEm));
        await reload();
      } catch (e) { err.innerHTML = ic("x") + esc(e.message); b.disabled = false; }
    };

    app.querySelectorAll("tr[data-id]").forEach((tr) => {
      const id = tr.dataset.id;
      const save = tr.querySelector("[data-save]");
      tr.querySelectorAll("select, input[type=checkbox]").forEach((i) => i.addEventListener("change", () => { save.disabled = false; }));
      save.onclick = async () => {
        save.disabled = true;
        const body = { ferramentas: checked(tr, `t-${id}`), equipe: tr.querySelector('[data-f="equipe"]').value };
        const papel = tr.querySelector('[data-f="papel"]');
        if (!papel.disabled) body.papel = papel.value;
        try { await api("PATCH", `/api/admin/usuarios/${id}`, body); toast("Acessos atualizados."); await reload(); }
        catch (e) { toast(e.message, 1); save.disabled = false; }
      };
      const inv = tr.querySelector("[data-invite]");
      if (inv) inv.onclick = async () => {
        inv.disabled = true;
        try { const r = await api("POST", `/api/admin/usuarios/${id}/convite`); toast(r.enviado ? `Convite enviado para ${r.email}.` : `Convite não enviado: ${(r.convite && r.convite.erro) || "falha no envio"}.`, !r.enviado); await reload(); }
        catch (e) { toast(e.message, 1); inv.disabled = false; }
      };
      const lnk = tr.querySelector("[data-link]");
      if (lnk) lnk.onclick = async () => {
        lnk.disabled = true;
        try { const r = await api("POST", `/api/admin/usuarios/${id}/link`); caixaLink(tr, r); }
        catch (e) { toast(e.message, 1); }
        finally { lnk.disabled = false; }
      };
      const tog = tr.querySelector("[data-toggle]");
      if (tog) tog.onclick = async () => {
        const u = data.items.find((x) => x.id === id);
        if (u.ativo && !confirm(`Desativar ${u.nome}? A pessoa perde o acesso ao Hub na hora (pode ser reativada depois).`)) return;
        tog.disabled = true;
        try { await api("PATCH", `/api/admin/usuarios/${id}`, { ativo: !u.ativo }); toast(u.ativo ? "Pessoa desativada." : "Pessoa reativada."); await reload(); }
        catch (e) { toast(e.message, 1); tog.disabled = false; }
      };
    });
  }

  async function reload() {
    try { data = await api("GET", "/api/admin/usuarios"); } catch (e) { if (e.status === 401) return toLogin(); app.innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
    render();
  }
  await reload();
})();
