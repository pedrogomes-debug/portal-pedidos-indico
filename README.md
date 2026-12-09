# Portal de Pedidos (Yoda)

Página web para colaboradores fazerem pedidos ao Yoda sem acessar o Paperclip.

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

## Como rodar

Precisa de Node 18+ e não tem dependências.

```bash
cp .env.example .env   # preencha PAPERCLIP_PORTAL_API_KEY e PORTAL_ACCESS_CODE
node server.js         # http://localhost:3200
```

No Windows, dá para usar `INICIAR PORTAL.cmd`, que pede a chave e o código na primeira vez.

Para colaboradores fora da sua máquina, publique a porta atrás de HTTPS (proxy reverso, Cloudflare Tunnel etc.).

## Qual chave usar

Use uma chave de **um agente que não seja o Yoda** (por exemplo, um agente "Portal de Pedidos" que nunca executa).
Se a chave for do próprio Yoda, as respostas dos colaboradores aparecem como se o Yoda tivesse escrito, e ele não é avisado delas.
Crie a chave em Paperclip → agente → API keys (ou `POST /api/agents/:agentId/keys`).

## Rotas

- `GET /api/requests/:id/entregas?token=` lista as entregas (anexos, documentos de entrega, links https públicos).
- `GET /api/requests/:id/entregas/file/:anexoId?token=[&download=1]` e `.../entregas/doc/:chave?token=` baixam ou mostram um item.
- `POST /api/requests/:id/anexos?token=&name=arquivo.ext` (corpo = bytes) anexa um arquivo ao pedido.
- `GET /api/requests/:id/perguntas?token=` lista as perguntas pendentes; `POST /api/requests/:id/perguntas/:perguntaId/responder?token=` responde (corpo: `{answers}` ou `{decision, reason, selectedOptionIds}` ou `{message}`).
- Todas exigem o cabeçalho `X-Portal-Code`, como as demais rotas.

## Arquivos
- `server.js`: servidor e ponte com a API do Paperclip
- `entregas.js`: listagem, download e envio de arquivos
- `perguntas.js`: perguntas dos agentes (listar e responder)
- `test/mock-paperclip.js`: Paperclip simulado (porta 3199) com 3 cartões de exemplo; rode o portal com `PAPERCLIP_URL=http://localhost:3199`
- `public/index.html`: a página
- `data/requests.json`: vínculo pedido ↔ token e arquivos enviados (criado automaticamente, não versionar)

## Pontos em aberto

- **Convenção do que o colaborador vê em Entregas:** (1) todos os anexos da tarefa; (2) só documentos cuja chave começa com `entrega` ou `deliverable` (ex.: `entrega-final`); (3) só work products com URL `https` pública (sem localhost, IP interno ou credenciais na URL). Plano e notas internas (qualquer outra chave) ficam ocultos, inclusive no download direto. O time deve nomear a chave do documento assim quando quiser entregá-lo.
- Downloads pelo portal são limitados a 50 MB por arquivo.
