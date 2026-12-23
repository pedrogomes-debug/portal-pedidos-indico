# Indico Hub

O **Indico Hub** é a porta de entrada das ferramentas internas da Indico. Todo mundo da Indico entra com e-mail e senha; no **lobby** a pessoa escolhe a ferramenta que quer usar e acompanha as **demandas atribuídas a ela**. Na **área de administração**, o admin convida as pessoas e define o **nível de acesso** de cada uma (quais ferramentas ela pode usar).

Ferramentas hoje:

| Ferramenta | Rota | O que é |
| --- | --- | --- |
| **Indico Briefing** | `/briefing` | preencher e enviar briefings, ver "Meus briefings", corrigir quando o PO pede ajustes |
| **Pedidos ao Yoda** | `/pedidos` | fazer pedidos ao Yoda (viram tarefas no Paperclip), acompanhar respostas, entregas e perguntas |
| **Portal do PO** | `/po` | fila de briefings, aprovar, pedir ajustes, reprovar, direcionar, Kanban e Gantt |

Além delas, todo mundo tem **Minhas demandas** (`/meus-briefings`): os briefings direcionados à pessoa pelo PO, com o andamento que ela mesma atualiza. O lobby (`/`) resume tudo isso: ferramentas liberadas, demandas atribuídas, briefings enviados, pedidos ao Yoda e, para quem é PO, a fila.

## Como rodar

Precisa de Node 20+ e de `npm install` (instala `nodemailer`, usado só com SMTP, e as fontes Montserrat e JetBrains Mono, copiadas para `public/fonts/files/` pelo `postinstall`).

```bash
npm install
cp .env.example .env   # no Windows: copy .env.example .env
npm start              # http://localhost:3200
```

O Hub **não sobe** sem `PAPERCLIP_PORTAL_API_KEY`, `PAPERCLIP_COMPANY_ID` e `YODA_AGENT_ID` no `.env`. Para o primeiro acesso, preencha também `HUB_ADMIN_EMAIL` (o seu e-mail): na subida essa pessoa é criada como **admin** e recebe o **convite** para criar a senha. Sem canal de e-mail configurado, o link do convite é impresso no console do servidor (e gravado em `data/outbox.jsonl`).

No Windows, `INICIAR PORTAL.cmd` pede a chave do Paperclip e o e-mail do admin na primeira vez e cria o `.env`.

Para pessoas fora da sua máquina, publique a porta atrás de HTTPS (proxy reverso, Cloudflare Tunnel etc.) e defina `PORTAL_PUBLIC_URL`. **Sempre que houver proxy ou tunnel na frente, defina `TRUST_PROXY`** (`true` para um proxy reverso, `cloudflare` para Cloudflare Tunnel): sem isso todos chegam com o mesmo IP e o limite de tentativas de login trava todo mundo de uma vez. Não ligue se o Hub for acessado direto, pois qualquer um poderia forjar o IP pelos cabeçalhos.

Testes: `npm test`.

## Entrar, convidar e dar acesso

**Convite e senha.** Ninguém se cadastra sozinho: o admin convida em `/admin` (nome, e-mail, papel, equipe e ferramentas). A pessoa recebe um e-mail com um link `/convite?t=...` que vale 7 dias e funciona uma vez; nele ela cria a senha (8+ caracteres, com letras e números) e já entra. Quem esqueceu a senha usa `/esqueci`: recebe um link `/redefinir?t=...` de 1 hora (se ainda não tinha criado a senha, recebe o convite de novo). A resposta de `/esqueci` é a mesma para qualquer e-mail, para não revelar quem tem conta.

**Sessão.** Cookie `hub_sess` (HttpOnly, SameSite=Lax, Secure em HTTPS), 7 dias. Senhas ficam como hash scrypt; tokens de convite/redefinição e sessões ficam como hash SHA-256. Toda escrita confere o `Origin` (CSRF). Tentativas de login são limitadas por IP e por IP+e-mail (`AUTH_LIMIT`).

