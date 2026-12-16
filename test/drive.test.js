/*
 * Testes da cópia no Google Drive (mock local): sucesso (pasta, documento e anexos por versão),
 * falha sem perder o briefing (fica "pendente"), nova tentativa pelo botão do PO e pelo agendador,
 * sem duplicar o que já subiu, nova versão após ajuste e nada de segredo em resposta ou log.
 */
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { startPortal, validAjuste, Q_ANEXO, PNG } = require("./helpers");
const { start: startDrive } = require("./mock-drive");

const PO = "patrick.ueda@indico.net.br";
const PASTA = "pasta-raiz-da-indico";
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KEY_PEM = privateKey.export({ type: "pkcs8", format: "pem" });
const conta = (tokenUrl) => JSON.stringify({ client_email: "portal@indico-test.iam.gserviceaccount.com", private_key: KEY_PEM, token_uri: tokenUrl });
const espera = async (fn, ms = 8000) => { const t = Date.now(); for (;;) { const r = await fn(); if (r) return r; if (Date.now() - t > ms) throw new Error("tempo esgotado"); await new Promise((x) => setTimeout(x, 50)); } };

async function envia(ana, json = validAjuste()) {
  const c = await ana.request("POST", "/api/briefings", { json });
  const id = c.body.id;
  const up = await ana.request("POST", `/api/briefings/${id}/anexos?pergunta=${Q_ANEXO}&name=print.png`, { raw: PNG });
  assert.equal(up.status, 201, up.text);
  assert.equal((await ana.request("POST", `/api/briefings/${id}/enviar`)).status, 200);
  return id;
}

