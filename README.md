# Portal de Pedidos (Yoda) e Portal do PO (briefings)

Este projeto tem dois portais no mesmo servidor:

- **Portal de Pedidos (Yoda)**, em `/`: colaboradores fazem pedidos ao Yoda sem acessar o Paperclip.
- **Portal do PO (briefings)**, em `/briefing`, `/po` e `/meus-briefings`: pessoas enviam briefings, o PO aprova, recusa e direciona, e todos acompanham o andamento (Gantt). Veja a seção [Portal do PO (briefings)](#portal-do-po-briefings).

## Como rodar

Precisa de Node 20+ (o `nodemailer` exige) e de `npm install` (instala `nodemailer`, usado só com SMTP real, e as fontes Montserrat e JetBrains Mono, copiadas para `public/fonts/files/` pelo `postinstall`).

```bash
npm install
cp .env.example .env   # preencha as 4 variáveis obrigatórias abaixo (no Windows: copy .env.example .env)
npm start              # http://localhost:3200
```

O portal **não sobe** sem estas quatro variáveis no `.env` (ou no ambiente): `PAPERCLIP_PORTAL_API_KEY`, `PORTAL_ACCESS_CODE`, `PAPERCLIP_COMPANY_ID` e `YODA_AGENT_ID`. Os IDs não ficam no repositório, então o `.env.example` os traz vazios. Com o Paperclip real, use o ID da empresa e o ID do agente Yoda (`0a11b5c5-bfe7-4ea7-9328-c765033a2bd2`). Só para testar com o mock (seção abaixo), qualquer texto serve em `PAPERCLIP_COMPANY_ID` (ex.: `mock`).

No Windows, dá para usar `INICIAR PORTAL.cmd`, que pede a chave e o código na primeira vez.

Para colaboradores fora da sua máquina, publique a porta atrás de HTTPS (proxy reverso, Cloudflare Tunnel etc.) e defina `PORTAL_PUBLIC_URL`. **Sempre que houver proxy ou tunnel na frente, defina `TRUST_PROXY` (`true` para um proxy reverso, `cloudflare` para Cloudflare Tunnel; veja a tabela abaixo)**: sem isso todos os pedidos chegam com o mesmo IP e 5 pedidos de link em 15 minutos travam o login de todo mundo, inclusive o do PO. Não ligue se o portal for acessado direto (sem proxy), pois qualquer um poderia forjar o IP pelos cabeçalhos.

Testes: `npm test`.

## Portal do PO (briefings)

### Rotas e quem acessa

| Rota | Quem | Para quê |
| --- | --- | --- |
| `/briefing` | qualquer pessoa com e-mail de domínio permitido (`ALLOWED_EMAIL_DOMAINS`, padrão `indico.net.br`) ou funcionário cadastrado | escolher o tipo, preencher e enviar um briefing; ver "Meus briefings" (`/briefing#/meus`) |
| `/po` | só o PO (e-mail igual a `PO_EMAIL`) | fila de briefings, aprovar (com equipe, datas e resumo), pedir ajustes por campo, reprovar, direcionar para um funcionário ou para o Yoda, Kanban (`/po#/kanban`), Gantt por equipe, cadastro de funcionários (`/po#/funcionarios`) |
| `/meus-briefings` | funcionários ativos | ver os briefings direcionados a si e atualizar o andamento |

- O **PO** é a pessoa cujo e-mail está em `PO_EMAIL` (padrão `patrick.ueda@indico.net.br`).
- **Funcionários** são cadastrados pelo PO em `/po#/funcionarios`. Funcionário ativo pode entrar mesmo com e-mail de outro domínio.
- Aprovar um briefing **para o Yoda** cria uma tarefa no Paperclip atribuída a ele; o andamento volta para o portal por consulta periódica (`BRIEFING_SYNC_INTERVAL_MS`).

### Indico Briefing (modelos, ajustes, Kanban e Gantt)

- **11 modelos enxutos** (Peças de criação, Nova LP ou site, Dashboard, Missão, E-mail, Campanha, Apresentação, Integração via API, Inserção de benefício, Bucket e Solicitação de ajuste), em `public/briefing/types.js`. As regras do formulário (nome e sobrenome, e-mail de quem aprova, anexo por pergunta, alertas de LGPD) ficam em `public/briefing/doc.js` e valem no navegador **e** no servidor.
- **Anexo por pergunta:** cada arquivo vai ligado a uma pergunta (`POST /api/briefings/:id/anexos?pergunta=<id>&name=...`). A planilha modelo dos campos de formulário é baixada em `/briefing/modelo-campos-formulario.xlsx`.
- **Ajustes e versões:** o PO aponta o que corrigir em cada campo (`pedir-ajustes`). O autor recebe o e-mail "Corrigir o briefing" (só com o texto do PO e o link `/briefing#/corrigir/<id>`; **nunca** as respostas), corrige e reenvia: cada reenvio é uma versão nova. **Reprovar** é separado e final. Briefings gravados como `recusado` viram `ajustes_solicitados` sozinhos (migração do banco, `versaoEsquema` 2).
- **Aprovação:** equipe (Criação ou Desenvolvimento), responsável (Yoda ou funcionário), início, entrega, data de aprovação e resumo (até 280 caracteres; vazio usa um resumo automático). As datas podem ser editadas depois (`PATCH /api/po/briefings/:id/direcionamento`).
- **Kanban** (`/po#/kanban`): A fazer, Em andamento, Aguardando aprovação do cliente, Aguardando itens, Concluído e **Atrasado** (automático: prazo vencido e não concluído; nunca é gravado). O andamento dos briefings do Yoda só vem do Paperclip.
- **Gantt por equipe** (`/po#/gantt`): filtros por equipe, projeto e período, agrupamento, aviso de duas entregas da mesma equipe no mesmo dia e entregas por mês.
- **"+ Novo projeto":** por enquanto **só o PO** cria projetos (`POST /api/briefing/projetos`); os projetos criados ficam no banco, junto com os de `config/briefing-projetos.json`.
- **Análise pelo Gemini (opcional):** com `GEMINI_API_KEY`, o PO vê "Analisar com Gemini" e "Sugerir melhorias" (resumo, lacunas e sugestões por campo, que o PO aceita com um clique). **O que é enviado e quando:** só quando o PO clica, o documento completo do briefing (respostas escritas pelo solicitante, **sem os arquivos anexos**) vai para a API do Gemini (Google), dentro de um bloco marcado como dado não confiável; briefings acima de 400 mil caracteres respondem 413. O resultado fica guardado por versão (não chama de novo sem pedir). A IA só sugere: quem decide é o PO. A chave fica só no servidor, vai em cabeçalho (nunca na URL) e nem ela, nem o prompt, nem o briefing vão para o log. Sem a chave, os botões não aparecem e as rotas respondem 503.
- **Cópia no Google Drive:** cada envio de briefing (a versão 1 e cada versão nova depois de um ajuste) é copiado para a pasta do Drive da Indico, numa subpasta `<protocolo> - <título> - v<N>` com `briefing.md` (o documento como estava no envio) e os anexos. Usa uma **conta de serviço** do Google configurada no servidor, nunca o login de cada pessoa. **Se o Drive falhar, o briefing não se perde:** ele já está gravado no portal, a versão fica "cópia no Drive pendente" (o PO vê o aviso no detalhe) e o servidor tenta de novo a cada `DRIVE_RETRY_INTERVAL_MS`, retomando do passo que falhou (sem duplicar pasta, documento nem anexo); o PO também pode clicar em "Tentar de novo agora". Sem a configuração do Drive, os briefings ficam pendentes e são copiados sozinhos quando ela for feita (o PO vê um aviso no topo da tela enquanto o Drive não estiver configurado). Briefings enviados antes desta versão também entram na fila de cópia. Se o autor apagar um anexo antes da cópia, a versão é salva sem ele e fica marcada "sem alguns anexos" (nunca "ok"). CPF e número de cartão são trocados por marcadores no `briefing.md` e no texto enviado ao Gemini.

### Como entrar (link mágico por e-mail)

Não há senha. Na tela de entrada a pessoa informa o e-mail e recebe um link que vale 15 minutos e funciona uma vez.

**Em desenvolvimento, sem SMTP:** com `SMTP_HOST` vazio o portal roda em **modo simulado**: nenhum e-mail sai e cada mensagem (link de login, avisos de aprovação etc.) é gravada em `data/outbox.jsonl`, uma por linha. Para entrar:

1. Abra `http://localhost:3200/po` (ou `/briefing`) e informe o e-mail (para o PO, o `PO_EMAIL`).
2. Abra `data/outbox.jsonl`, pegue o campo com o link `.../auth/entrar?t=...` da última linha e cole no navegador.

**Com SMTP real:** preencha `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` e `MAIL_FROM` (Google Workspace: `smtp.gmail.com`, porta 465, senha de app). `PORTAL_PUBLIC_URL` precisa ser a URL pública (HTTPS), porque entra nos links dos e-mails.

### Testar o fluxo do Yoda sem o Paperclip real

`test/mock-paperclip.js` é um Paperclip simulado (porta 3199). Em dois terminais:

```bash
node test/mock-paperclip.js                              # mock em http://localhost:3199
PAPERCLIP_URL=http://localhost:3199 npm start            # portal apontando para o mock
```

O `.env` precisa ter as 4 variáveis obrigatórias preenchidas: `PAPERCLIP_COMPANY_ID` (qualquer texto, ex.: `mock`), `YODA_AGENT_ID` (`0a11b5c5-bfe7-4ea7-9328-c765033a2bd2`), `PAPERCLIP_PORTAL_API_KEY` e `PORTAL_ACCESS_CODE` (qualquer valor serve para estes dois com o mock). (No PowerShell: `$env:PAPERCLIP_URL='http://localhost:3199'; npm start`.) Depois: entre como PO, aprove um briefing direcionado ao Yoda e confira a tarefa criada em `http://localhost:3199/__state`. `POST /__set-status` com `{id, status}` muda o status da tarefa para ver o andamento voltar ao portal.

### Variáveis do Portal do PO

Todas opcionais, definidas no `.env` (veja `.env.example`):

| Variável | Padrão | O que faz |
| --- | --- | --- |
| `PORTAL_PUBLIC_URL` | `http://localhost:PORT` | URL pública; usada nos links dos e-mails e na checagem de Origin |
| `PO_EMAIL` / `PO_NAME` | `patrick.ueda@indico.net.br` / `Patrick Ueda` | quem é o PO (único aprovador) |
| `ALLOWED_EMAIL_DOMAINS` | `indico.net.br` | domínios que podem pedir link de login (separados por vírgula) |
| `PAPERCLIP_BRIEFING_PROJECT_ID` | vazio | projeto do Paperclip onde caem as tarefas do Yoda |
| `BRIEFING_SYNC_INTERVAL_MS` | `300000` | intervalo da consulta ao Paperclip |
| `AUTH_LINK_LIMIT` | `5` | pedidos de link de login por IP (e por e-mail) a cada 15 minutos |
| `TRUST_PROXY` | desligado | `true` (ou `N`) = há 1 (ou N) proxy reverso que **acrescenta** o IP de quem conectou ao fim de `X-Forwarded-For` (nginx com `$proxy_add_x_forwarded_for`) ou que o sobrescreve; o portal usa o último IP (o N-ésimo a partir do fim), e o que vem antes é do cliente e é descartado. `CF-Connecting-IP` é ignorado nesse modo. `cloudflare` = Cloudflare Tunnel na frente: só então `CF-Connecting-IP` vale. Desligado, os cabeçalhos são ignorados |
| `BRIEFING_WRITE_LIMIT` | `120` | limite de gravações (criar/editar briefings) por IP |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | vazio / `465` | envio de e-mail; sem `SMTP_HOST`, modo simulado |
| `MAIL_NOTIFY_AUTHOR` | vazio | `true` avisa também o autor quando o briefing é aprovado ou reprovado (o e-mail de **ajustes** sai sempre) |
| `GEMINI_API_KEY` | vazio | chave da API do Gemini para a análise do briefing. **Sem a chave, a análise fica escondida** e o resto funciona. Veja "Como obter" abaixo |
| `IA_MODEL` / `IA_LIMITE_HORA` | `gemini-2.5-pro` / `20` | modelo e máximo de chamadas de IA por hora (no total) |
| `GOOGLE_SERVICE_ACCOUNT_JSON` ou `GOOGLE_SERVICE_ACCOUNT_FILE` | vazio | conta de serviço do Google para o Drive: o **conteúdo** do JSON da chave (em uma linha) ou o **caminho** do arquivo `.json` (prefira o arquivo, fora do repositório). Veja "Como obter" abaixo |
| `GOOGLE_DRIVE_FOLDER_ID` | vazio | ID da pasta do Drive onde as cópias são criadas (o trecho final da URL `https://drive.google.com/drive/folders/<ID>`) |
| `DRIVE_RETRY_INTERVAL_MS` | `300000` | de quanto em quanto tempo o servidor tenta de novo as cópias pendentes |
| `DATA_DIR` | `./data` | pasta dos dados (`requests.json`, `outbox.jsonl` etc.) |

#### Como obter as chaves novas

**`GEMINI_API_KEY`** (Gemini da Indico):
1. **Use uma chave de um projeto do Google Cloud da Indico com faturamento ativo (nível pago) ou o Vertex AI. Não use o nível gratuito do AI Studio:** nele o Google pode usar o que é enviado para melhorar seus produtos, e os briefings têm dados de clientes. No Google Cloud, ative a **Generative Language API** no projeto da Indico (com faturamento ligado) e crie uma chave de API restrita a essa API.
2. Copie a chave e copie o valor para `GEMINI_API_KEY` no `.env` do servidor.
3. Se o modelo padrão não estiver disponível na conta, defina `IA_MODEL` (ex.: `gemini-2.5-flash`).

**Google Drive (`GOOGLE_SERVICE_ACCOUNT_*` e `GOOGLE_DRIVE_FOLDER_ID`):**
1. No Google Cloud da Indico, abra o projeto e ative a **Google Drive API** (APIs e serviços > Biblioteca).
2. Em IAM e administração > Contas de serviço, crie uma conta (ex.: `portal-briefings`). Dentro dela, em Chaves > Adicionar chave > JSON, baixe o arquivo. Guarde-o **fora do repositório** e aponte `GOOGLE_SERVICE_ACCOUNT_FILE` para ele (ou cole o conteúdo em `GOOGLE_SERVICE_ACCOUNT_JSON`).
3. No Drive, use uma **pasta dentro de um Drive compartilhado** e adicione o e-mail da conta de serviço (`...@...iam.gserviceaccount.com`, está no JSON em `client_email`) como **Gerenciador de conteúdo** (ou Editor). Contas de serviço não têm cota própria no "Meu Drive", por isso a pasta precisa estar num Drive compartilhado (ou ser de uma conta com cota que a compartilhe como Editor, e então confira no primeiro envio real).
4. Copie o ID da pasta (o final da URL ao abrir a pasta) para `GOOGLE_DRIVE_FOLDER_ID`.

Nenhuma dessas credenciais fica no código, no repositório ou em comentário: o `.env` e `data/` estão no `.gitignore`.

> **Testando com várias pessoas na mesma máquina:** todas compartilham o mesmo IP, e com o padrão de 5 links a cada 15 minutos o login trava logo. No `.env` de teste use `AUTH_LINK_LIMIT=100` (e, se preciso, `BRIEFING_WRITE_LIMIT`). Em produção, mantenha os padrões.

## Portal de Pedidos (Yoda)

**O que o colaborador faz**
- Entra com um código de acesso compartilhado.
- Envia um pedido (nome, e-mail opcional, resumo, detalhes, prioridade, arquivos opcionais). O pedido vira uma tarefa no Paperclip atribuída ao Yoda.
- Em "Meus pedidos", acompanha o status e as respostas do Yoda, e pode responder e anexar mais arquivos.
- Na tela do pedido, a seção **Entregas** mostra o que foi produzido: arquivos anexados, documentos marcados como entrega e links públicos (PR, deploy etc.). Cada item tem **Baixar**; imagens e documentos markdown têm **Ver** (prévia). Quando o pedido está **Concluído**, a seção fica em destaque. Sem nada ainda, aparece "Ainda não há entregas".

- **Perguntas dos agentes:** quando um agente pergunta algo na tarefa do pedido (ou numa subtarefa aberta dela), a lista de pedidos mostra o selo **Esperando sua resposta** e a tela do pedido mostra a pergunta com o formulário.
  - Pergunta com resolvedor aberto: o colaborador preenche o formulário (ou aceita/recusa, com motivo quando exigido) e o portal registra a resposta no cartão com a chave do portal. O agente responsável continua sozinho.
  - Pergunta `human_only` (ou dirigida a uma pessoa): o Paperclip não aceita resposta de agente. O portal envia a resposta como comentário na tarefa ("Resposta de <nome> pelo portal: ..."), o que acorda o responsável. O cartão fica aberto no Paperclip para o dono conferir; no portal ela aparece como "Você respondeu" e deixa de contar como pendente.
  - Cartões de ação de ferramenta e perguntas dirigidas a outro agente não aparecem no portal.

**Segurança**
- Perguntas: o navegador só envia IDs e respostas; o servidor relê o cartão, confere que pertence ao pedido, decide o modo (direto ou comentário) e valida a resposta contra as opções do cartão.
- A chave do Paperclip fica só no servidor; o navegador nunca a vê.
- Cada pedido tem um token privado; cada pessoa só vê os pedidos (e as entregas) que enviou daquele navegador.
- O portal só cria tarefas para o Yoda e só lê/comenta/anexa nas tarefas que ele mesmo criou.
- Entregas: só IDs validados (UUID ou chave de documento) chegam ao Paperclip, e todo arquivo é conferido contra a lista da própria tarefa. Downloads saem com `Content-Disposition: attachment` seguro, `X-Content-Type-Options: nosniff` e CSP `sandbox`. HTML e SVG nunca são exibidos: só imagens PNG/JPEG/GIF/WebP aparecem na prévia, e markdown é mostrado como texto escapado.
- Envio de arquivos: até 10 MB por arquivo, 20 por pedido; tipos aceitos: png, jpg, gif, webp, pdf, txt, md, csv, json, docx, xlsx, pptx, zip. O tipo é decidido pela extensão no servidor e conferido pelo começo do arquivo.
- Limite de 20 envios a cada 10 minutos por IP.

### Qual chave usar

Use uma chave de **um agente que não seja o Yoda** (por exemplo, um agente "Portal de Pedidos" que nunca executa).
Se a chave for do próprio Yoda, as respostas dos colaboradores aparecem como se o Yoda tivesse escrito, e ele não é avisado delas.
Crie a chave em Paperclip → agente → API keys (ou `POST /api/agents/:agentId/keys`).

### Rotas da API (portal de pedidos)

- `GET /api/requests/:id/entregas?token=` lista as entregas (anexos, documentos de entrega, links https públicos).
- `GET /api/requests/:id/entregas/file/:anexoId?token=[&download=1]` e `.../entregas/doc/:chave?token=` baixam ou mostram um item.
- `POST /api/requests/:id/anexos?token=&name=arquivo.ext` (corpo = bytes) anexa um arquivo ao pedido.
- `GET /api/requests/:id/perguntas?token=` lista as perguntas pendentes; `POST /api/requests/:id/perguntas/:perguntaId/responder?token=` responde (corpo: `{answers}` ou `{decision, reason, selectedOptionIds}` ou `{message}`).
- Todas exigem o cabeçalho `X-Portal-Code`, como as demais rotas.

## Arquivos
- `server.js`: servidor e ponte com a API do Paperclip
- `entregas.js`: listagem, download e envio de arquivos
- `perguntas.js`: perguntas dos agentes (listar e responder)
- `lib/`: Portal do PO (login, briefings, Kanban/Gantt em `agenda.js`, projetos, IA (Gemini) em `ia.js`, cópia no Drive em `drive.js`, integração com o Yoda, e-mails)
- `scripts/copy-fonts.js`: copia as fontes de `node_modules` para `public/fonts/files/` (roda no `npm install`)
- `test/mock-paperclip.js`: Paperclip simulado (porta 3199) com 3 cartões de exemplo; rode o portal com `PAPERCLIP_URL=http://localhost:3199`
- `public/index.html`: a página do portal de pedidos; `public/briefing.html`, `po.html`, `meus-briefings.html`: Portal do PO
- `data/requests.json`: vínculo pedido ↔ token e arquivos enviados (criado automaticamente, não versionar)

## Pontos em aberto

- **Convenção do que o colaborador vê em Entregas:** (1) todos os anexos da tarefa; (2) só documentos cuja chave começa com `entrega` ou `deliverable` (ex.: `entrega-final`); (3) só work products com URL `https` pública (sem localhost, IP interno ou credenciais na URL). Plano e notas internas (qualquer outra chave) ficam ocultos, inclusive no download direto. O time deve nomear a chave do documento assim quando quiser entregá-lo.
- Downloads pelo portal são limitados a 50 MB por arquivo.