**Níveis de acesso.** Cada pessoa tem um **papel** (`admin` ou `usuario`) e uma lista de **ferramentas** (`briefing`, `pedidos`, `po`). A ferramenta libera a rota e a API correspondente; sem ela a pessoa vê "Sem acesso a esta ferramenta" e a API responde 403. Mudanças valem na hora, sem novo login. O papel `admin` libera `/admin` e `/api/admin/*`. Regras: o admin não muda o próprio papel nem se desativa, e o último admin ativo não pode ser rebaixado nem desativado. Desativar uma pessoa derruba as sessões dela na hora; ela continua aparecendo nos briefings antigos que recebeu.

**Administração (`/admin`).** Lista de pessoas com situação (convite pendente, ativa, desativada), edição de nome, e-mail, papel, equipe e ferramentas, reenvio de convite e desativar/reativar. API: `GET/POST /api/admin/usuarios`, `PATCH /api/admin/usuarios/:id`, `POST /api/admin/usuarios/:id/convite`, `GET /api/admin/ferramentas`.

**Quem é o PO.** O PO é simplesmente quem tem a ferramenta `po`. `PO_EMAIL`/`PO_NAME` no `.env` só criam e convidam essa pessoa já com a ferramenta na subida; o admin pode dar a ferramenta a qualquer pessoa em `/admin`.

**Migração do portal anterior.** Os "funcionários" cadastrados pelo PO viram usuários do Hub (mesmo id, com a ferramenta `briefing`, sem senha); os briefings direcionados a eles continuam apontando para a pessoa certa. O admin reenvia o convite em `/admin` e cada um cria a senha. Links mágicos e sessões antigas são descartados (`versaoEsquema` 4). Os pedidos ao Yoda feitos antes continuam acessíveis pelo token guardado no navegador de quem os fez.

## E-mail: disparador Indico

Todos os e-mails do Hub (convite, redefinição de senha, avisos de briefing aprovado, ajustes, direcionamento) saem pelo **disparador Indico**, a API de e-mail da Indico em `campanhas.indico.net.br` (a mesma conectada no Paperclip; contrato registrado na IND-43). Configure no `.env`:

| Variável | O que faz |
| --- | --- |
| `DISPARADOR_API_KEY` | chave da API; fica só no servidor e nunca vai para o log |
| `DISPARADOR_FROM` | remetente, obrigatório na API (ex.: `Indico Hub <hub@indico.net.br>`) |
| `DISPARADOR_URL` | endpoint; padrão `https://campanhas.indico.net.br/v1/messages` |
| `DISPARADOR_AUTH` | como a chave vai: `bearer` (padrão, `Authorization: Bearer <chave>`), `x-api-key` ou o nome de outro cabeçalho |
| `DISPARADOR_TIMEOUT_MS` | tempo máximo da chamada (padrão 10000) |

O Hub envia `POST` com o corpo `{ "channel": "email", "to", "from", "subject", "html" }` e considera enviado qualquer resposta 2xx. Se a API mudar, ajuste só a função `buildRequest` em `lib/disparador.js` (é o único lugar que conhece o formato). Para testar sem mandar e-mail de verdade: `node test/mock-disparador.js` (porta 3198, grava tudo que recebe em `/__state`) e `DISPARADOR_URL=http://localhost:3198/send`.

Ordem dos canais: disparador configurado > SMTP (`SMTP_*`) > **modo simulado** (nada sai; cada mensagem vai para `data/outbox.jsonl`, e links de convite também aparecem no console). Falha de envio nunca perde a ação: o convite fica marcado com o erro em `/admin` (botão Reenviar) e a aprovação de briefing fica com o erro para o PO reenviar.

## Variáveis

Todas no `.env` (veja `.env.example`):