describe("Drive configurado (mock)", () => {
  let portal, drive, po, ana;
  const driveOf = async (id) => (await po.request("GET", `/api/briefings/${id}`)).body.drive;
  before(async () => {
    drive = await startDrive({ publicKey, parentId: PASTA });
    portal = await startPortal({ env: {
      GOOGLE_SERVICE_ACCOUNT_JSON: conta(`http://localhost:${drive.port}/token`), GOOGLE_DRIVE_FOLDER_ID: PASTA,
      GOOGLE_DRIVE_API_BASE: `http://localhost:${drive.port}`, DRIVE_RETRY_INTERVAL_MS: "700",
    } });
    po = await portal.login(PO);
    ana = await portal.login("ana@indico.net.br");
  });
  after(async () => { await portal.stop(); await drive.close(); });

  test("sucesso: pasta da versão com briefing.md e anexo; token assinado aceito", async () => {
    const id = await envia(ana);
    const d = await espera(async () => { const x = await driveOf(id); return x && !x.pendente && x; });
    assert.equal(d.versoes[0].estado, "ok");
    const pasta = drive.state.folders.find((f) => /v1$/.test(f.name));
    assert.ok(pasta && pasta.parents[0] === PASTA);
    const arqs = drive.state.files.filter((f) => f.parent === pasta.id).map((f) => f.name).sort();
    assert.deepEqual(arqs, ["briefing.md", "print.png"]);
    assert.ok(drive.state.files.find((f) => f.name === "print.png").data.equals(PNG), "anexo idêntico byte a byte");
    assert.match(drive.state.files.find((f) => f.name === "briefing.md").data.toString("utf8"), /Ajuste no extrato/);
    assert.equal(drive.state.badAuth, 0);
    assert.equal((await ana.request("GET", `/api/briefings/${id}`)).body.drive, undefined, "só o PO vê o estado do Drive");
  });

  test("falha: o briefing fica salvo, marca pendente e a nova tentativa automática completa sem duplicar", async () => {
    drive.state.fail = 1000;
    const antes = drive.state.files.length;
    const id = await envia(ana, validAjuste({ titulo: "Falha no Drive" }));
    const d = await espera(async () => { const x = await driveOf(id); return x && x.versoes[0].erro && x; });
    assert.equal(d.pendente, true);
    assert.match(d.versoes[0].erro, /Drive/);
    assert.doesNotMatch(JSON.stringify(d), /segredo-no-erro/);
    const b = await po.request("GET", `/api/briefings/${id}`);
    assert.equal(b.body.estado, "aguardando_aprovacao", "briefing intacto no portal");
    assert.equal(drive.state.files.length, antes);
    drive.state.fail = 0;
    const ok = await espera(async () => { const x = await driveOf(id); return !x.pendente && x; });
    assert.ok(ok.versoes[0].tentativas >= 2);
    const nomes = drive.state.files.slice(antes).map((f) => f.name).sort();
    assert.deepEqual(nomes, ["briefing.md", "print.png"], "cada arquivo sobe uma vez só");
    assert.doesNotMatch(portal.logs(), /segredo-no-erro|BEGIN PRIVATE|token-de-teste/);
  });

  test("falha no meio: retoma do anexo, sem repetir pasta nem documento; botão do PO tenta de novo", async () => {
    const id = await envia(ana, validAjuste({ titulo: "Meio do caminho" }));
    await espera(async () => !(await driveOf(id)).pendente);
    // Segundo briefing: deixa passar pasta e documento (2 chamadas de busca/criação + upload) e quebra no anexo.
    const quase = await ana.request("POST", "/api/briefings", { json: validAjuste({ titulo: "Quebra no anexo" }) });
    const id2 = quase.body.id;
    await ana.request("POST", `/api/briefings/${id2}/anexos?pergunta=${Q_ANEXO}&name=print.png`, { raw: PNG });
    const png = () => drive.state.files.filter((f) => f.name === "print.png").length;
    const png0 = png();
    drive.state.n = 0;
    drive.state.failAfter = 3; // busca da pasta, criação da pasta e documento passam; o anexo falha
    await ana.request("POST", `/api/briefings/${id2}/enviar`);
    const d = await espera(async () => { const x = await driveOf(id2); return x && x.versoes[0].erro && x; });
    assert.equal(d.pendente, true);
    const pastas = drive.state.folders.filter((f) => /Quebra no anexo/.test(f.name)).length;
    const docs = () => drive.state.files.filter((f) => f.name === "briefing.md" && f.parent === drive.state.folders.find((x) => /Quebra no anexo/.test(x.name)).id).length;
    assert.equal(docs(), 1, "documento já subiu antes da falha");
    assert.equal(png(), png0, "o anexo deste briefing ainda não subiu");
    drive.state.failAfter = null;
    const r = await po.request("POST", `/api/po/briefings/${id2}/drive/tentar`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.drive.pendente, false);
    assert.equal(drive.state.folders.filter((f) => /Quebra no anexo/.test(f.name)).length, pastas, "pasta não duplicada");
    assert.equal(docs(), 1, "documento não repetido");
    assert.equal(png(), png0 + 1, "anexo subiu uma vez só");
    assert.equal((await ana.request("POST", `/api/po/briefings/${id2}/drive/tentar`)).status, 403);
  });

  test("nova versão após ajuste vira outra pasta (v2), com o texto corrigido", async () => {
    const id = await envia(ana, validAjuste({ titulo: "Com ajuste" }));
    await espera(async () => !(await driveOf(id)).pendente);
    const p = await po.request("POST", `/api/po/briefings/${id}/pedir-ajustes`, { json: { comentario: "Falta detalhe no motivo.", ajustes: [{ campo: "motivo", texto: "Detalhe melhor o motivo." }] } });
    assert.equal(p.status, 200, p.text);
    const cur = (await ana.request("GET", `/api/briefings/${id}`)).body.respostas;
    const put = await ana.request("PUT", `/api/briefings/${id}`, { json: { respostas: { ...cur, motivo: "Motivo reescrito com bem mais detalhe para a equipe." } } });
    assert.equal(put.status, 200, put.text);
    assert.equal((await ana.request("POST", `/api/briefings/${id}/enviar`)).status, 200);
    const d = await espera(async () => { const x = await driveOf(id); return x.versoes.length === 2 && !x.pendente && x; });
    assert.deepEqual(d.versoes.map((v) => v.versao), [1, 2]);
    const v2 = drive.state.folders.find((f) => /Com ajuste - v2$/.test(f.name));
    assert.ok(v2);
    assert.match(drive.state.files.find((f) => f.parent === v2.id && f.name === "briefing.md").data.toString("utf8"), /Motivo reescrito/);
    assert.ok(drive.state.folders.find((f) => /Com ajuste - v1$/.test(f.name)), "v1 continua no Drive");
  });
});

describe("Drive não configurado", () => {
  test("briefing é enviado normalmente e a cópia fica pendente até configurar", async () => {
    const portal = await startPortal({ env: { GOOGLE_DRIVE_FOLDER_ID: "", GOOGLE_SERVICE_ACCOUNT_JSON: "", GOOGLE_SERVICE_ACCOUNT_FILE: "" } });
    try {
      const po = await portal.login(PO), ana = await portal.login("ana@indico.net.br");
      const id = await envia(ana);
      const d = await espera(async () => { const x = (await po.request("GET", `/api/briefings/${id}`)).body.drive; return x && x.versoes[0].erro && x; });
      assert.equal(d.pendente, true);
      assert.match(d.versoes[0].erro, /não configurado/);
    } finally { await portal.stop(); }
  });
});