| Variável | Padrão | O que faz |
| --- | --- | --- |
| `HUB_ADMIN_EMAIL` / `HUB_ADMIN_NAME` | vazio | admin criado e convidado na primeira subida |
| `PORTAL_PUBLIC_URL` | `http://localhost:PORT` | URL pública; links dos e-mails e checagem de Origin |
| `PO_EMAIL` / `PO_NAME` | vazio | pessoa criada com a ferramenta `po` na subida (opcional) |
| `AUTH_LIMIT` | `10` | tentativas de login / "esqueci a senha" por IP e por IP+e-mail a cada 15 minutos |
| `TRUST_PROXY` | desligado | `true` (ou `N`) = há 1 (ou N) proxy reverso que acrescenta o IP real ao fim de `X-Forwarded-For`; `cloudflare` = Cloudflare Tunnel (`CF-Connecting-IP`). Desligado, os cabeçalhos são ignorados |
| `DISPARADOR_*` | vazio | disparador Indico (tabela acima) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | vazio / `465` | SMTP, usado só sem disparador |
| `MAIL_NOTIFY_AUTHOR` | vazio | `true` avisa também o autor quando o briefing é aprovado ou reprovado (o e-mail de **ajustes** sai sempre) |
| `PAPERCLIP_URL`, `PAPERCLIP_PORTAL_API_KEY`, `PAPERCLIP_COMPANY_ID`, `YODA_AGENT_ID` | `http://localhost:3100` / vazio | Paperclip; use a chave de um agente que **não** seja o Yoda (ex.: "Portal de Pedidos"), senão as respostas das pessoas aparecem como se fossem dele |
| `PAPERCLIP_BOARD_API_KEY` | vazio | chave de board (de pessoa) do Paperclip, usada nos comentários e nas respostas aos cards do Yoda, que o Paperclip não aceita de chave de agente sem uma "run" ativa. Crie com `POST /api/board-api-keys` (`{name, companyId, expiresAt}`) logado no Paperclip |
| `PAPERCLIP_PROJECT_ID` / `PAPERCLIP_BRIEFING_PROJECT_ID` | vazio | projetos onde caem os pedidos ao Yoda e as tarefas dos briefings |
| `BRIEFING_SYNC_INTERVAL_MS` | `300000` | intervalo da consulta ao Paperclip para o andamento dos briefings do Yoda |
| `BRIEFING_WRITE_LIMIT` | `120` | gravações (criar/editar briefings) por IP |
| `GEMINI_API_KEY`, `IA_MODEL`, `IA_LIMITE_HORA` | vazio / `gemini-2.5-pro` / `20` | análise do briefing pelo Gemini (só o PO; escondida sem a chave). Use um projeto do Google Cloud da Indico com faturamento (não o nível gratuito do AI Studio) |
| `GOOGLE_SERVICE_ACCOUNT_JSON` ou `_FILE`, `GOOGLE_DRIVE_FOLDER_ID`, `DRIVE_RETRY_INTERVAL_MS` | vazio / `300000` | cópia dos briefings no Drive por conta de serviço, numa pasta de Drive compartilhado onde a conta é Gerenciador de conteúdo |
| `DATA_DIR` | `./data` | pasta dos dados (`briefings.json`, `requests.json`, `outbox.jsonl`) |

Nenhuma credencial fica no código ou no repositório: `.env` e `data/` estão no `.gitignore`.

## Subir no Google Cloud (Cloud Run)

```
gcloud auth login
node scripts/deploy-gcp.js --projeto <id-do-projeto>
```

O script (`scripts/deploy-gcp.js`) liga as APIs, cria o bucket `<projeto>-indico-hub-dados`, manda as chaves do `.env` (`PAPERCLIP_PORTAL_API_KEY`, `DISPARADOR_API_KEY`, `GEMINI_API_KEY`, `SMTP_PASS`, `GOOGLE_SERVICE_ACCOUNT_JSON`) para o Secret Manager, as outras variáveis para o serviço, e roda `gcloud run deploy --source .` (o Cloud Build monta a imagem do `Dockerfile`; não precisa de Docker na máquina). Opções: `--regiao` (padrão `us-east1`), `--servico`, `--bucket` (só importa no primeiro deploy: depois o script continua com o bucket que o serviço já monta), `--env` (outro arquivo no lugar do `.env`), `--url` (domínio próprio) e `--simular` (só mostra os comandos).

Como funciona lá:

- **Dados em arquivo, bucket montado.** O bucket é montado em `/dados` e vira o `DATA_DIR`: usuários, briefings, pedidos, anexos e outbox ficam nele e sobrevivem a novas versões. Por isso o serviço roda com **1 instância fixa** (`--min-instances 1 --max-instances 1`) e CPU sempre ligada: duas instâncias escrevendo no mesmo arquivo se atropelariam, e as sincronizações em segundo plano (Paperclip, Drive) precisam rodar sem requisição.
- **URL pública.** Se `PORTAL_PUBLIC_URL` não estiver no `.env`, o script usa a URL estável do Cloud Run, `https://indico-hub-<número do projeto>.<região>.run.app`, já no primeiro deploy. Só essa URL passa na checagem de Origin (o Cloud Run também responde numa URL `*-xx.a.run.app`, mas nela o login dá "Origem não permitida"). Com domínio próprio, escreva `PORTAL_PUBLIC_URL=https://hub.indico.net.br` no `.env` (ou rode com `--url`).
- **Domínio próprio (`hub.indico.net.br`).** Usa o mapeamento de domínio do próprio Cloud Run (gratuito; por isso o Hub roda em `us-east1`, uma das regiões em que ele existe; em São Paulo não há). Quem cria o mapeamento precisa ser dono verificado de `indico.net.br` no Search Console (quem já é dono pode adicionar outra pessoa lá, sem mexer no DNS). Depois: `gcloud beta run domain-mappings create --service indico-hub --domain hub.indico.net.br --region us-east1`, e no DNS de `indico.net.br` um **CNAME** `hub` → `ghs.googlehosted.com.` (igual ao de `campanhas.indico.net.br`, que já é um mapeamento do Cloud Run neste projeto). O certificado é emitido sozinho em até 1 h. Feito em 21/12/2026 (mapeamento criado por leonardo.gandilio@indico.net.br); mantenha `PORTAL_PUBLIC_URL=https://hub.indico.net.br` no `.env` usado no deploy, senão a próxima versão volta para a URL do run.app e o login no domínio dá "Origem não permitida".
- **`TRUST_PROXY=true`** é definido pelo script: o Cloud Run acrescenta o IP real ao fim de `X-Forwarded-For`.
- **Atualizar:** rode o mesmo comando de novo. Para trocar uma chave, mude no `.env` e rode de novo (vira uma nova versão do segredo).
- **Segredo que já existe no projeto:** escreva `VARIAVEL=secret:<nome-do-segredo>` no `.env` (ex.: `PAPERCLIP_PORTAL_API_KEY=secret:portal-paperclip-api-key`). O script liga a variável a esse segredo e dá acesso à conta de serviço; o valor nunca passa pela sua máquina.
- **Logs:** `gcloud run services logs read indico-hub --region us-east1`. O link do convite do admin aparece lá enquanto o disparador não estiver configurado.
- **Hoje** o Hub roda no projeto `stg-jsl-reverso` (o único com faturamento disponível em 18/12/2026), região `us-east1` (migrado de São Paulo em 21/12/2026 por causa do domínio), bucket `stg-jsl-reverso-indico-hub-dados-use1`, endereço https://hub.indico.net.br. O projeto `indico-hub-prod` já existe na organização indico.net.br; quando ele tiver faturamento, rode o script com `--projeto indico-hub-prod` e copie o bucket de dados.

## Indico Briefing e Portal do PO

- **11 modelos** (Peças de criação, Nova LP ou site, Dashboard, Missão, E-mail, Campanha, Apresentação, Integração via API, Inserção de benefício, Bucket e Solicitação de ajuste) em `public/briefing/types.js`; as regras do formulário (`public/briefing/doc.js`) valem no navegador e no servidor. Anexo por pergunta (`POST /api/briefings/:id/anexos?pergunta=<id>&name=...`).
- **Ajustes e versões:** o PO aponta o que corrigir por campo; o autor recebe "Corrigir o briefing" e reenvia (cada reenvio é uma versão). **Reprovar** é separado e final.
- **Aprovação:** equipe (Criação, Desenvolvimento, Customer Success, Infraestrutura ou Dados; a lista é `lib/equipes.js`), responsável (Yoda ou uma pessoa do Hub), início, entrega e resumo. Para o Yoda, cria uma tarefa no Paperclip e o andamento volta por consulta periódica. Para uma pessoa, ela recebe o e-mail e a demanda aparece no lobby e em `/meus-briefings`.
- **Kanban** (`/po#/kanban`) e **Gantt por equipe** (`/po#/gantt`). "Pessoas" (`/po#/funcionarios`) só lista; o cadastro é em `/admin`.
- **Análise pelo Gemini** (opcional, só quando o PO clica; o documento vai dentro de um bloco marcado como dado não confiável; resultado guardado por versão) e **cópia no Google Drive** (subpasta `<protocolo> - <título> - v<N>` com `briefing.md` e anexos; falhas ficam pendentes e são retomadas sem duplicar). CPF e cartão são redigidos no `briefing.md` e no texto enviado ao Gemini.

## Pedidos ao Yoda

- A pessoa (com a ferramenta `pedidos`) envia um pedido (resumo, detalhes, prioridade, arquivos); o nome e o e-mail vêm da sessão. O pedido vira uma tarefa no Paperclip atribuída ao Yoda.
- Em "Meus pedidos" acompanha status, respostas, **Entregas** (anexos, documentos cuja chave começa com `entrega`/`deliverable`, links `https` públicos) e **perguntas dos agentes** (responde pelo portal).
- Cada pedido é de quem o criou: entra pela sessão dona ou pelo token privado (`?token=`), e `GET /api/requests/meus` lista os da pessoa logada. Arquivos: até 10 MB cada, 20 por pedido, tipos conferidos pela extensão e pelo começo do arquivo.
- Testar sem o Paperclip real: `node test/mock-paperclip.js` (porta 3199) e `PAPERCLIP_URL=http://localhost:3199 npm start`; `http://localhost:3199/__state` mostra as tarefas criadas.

## Arquivos

- `server.js`: servidor, configuração, páginas e Pedidos ao Yoda (ponte com o Paperclip); `entregas.js` e `perguntas.js`: entregas e perguntas dos pedidos
- `lib/hub.js`: login, convite, redefinição de senha e painel do lobby; `lib/usuarios.js`: administração de pessoas e convites; `lib/auth.js`: sessão, ferramentas, CSRF e limites; `lib/senha.js`: hash de senha; `lib/ferramentas.js`: catálogo de ferramentas
- `lib/mailer.js` + `lib/disparador.js` + `lib/emails.js`: canais e textos dos e-mails
- `lib/briefings.js`, `agenda.js`, `projetos.js`, `ia.js`, `drive.js`, `yoda.js`: Indico Briefing e Portal do PO
- `public/hub.html` + `public/hub/`: lobby, login, convite, redefinição e administração; `public/pedidos.html`: Pedidos ao Yoda; `public/briefing/`: Briefing, PO e Minhas demandas
- `test/`: testes (`npm test`) e simuladores: `mock-paperclip.js`, `mock-disparador.js`, `mock-gemini.js`, `mock-drive.js`
- `data/`: `briefings.json` (pessoas, sessões, briefings), `requests.json`, `outbox.jsonl` (criados automaticamente, não versionar)
