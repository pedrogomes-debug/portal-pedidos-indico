// Modelos de briefing: perguntas por tipo, na ordem em que aparecem no passo a passo.
// s = índice da seção (0 Identificação, 1 Classificação, 2 Contextualização, 3 Detalhamento, 4 Prazos/aceite, 5 Materiais)
// r = 'obr' (obrigatório), 'opt' (opcional), 'cond' (se aplicável). w = só aparece quando a função devolve true.
window.BRF_TYPES=(function(){
const O='obr',P='opt',C='cond';
const q=(id,s,l,k,r,h,x)=>Object.assign({id,s,l,k,r,h:h||''},x||{});
const t=(id,s,l,r,h,x)=>q(id,s,l,'text',r,h,x);
const L=(id,s,l,r,h,x)=>q(id,s,l,'long',r,h,x);
const D=(id,s,l,r,h,x)=>q(id,s,l,'date',r,h,x);
const ch=(id,s,l,r,h,o,x)=>q(id,s,l,'choice',r,h,Object.assign({o},x||{}));
const yn=(id,s,l,r,h,x)=>ch(id,s,l,r,h,['Sim','Não'],x);
const ynn=(id,s,l,r,h,x)=>ch(id,s,l,r,h,['Sim','Não','Não sei'],x);
const mu=(id,s,l,r,h,o,x)=>q(id,s,l,'multi',r,h,Object.assign({o,other:1},x||{}));
const tb=(id,s,l,r,h,cols,x)=>q(id,s,l,'table',r,h,Object.assign({cols},x||{}));
const col=(k,l,tp,o,ph)=>({k,l,t:tp||'text',o,ph});
const is=(k,v)=>A=>A[k]===v;
const not=(k,v)=>A=>!!A[k]&&A[k]!==v;
const PRI=['Baixa','Média','Alta','Crítica'];
const SAC=['Baixa','Média','Alta'];
const IMG=['Enviadas pelo cliente','Buscadas pela Criação','As duas'];

function base(o){return[
 t('solicitante',0,'Quem está solicitando?',O,o.solH||'Nome de quem responde por dúvidas sobre esta demanda.'),
 q('email',0,'Qual é o seu e-mail?','email',O,'Usado para enviar o protocolo e pedir complementos.'),
 q('cliente',0,'Qual é o projeto?','project',O,'O briefing será salvo na pasta deste projeto no Drive.'),
 t('projeto',0,(o.det||[])[0]||'Campanha ou demanda relacionada',P,(o.det||[])[1]||'Campanha ou protocolo de outro briefing ligado a este, se houver.'),
 ...(o.noCont?[]:[t('contato',0,o.cont||'Contato responsável no cliente',O,o.contH||'Nome e e-mail de quem aprova pelo cliente.')]),
 ...(o.id0||[]),
 t('titulo',1,o.tit||'Dê um título curto para a demanda',O,o.titH||''),
 ...(o.noPri?[]:[ch('prioridade',1,'Qual a prioridade, na sua visão?',O,'A prioridade final é definida na triagem.',PRI)])]}
const fim=(anx)=>[
 q('anexos',5,'Materiais complementares','files',P,anx||'Arquivos de apoio. Descreva abaixo o que é cada um.')];
const cen=(s,h)=>tb('cenarios',s,'Cenários',O,h||'Situações reais e o resultado esperado, incluindo os casos que não devem acontecer. Uma linha por cenário.',[col('cen','Cenário','text',0,'Ex.: participante faz a ação duas vezes no mesmo dia'),col('res','Resultado esperado','text',0,'Ex.: pontua só a primeira')]);
const sac=(s)=>tb('sac',s,'Exceções e atendimento (SAC)',P,'O que pode dar errado e como o SAC resolve.',[col('sit','Situação'),col('como','Como o SAC resolve'),col('pri','Prioridade','select',SAC)]);
const regras=(s,h)=>L('regras',s,'Regras de negócio e exceções',O,h||'Qualquer regra que não coube nas perguntas anteriores, com as exceções ("exceto quando..."). Se não houver, escreva "Nenhuma".');
const fixa=s=>t('fixa',s,'A data é fixa?',O,'Sim ou Não. Se sim, informe o motivo. Ex.: "Início da campanha em 01/12".');
const acomp=s=>t('acomp',s,'Precisa de acompanhamento em dashboard?',P,'Se sim, abra também o briefing de Dashboard e informe o protocolo.');
const idv=(s,h)=>[t('identidade',s,'Qual identidade visual usar?',O,h||'A marca do cliente, a de uma campanha específica ou uma identidade nova a ser criada.'),
 yn('manual',s,'Existe manual de marca?',O,'Se sim, anexe na etapa de materiais, com logo em vetor (SVG, AI ou PDF), paleta e fontes.')];
const cores=s=>[t('cores',s,'Cores principais',O,'Códigos HEX ou RGB das cores que devem predominar. Ex.: #0A3D62.'),
 t('coresevitar',s,'Cores que não são bem-vindas',O,'Cores proibidas ou a evitar, e o motivo. Se não houver, escreva "Nenhuma".'),
 t('evitar',s,'Elementos e estilos a evitar',P,'Ex.: fotos com fundo branco, ilustrações infantis, emojis, degradê.')];
const tom=(s,pub)=>[t('tom',s,'Tom de voz da marca',O,'Ex.: formal, descontraído, técnico, acolhedor. Se houver guia, anexe.'),
 t('tratamento',s,`Como tratar ${pub||'o público'}?`,P,'Ex.: "você", "a gente", nome da comunidade.'),
 t('palavras',s,'Palavras e assuntos a evitar',P,'Termos proibidos, gírias, temas sensíveis ou menções a concorrentes.')];
const imgs=s=>[ch('imagens',s,'As imagens serão enviadas ou buscadas pela Criação?',O,'Imagens enviadas vão na maior resolução, na etapa de materiais.',IMG),
 L('imgdesc',s,'O que as imagens devem mostrar?',O,'Pessoas, produto, ambiente, clima. Vale para a busca em banco de imagens.',{w:not('imagens','Enviadas pelo cliente')})];
const has=(A,k,list)=>(A[k]||[]).some(r=>list.includes(r.tipo));
const past=d=>d&&d<new Date().toISOString().slice(0,10);
const needFiles=(A,F,out,msg)=>{if(!F.length&&!String(A.anexos||'').trim())out.push({id:'anexos',m:msg})};
const idCheck=(A,F,out)=>{if(A.manual==='Sim')needFiles(A,F,out,'Existe manual de marca, mas nenhum arquivo foi anexado.');if(A.imagens&&A.imagens!=='Buscadas pela Criação')needFiles(A,F,out,'As imagens serão enviadas, mas nenhum arquivo foi anexado.')};
const S5='05 Vigência, prazos e aprovação';
const secs=(a)=>['01 Identificação','02 Classificação','03 Contextualização','04 Detalhamento',a||S5,'06 Materiais'];

/* ---------- Peças de criação ---------- */
const PT=['Post estático para feed','Carrossel','Stories (estático ou animado)','Reels','GIF ou animação curta','Capa de Reels ou de destaque','Post para LinkedIn ou Facebook','Banner para site, e-mail ou anúncio','Outro'];
const ANIM=['Stories (estático ou animado)','Reels','GIF ou animação curta'],SEQ=['Carrossel','Stories (estático ou animado)','Reels'];
const pecas={id:'pecas',n:'Peças de criação',d:'Posts, carrossel, Stories, Reels, GIF, banners.',secs:secs('05 Impactos'),qs:[
 ...base({solH:'Nome de quem responde por dúvidas sobre estas peças.',contH:'Nome e e-mail de quem aprova as peças pelo cliente.',titH:'Ex.: "Posts Black Friday 2026".',
  id0:[D('entrega',0,'Data final de entrega',O,'Prazo para tudo estar pronto. A data de publicação de cada peça vem na tabela de peças.')]}),
 tb('pecas',1,'Quais peças são necessárias?',O,'Uma linha por peça. Desdobramento da mesma arte em outros formatos entra aqui; uma peça nova pede um novo briefing.',
  [col('tipo','Tipo','select',PT),col('formato','Formato / rede','text',0,'Feed Instagram 4:5'),col('qtd','Qtd.','number'),col('data','Publicação','date'),col('obs','Observação','text',0,'Ex.: versão Stories 9:16 da mesma arte')]),
 ch('objetivo',2,'Qual é o objetivo das peças?',O,'Escolha o principal ou descreva outro.',['Divulgar','Engajar','Vender','Informar','Levar tráfego para um link'],{other:1}),
 t('acao',2,'O que você espera que a pessoa faça ao ver?',O,'Ex.: clicar no link da bio, comentar, salvar, compartilhar, comprar.'),
 ch('veic',2,'Publicação orgânica ou patrocinada?',O,'Anúncios têm regras próprias de texto e área segura.',['Orgânica','Anúncio','As duas']),
 t('meta',2,'Existe uma meta?',P,'Ex.: "200 cliques no link" ou "alcance de 50 mil contas".'),
 L('contexto',2,'Contexto e mensagem',O,'Por que as peças estão sendo criadas agora e o que precisam comunicar: a oferta, o produto ou o evento, e o que torna a proposta diferente.'),
 L('publico',2,'Quem é o público?',O,'Perfil, faixa etária, momento de vida, o que essa pessoa valoriza e o que faria ela parar de rolar o feed.'),
 t('tamanho',3,'Algum tamanho fora do padrão?',C,'Medida em pixels ou proporção pedida por outra rede, veículo ou plataforma de anúncio.'),
 t('arquivo',3,'Formato de entrega do arquivo',P,'Ex.: PNG, JPG, MP4 ou GIF. Se não souber, a Criação define.'),
 t('mensagem',3,'Mensagem principal (título da arte)',O,'A frase que precisa ser lida em poucos segundos. Pode ser um rascunho.'),
 L('apoio',3,'Texto de apoio na arte',P,'Quanto menos texto na imagem, melhor a leitura no celular.'),
 t('cta',3,'Chamada para ação (CTA)',O,'Ex.: "Link na bio", "Arraste para cima", "Comente QUERO".'),
 t('infos',3,'Informações obrigatórias na arte',C,'Preço, data, endereço, site, @ do perfil, selo ou aviso legal.'),
 L('ordem',3,'Ordem dos slides ou quadros',C,'O que aparece em cada slide ou quadro, em ordem. Ex.: "1. Capa com pergunta; 2. Problema; 3. Solução; 4. CTA".',{w:A=>has(A,'pecas',SEQ)}),
 t('naocortar',3,'Elementos que não podem ser cortados',P,'Rosto, produto ou logo que precisa aparecer inteiro. Em Stories e Reels, evite texto nas faixas de cima e de baixo.'),
 t('duracao',3,'Duração da animação',C,'Ex.: 5, 10 ou 15 segundos.',{w:A=>has(A,'pecas',ANIM)}),
 t('movimento',3,'O que se move?',C,'Ex.: texto entrando, produto girando, transição entre imagens.',{w:A=>has(A,'pecas',ANIM)}),
 t('audio',3,'Música ou áudio',C,'Biblioteca do Instagram, trilha do cliente ou sem áudio. A peça deve funcionar também sem som.',{w:A=>has(A,'pecas',ANIM)}),
 yn('legvideo',3,'Precisa de legenda no vídeo?',P,'Se houver fala ou locução, anexe o texto.',{w:A=>has(A,'pecas',ANIM)}),
 ...idv(3),...cores(3),
 t('template',3,'Existe template ou grade de feed?',P,'Se sim, cole o link do Figma ou Canva, ou anexe o arquivo.'),
 ...tom(3),
 L('legenda',3,'Legenda do post',C,'Texto pronto ou pedido para o Redator escrever. Informe se há tamanho máximo.'),
 t('hashtags',3,'Hashtags, menções e links',P,'Hashtags fixas, perfis a marcar e link de destino com UTM.'),
 ...imgs(3),
 L('referencias',3,'Imagens de referência',O,'Posts, perfis ou peças de inspiração, com link, e o que gosta em cada um.'),
 L('naoquer',3,'O que você não quer ver?',P,'Exemplos de peças que não representam a marca, e por quê.'),
 t('direitos',3,'Direitos de uso',C,'Se usar foto de pessoa, música ou obra de terceiros, confirme que há autorização.'),
 regras(3,'Validade da oferta, preços e condições, regulamento, regras do setor, informações que não podem ser divulgadas, com as exceções. Se não houver, escreva "Nenhuma".'),
 L('impactos',4,'O que acontece se as peças não saírem no prazo?',O,'Ex.: anúncio parado, data comemorativa perdida. Cite LPs, e-mails ou campanhas ligadas a elas.'),
 ...fim('Manual de marca, logos, fotos, referências, textos. Descreva abaixo o que é cada arquivo.')],
 chk(A,F,out){(A.pecas||[]).forEach((r,i)=>{if(!r.tipo)return;if(A.entrega&&r.data&&r.data<A.entrega)out.push({id:'pecas',m:`Peça ${i+1}: publicação antes da data final de entrega.`});if(!r.formato)out.push({id:'pecas',m:`Peça ${i+1}: falta o formato ou a rede.`});if(r.tipo==='Outro'&&!r.obs)out.push({id:'pecas',m:`Peça ${i+1}: descreva o tipo "Outro" na observação.`})});
  idCheck(A,F,out);if(A.veic&&A.veic!=='Orgânica'&&!String(A.meta||'').trim())out.push({id:'meta',m:'Há anúncio, mas nenhuma meta foi informada.'})}};

/* ---------- Nova LP ---------- */
const lp={id:'lp',n:'Nova LP ou site',d:'Landing page, site, formulário, medição e dashboard.',secs:secs('05 Impactos'),qs:[
 ...base({solH:'Nome de quem responde por dúvidas sobre esta LP.',contH:'Nome e e-mail de quem responde pelo cliente durante o projeto.',tit:'Título da LP',titH:'Ex.: "LP Black Friday 2026".'}),
 ch('intencao',2,'Qual é a intenção da LP?',O,'Escolha a principal ou descreva outra.',['Geração de leads','Venda','Explicação de um processo'],{other:1}),
 t('acao',2,'O que o visitante deve fazer?',O,'Ex.: preencher o formulário, clicar em comprar, baixar um material.'),
 t('meta',2,'Existe uma meta?',P,'Ex.: "500 leads no primeiro mês".'),
 t('origem',2,'Como o visitante chega à LP?',P,'Ex.: e-mail, anúncio, redes sociais, site do cliente. Define links e UTMs.'),
 L('contexto',2,'Contexto e problema identificado',O,'Por que a LP está sendo criada agora e qual problema ou oportunidade resolve: a oferta, o produto ou o evento, e o diferencial.'),
 L('publico',2,'Quem é o público?',O,'Perfil, cargo ou momento de vida, as dores que a oferta resolve e as dúvidas ou objeções antes de agir.'),
 ...idv(3),
 yn('wireframe',3,'Existe layout ou wireframe pronto?',O,'Se sim, cole o link do Figma ou XD, ou anexe o arquivo.'),
 L('referencias',3,'Referências',P,'LPs ou sites para seguir como padrão, e o que gosta em cada um.'),
 t('restricoes',3,'Restrições visuais',P,'Cores, estilos ou elementos que não podem ser usados.'),
 t('tom',3,'Tom de voz da marca',O,'Se os textos estiverem prontos, anexe o arquivo final.'),
 t('headline',3,'Mensagem principal (headline)',O,'A ideia central que o visitante precisa entender em poucos segundos.'),
 L('beneficios',3,'Benefícios e diferenciais',O,'O que precisa aparecer, em ordem de importância.'),
 t('cta',3,'Texto e destino do botão principal (CTA)',O,'O que o botão diz e o que acontece ao clicar.'),
 L('legais',3,'Textos legais e rodapé',C,'Termos, regulamento, avisos da oferta ou dados obrigatórios da empresa.'),
 t('lgpd',3,'Política de privacidade (LGPD)',C,'Obrigatória se a LP coletar dados pessoais. Link ou texto aprovado. Sem isso a LP não pode ser publicada.'),
 ...imgs(3),
 t('naocortar',3,'Imagens que não podem ser cortadas no celular',P,'Ex.: banner com pessoa ou produto que precisa aparecer inteiro no mobile.'),
 yn('form',3,'A LP terá formulário?',O,''),
 L('campos',3,'Campos do formulário',C,'Um por linha: nome, se é obrigatório e formato (texto, e-mail, telefone, lista). Inclua a caixa de consentimento (LGPD).',{w:is('form','Sim')}),
 ch('posenvio',3,'O que acontece após o envio?',C,'',['Mensagem na própria página','Página de sucesso separada'],{w:is('form','Sim')}),
 t('destino',3,'Para onde vão os dados?',C,'Ferramenta, sistema ou planilha que recebe os leads, e quem precisa ter acesso.',{w:is('form','Sim')}),
 L('msgs',3,'Textos e mensagens de erro',P,'Título do box, botão de envio, mensagens de erro. Se não souber, o Redator propõe.',{w:is('form','Sim')}),
 t('dominio',3,'Domínio a ser usado',O,'Endereço completo. Ex.: oferta.cliente.com.br. Se não existir, diga que precisa ser comprado.'),
 ynn('domexiste',3,'O domínio já existe e está ativo?',O,'Se não existir, informe quem vai registrá-lo na próxima resposta.'),
 t('dns',3,'Quem libera o DNS?',O,'Nome e contato do TI do cliente ou do TI interno.'),
 t('integracao',3,'Integração com ferramenta ou sistema',O,'Sim ou Não. Se sim, qual e o que deve ser enviado ou recebido. Ex.: leads para o CRM.'),
 t('utms',3,'Rastreamento e UTMs',P,'Ferramentas de acompanhamento e parâmetros UTM das campanhas.'),
 t('acessos',3,'Quem fornece os acessos?',C,'Nome e contato. Não escreva senhas no briefing.'),
 yn('ga',3,'A LP será medida no Google Analytics?',O,''),
 t('gaconta',3,'Já existe conta ou propriedade do GA?',C,'Sim, Não ou Não sei. Se sim, o ID da propriedade e quem concede o acesso. Sem senhas.',{w:is('ga','Sim')}),
 t('gaver',3,'Quem precisa ver os resultados?',P,'Nome e e-mail de quem deve ter acesso aos relatórios.',{w:is('ga','Sim')}),
 mu('tags',3,'O que precisa ser medido?',O,'Marque tudo o que deve ser tageado.',['Visitas à página','Cliques em botões','Cliques em links','Formulários enviados','Formulários iniciados e não enviados','Até onde o visitante rola a página','Origem das visitas (UTMs)'],{w:is('ga','Sim')}),
 L('tagdet',3,'Detalhe dos itens marcados',O,'Para cada item, o nome do elemento na página e o que quer saber. Ex.: "Cliques no botão Quero comprar do topo, separados por desktop e mobile".',{w:is('ga','Sim')}),
 yn('dash',3,'Será necessário um dashboard?',O,'Se for um dashboard maior, use também o briefing de Dashboard.'),
 t('dashquem',3,'Quem vai acessar o dashboard?',C,'Nome e e-mail de cada pessoa. Indique se o cliente também terá acesso.',{w:is('dash','Sim')}),
 t('dashfreq',3,'Frequência de atualização',C,'Ex.: em tempo real, diária, semanal.',{w:is('dash','Sim')}),
 t('dashper',3,'Período padrão de análise',P,'Ex.: últimos 7 dias, mês atual, desde o lançamento.',{w:is('dash','Sim')}),
 mu('kpis',3,'Quais KPIs acompanhar?',C,'Marque os indicadores. Informe as metas no detalhamento.',['Visitas e visitantes únicos','Leads gerados','Taxa de conversão','Cliques no CTA e em outros botões','Taxa de abandono do formulário','Profundidade de rolagem','Visitas e leads por origem','Visitas e leads por dispositivo'],{w:is('dash','Sim')}),
 mu('graficos',3,'Quais gráficos e visões?',C,'Marque os que fazem sentido.',['Números principais em destaque','Evolução ao longo do tempo','Comparativo por origem ou campanha','Funil','Tabela com a lista de leads','Comparativo com a meta'],{w:is('dash','Sim')}),
 L('dashdet',3,'Detalhamento do dashboard',C,'Campos a acompanhar, filtros, decisões que o dashboard deve apoiar e dados pessoais que não podem aparecer para todos.',{w:is('dash','Sim')}),
 L('atual',3,'Comportamento atual',P,'Como esse objetivo é atendido hoje, sem a LP. Se não existe nada, escreva "Não existe hoje".'),
 L('esperado',3,'Comportamento esperado',O,'A LP do ponto de vista do visitante: seções em ordem e o que cada uma mostra, o que acontece em cada clique, o que muda no celular.'),
 regras(3,'Validade da oferta, preços e condições, regiões ou públicos atendidos, informações que não podem ser divulgadas, com as exceções. Se não houver, escreva "Nenhuma".'),
 L('impactos',4,'O que acontece se a LP não for ao ar no prazo?',O,'Ex.: mídia comprada sem destino, campanha sem página. Cite e-mails, peças ou campanhas ligadas.'),
 D('golive',4,'Data desejada para ir ao ar',O,'Data em que a LP precisa estar publicada.'),fixa(4),
 t('go',4,'Quem dá o "Go" para publicar?',O,'Nome e e-mail de quem autoriza a LP a ir ao ar.'),
 t('janela',4,'Janela de publicação',P,'Ex.: fora do horário comercial ou antes do início da mídia.'),
 ...fim('Manual de marca, logos, layout, textos prontos, imagens. Descreva abaixo o que é cada arquivo.')],
 chk(A,F,out){idCheck(A,F,out);if(A.form==='Sim'&&!String(A.lgpd||'').trim())out.push({id:'lgpd',m:'A LP terá formulário, mas falta a política de privacidade (LGPD). Sem ela a LP não pode ser publicada.'});
  if(A.domexiste&&A.domexiste!=='Sim'&&!/registr|compr/i.test(A.dominio||''))out.push({id:'dominio',m:'O domínio não existe ou não se sabe: informe quem vai registrar ou comprar.'})}};

/* ---------- Dashboard ---------- */
const IND=['Site/LP: visitas e visitantes únicos','Site/LP: usuários por etapa do funil','Site/LP: conversão e abandono do formulário','Site/LP: visitas e conversões por origem e dispositivo',
 'E-mail: base, entregues e taxa de entrega','E-mail: não entregues (erros e bounces)','E-mail: aberturas e taxa de abertura','E-mail: cliques e taxa de cliques','E-mail: opt-out','E-mail: leads e conversão','E-mail: resultado por etapa e assunto (A/B)',
 'Leads: totais e por período','Leads: por origem e local','Leads: perfil','Leads: opt-in',
 'Pontos: participantes por nível, tipo e categoria','Pontos: transações por tipo','Pontos: acumulados, disponíveis, resgatados, expirados, estornados','Pontos: resgates por catálogo e benefício','Pontos: pedidos por status e prazo','Pontos: indicadores dos arquivos recebidos',
 'Mídia paga: investimento, cliques, CPC e CPL','Vendas: receita, ticket médio, conversão em venda'];
const dash={id:'dash',n:'Dashboard',d:'Painel de resultados ou de consulta.',secs:secs('05 Prazos e aprovação'),qs:[
 ...base({solH:'Nome de quem responde por dúvidas sobre este dashboard.',contH:'Nome e e-mail de quem responde pelo cliente durante o projeto.',tit:'Título do dashboard',titH:'Ex.: "Cliente – Disparos" ou "Cliente – Programa de Pontos".'}),
 ch('tipodash',1,'Que tipo de dashboard?',O,'Resultados: números, taxas e gráficos. Consulta: listas de registros (cadastros, pontos, pedidos).',['Resultados','Consulta','Os dois']),
 t('acompanha',2,'O que será acompanhado?',O,'LP, site, régua de e-mails, campanha, programa de pontos ou outro. Informe nome, link ou protocolo do briefing relacionado.'),
 t('objetivo',2,'Objetivo do dashboard',O,'Ex.: comparar etapas da régua, acompanhar leads, conferir pontos e resgates.'),
 t('meta',2,'Existe uma meta?',P,'Ex.: "500 leads no primeiro mês". O dashboard compara o resultado com ela.'),
 L('publico',2,'Quem vai usar o dashboard?',O,'Cargo ou área, frequência de uso e as decisões ou consultas de cada pessoa.'),
 L('quem',3,'Quem vai acessar?',O,'Nome e e-mail de cada pessoa. Indique se o cliente terá acesso e se alguém só vê parte das páginas.'),
 t('freq',3,'Frequência de atualização',O,'Ex.: em tempo real, diária, semanal.'),
 t('consolidado',3,'Até quando os dados ficam consolidados?',P,'Ex.: "até D-1; o dia atual é parcial". O aviso aparece no dashboard.'),
 t('periodo',3,'Período padrão de análise',P,'Ex.: últimos 7 dias, mês atual, desde o início do programa.'),
 t('ref',3,'Existe dashboard de referência?',P,'Link ou print, e o que gosta nele.'),
 L('fontes',3,'De onde vêm os dados?',O,'Ex.: Google Analytics, ferramenta de disparo, CRM, banco do programa, arquivos do cliente.'),
 t('ligacao',3,'Como as bases se ligam',C,'O dado que identifica a mesma pessoa em todas as fontes. Ex.: CPF/CNPJ, Customer ID, e-mail.'),
 ynn('rastreio',3,'O rastreamento do site já está configurado?',C,'Se não, a medição precisa ser pedida antes, no briefing da LP.'),
 t('nomes',3,'Padrão de nomes das campanhas',C,'Como campanhas e etapas são nomeadas, para o dashboard agrupar. Ex.: "CLIENTE_M1".'),
 tb('paginas',3,'Estrutura: uma linha por página',O,'Se não souber, descreva o indispensável e a equipe de BI propõe.',[col('pag','Página','text',0,'Ex.: Performance'),col('mostra','O que mostra','text',0,'Resultado de cada etapa da régua'),col('formato','Formato','text',0,'Números, gráficos, ranking'),col('filtros','Filtros da página','text',0,'Período, etapa')]),
 t('filtros',3,'Filtros gerais',O,'Filtros que valem para todas as páginas. Ex.: período, tipo de participante, nível.'),
 t('comparacoes',3,'Comparações',P,'Ex.: por etapa, por assunto (A/B), com o período anterior, com a meta.'),
 mu('indicadores',3,'Quais indicadores precisam aparecer?',O,'Marque todos. Metas por indicador vão no campo de cálculos.',IND),
 mu('graficos',3,'Quais gráficos e visões?',P,'',['Números principais em destaque','Funil','Evolução ao longo do tempo','Comparativo e ranking','Perfil do público','Tabela detalhada','Comparativo com a meta']),
 yn('listas',3,'O dashboard terá listas de consulta?',O,'Ex.: leads, cadastros, pontos, transações, resgates, pedidos.'),
 t('colunas',3,'Colunas de cada lista',C,'Ex.: nome, documento, ID, nível, data do opt-in, pontos, status do pedido.',{w:is('listas','Sim')}),
 t('busca',3,'Busca',C,'Por quais campos a pessoa encontra um registro. Ex.: documento, nome, número do pedido.',{w:is('listas','Sim')}),
 t('totais',3,'Totais e ordem',P,'Se a lista tem total no fim e qual a ordem padrão.',{w:is('listas','Sim')}),
 L('calculos',3,'Cálculos e decisões',O,'Como cada número é calculado e para que serve. Ex.: "taxa de abertura = aberturas ÷ entregues"; "lead conta uma vez por e-mail".'),
 regras(3,'Dados pessoais que não podem aparecer para todos ou que devem ser mascarados (LGPD), o que o cliente não pode ver, registros a excluir (ex.: testes). Se não houver, escreva "Nenhuma".'),
 D('prazo',4,'Data desejada para o dashboard estar pronto',O,''),
 t('aprova',4,'Quem aprova o dashboard?',O,'Nome e e-mail de quem valida antes de liberar o acesso.'),
 ...fim('Dashboards de referência, exemplos de base, dicionário de dados.')],
 chk(A,F,out){if(/CPF|CNPJ|telefone|e-mail/i.test((A.colunas||'')+(A.fontes||''))&&/^nenhuma\.?$/i.test(String(A.regras||'').trim()))out.push({id:'regras',m:'Há dados pessoais nas listas ou fontes, mas nenhuma regra de acesso ou mascaramento (LGPD).'})}};

/* ---------- Missão ---------- */
const missao={id:'missao',n:'Missão',d:'Forma de ganhar pontos no programa.',secs:secs(),qs:[
 ...base({solH:'Nome de quem responde por dúvidas sobre esta missão.',det:['Programa de pontos','Nome do programa, se o projeto tiver mais de um.'],contH:'Nome e e-mail de quem decide as regras da missão pelo cliente.',tit:'Nome da missão',titH:'Como aparece para o participante e no extrato. Ex.: "Missão Boas-vindas", "Indique e Ganhe".'}),
 mu('tipomissao',1,'Qual é o tipo de missão?',O,'Marque um ou mais.',['Bônus por data ou campanha','Bônus de entrada (opt-in no período)','Indicação','Ação fora do programa (curso, pesquisa, vídeo)','Meta de uso (X compras, um valor)','Multiplicador']),
 t('objetivo',2,'Objetivo da missão',O,'O comportamento que a missão quer gerar. Ex.: trazer novos participantes, aumentar compras.'),
 t('campanha',2,'Campanha ou data relacionada',P,'Ex.: "Dia do Cliente (15/09)".'),
 t('outras',2,'Outras missões ou campanhas no mesmo período',P,'Muitas ativações juntas podem mudar a data de lançamento.'),
 t('meta',2,'Existe uma meta?',P,'Ex.: "500 novos participantes indicados no primeiro mês".'),
 L('descricao',2,'Descrição da missão',O,'Do ponto de vista do participante: o que precisa fazer, o que ganha e quando ganha.'),
 t('elegiveis',3,'Quem pode participar?',O,'Perfis elegíveis e como são identificados. Ex.: pessoa física (CPF), revendedor.'),
 t('fora',3,'Quem fica de fora?',O,'Perfis que não participam e se devem ou não ver a missão.'),
 t('existentes',3,'Vale para participantes existentes, novos ou os dois?',O,'Informe a data de corte. Ex.: "cadastrados até 01/03 e novos opt-ins de 01/03 a 10/03".'),
 t('antesoptin',3,'Ações feitas antes do opt-in contam?',C,''),
 t('multiacesso',3,'Participante com mais de um acesso',C,'Como tratar quem tem dois perfis (ex.: pessoa física e jurídica).'),
 t('conclui',3,'Ação que conclui a missão',O,'O que exatamente o participante precisa fazer.'),
 L('etapas',3,'Etapas e progresso',C,'Se há mais de uma etapa: quais são, como o progresso aparece ("1 de 2 = 50%") e se a ordem importa.'),
 ch('comosabe',3,'Como o sistema sabe que a ação foi feita?',O,'',['Base recorrente (ex.: compras)','Base separada enviada pelo cliente','Ação dentro do app (ex.: inserir código)','Carga manual de pontos'],{other:1}),
 L('basenova',3,'Base de dados nova',C,'Quem envia, com que frequência e quais campos.',{w:A=>/separada/.test(A.comosabe||'')}),
 t('atraso',3,'Se a base atrasar ou não chegar',C,'Ex.: "processado na próxima base recebida".',{w:A=>/[Bb]ase/.test(A.comosabe||'')}),
 ch('tiporec',3,'Tipo de recompensa',O,'',['Pontos fixos','Multiplicador'],{other:1}),
 t('pontos',3,'Quantidade de pontos ou regra de cálculo',O,'Ex.: "3.500 pontos"; "valor da compra em pontos × 2".'),
 t('recebe',3,'Quem recebe?',O,'Só quem conclui ou mais pessoas. Ex.: indicador e indicado.'),
 t('credito',3,'Quando os pontos são creditados?',O,'Na hora da ação ou depois de uma condição.'),
 t('vezes',3,'Quantas vezes pode ganhar?',O,'Uma vez, uma por período ou sem limite.'),
 t('prazoacao',3,'Prazo entre a ação e a recompensa',P,''),
 t('mesmodia',3,'Casos no mesmo dia',C,'Ex.: "duas compras no mesmo dia: dobra a de maior valor".'),
 t('validade',3,'Validade dos pontos',P,'Se diferente da regra geral do programa.'),
 mu('telas',3,'O que aparece para o participante?',O,'',['Nenhuma tela nova, só a linha no extrato','Banner na home','Pop-up de apresentação','Ícone ou card na seção de missões','Barra de progresso','Tela própria (ex.: Minhas indicações)','Campo para inserir código','Mensagem pronta para compartilhar','Aviso no botão de avisos da home']),
 yn('nalista',3,'A missão aparece na lista de missões?',O,''),
 t('quemve',3,'Quem vê cada item',C,'Ex.: "banner só para elegíveis que ainda não concluíram".'),
 L('textos',3,'Textos',O,'Textos prontos (banner, pop-up, compartilhamento) ou pedido para o Redator.'),
 t('artes',3,'Artes',C,'Se precisar de banner ou ícone, abra o briefing de Peças e informe o protocolo.'),
 t('nomeextrato',3,'Nome no extrato',O,'Ex.: "Dia do Cliente".'),
 t('descextrato',3,'Descrição no extrato',O,'Ex.: "Pontos dobrados pela compra [número do pedido]".'),
 t('linhas',3,'Quantas linhas aparecem no extrato',C,''),
 cen(3),sac(3),regras(3),
 t('inicio',4,'Início da missão',O,'Data de lançamento ou "A definir" e até quando será decidida.'),
 t('fimm',4,'Fim da missão',O,'Data de encerramento ou "sem data de fim".'),fixa(4),
 t('acoesdatas',4,'Ações em datas específicas',C,'Ex.: "carga de pontos para os cadastrados em 01/03".'),acomp(4),
 t('aprova',4,'Quem aprova a missão?',O,'Nome e e-mail de quem dá o "Go" final, no cliente e internamente.'),
 ...fim('Regulamento, bases de exemplo, textos, referências de tela.')],
 chk(A,F,out){if((A.cenarios||[]).filter(r=>r.cen).length<2)out.push({id:'cenarios',m:'Descreva pelo menos dois cenários, incluindo um caso que não deve pontuar.'});
  if((A.tipomissao||[]).some(x=>/Indicação/.test(x))&&!/indic/i.test(A.recebe||''))out.push({id:'recebe',m:'É uma missão de indicação: diga se indicador e indicado recebem.'})}};

/* ---------- E-mail ---------- */
const email={id:'email',n:'E-mail',d:'E-mail marketing, newsletter, transacional ou régua.',secs:secs(),qs:[
 ...base({solH:'Nome de quem responde por dúvidas sobre este e-mail.',det:['Campanha relacionada ou uso interno','Campanha ligada a este e-mail, ou "interno" se for da agência.'],contH:'Nome e e-mail de quem aprova o e-mail pelo cliente.',tit:'Nome do e-mail',titH:'Copie o nome da tarefa na ferramenta de gestão, se houver.'}),
 ch('tipoemail',1,'Qual é o tipo de e-mail?',O,'',['E-mail marketing','Newsletter','Transacional','Sequência ou régua','Comunicado interno'],{other:1}),
 tb('emails',1,'Quantos e-mails são?',O,'Uma linha por e-mail.',[col('nome','E-mail','text',0,'Ex.: "Vem aí"'),col('obj','Objetivo','text',0,'Avisar que a campanha começa'),col('data','Data de disparo','date'),col('obs','Observação','text',0,'Repique para quem não abriu')]),
 t('objetivo',2,'Objetivo do e-mail',O,'Ex.: anunciar campanha, incentivar cadastro, vender, reativar.'),
 t('acao',2,'O que quem recebe deve fazer?',O,'Ex.: clicar no botão, se cadastrar, comprar.'),
 t('campanha',2,'Campanha relacionada',P,'LP ou peças ligadas a este e-mail, para manter a linha visual.'),
 t('outras',2,'Outros envios no mesmo período',P,'Muitos envios juntos cansam a base e podem mudar a data.'),
 t('meta',2,'Existe uma meta?',P,'Ex.: "taxa de abertura de 20%".'),
 L('contexto',2,'Contexto e mensagem',O,'Por que o e-mail está sendo pedido agora, a oferta ou o evento, e o que precisa ficar claro.'),
 t('quem',3,'Quem recebe?',O,'Ex.: clientes do e-commerce, participantes do programa, leads da LP.'),
 t('base',3,'Base de envio',O,'Lista ou segmento no disparador, planilha ou CRM. Link da base, se houver.'),
 t('filtros',3,'Filtros obrigatórios',C,'Quem deve ou não receber. Ex.: "não enviar para descadastrados".'),
 t('tamanho',3,'Tamanho aproximado da base',P,''),
 t('ferramenta',3,'Ferramenta de disparo',O,'Define o formato do HTML.'),
 t('nomedisp',3,'Nome no disparador',O,'Padrão aaaammdd_Cliente_nomedoemail. Ex.: 20261201_Cliente_vemai.'),
 t('datahora',3,'Data e horário do disparo',O,'Ex.: 01/12 às 7h. Para vários e-mails, use a tabela.'),
 t('assunto',3,'Assunto',O,'Pode ser rascunho; o Redator ajusta.'),
 t('preheader',3,'Pré-cabeçalho',P,'Texto curto ao lado ou abaixo do assunto.'),
 t('remetente',3,'Remetente',O,'Nome e e-mail. Ex.: "Marca X", contato@marcax.com.br.'),
 t('resposta',3,'E-mail de resposta',P,'Se diferente do remetente.'),
 t('ab',3,'Teste A/B',P,'Se haverá teste de assunto ou conteúdo, e as versões.'),
 t('teste',3,'Quem recebe o e-mail de teste?',O,'E-mails internos e do cliente.'),
 t('mensagem',3,'Mensagem principal (título do e-mail)',O,''),
 L('blocos',3,'Blocos do e-mail em ordem',P,'Ex.: "1. Banner; 2. Texto; 3. Benefícios; 4. Botão; 5. Rodapé".'),
 L('textos',3,'Textos',O,'Textos prontos (anexe) ou pedido para o Redator, com o que precisa ser dito.'),
 L('cta',3,'Botões (CTA) e links',O,'Texto de cada botão e o link de destino, com UTM.'),
 t('infos',3,'Informações obrigatórias',C,'Preço, validade, regulamento, aviso legal, link de descadastro.'),
 t('personal',3,'Personalização',P,'Campos que mudam por destinatário. Ex.: nome, saldo de pontos.'),
 t('identidade',3,'Qual identidade visual usar?',O,'A marca do cliente, o KV de uma campanha ou uma identidade nova.'),
 yn('template',3,'Existe template de e-mail?',O,'Se sim, envie o link ou anexe.'),
 yn('manual',3,'Existe manual de marca?',O,'Se sim, anexe com logo, paleta e fontes.'),
 ...cores(3),...tom(3,'quem recebe'),...imgs(3),
 t('referencias',3,'Referências de layout e conteúdo',P,'E-mails para seguir como inspiração, e o que gosta em cada um.'),
 t('naoquer',3,'O que você não quer ver?',P,''),
 t('direitos',3,'Direitos de uso',C,'Se usar foto de pessoa ou obra de terceiros, confirme a autorização.'),
 ch('entregavel',3,'O que deve ser entregue?',O,'',['HTML pronto para a ferramenta','Imagens para montar na ferramenta','Layout só para aprovação']),
 t('exigencias',3,'Exigências técnicas',P,'Largura, peso, texto em HTML ou imagem. Padrão: 600 px de largura.'),
 cen(3,'Situações de envio e o resultado esperado, incluindo quem não deve receber.'),regras(3),
 D('entrega',4,'Data de entrega do e-mail',O,'Quando precisa estar aprovado e pronto para disparo.'),fixa(4),
 t('validade',4,'Validade da oferta ou campanha',C,'Início e fim.'),
 t('aprovalayout',4,'Quem aprova layout e textos?',O,'Nome e e-mail, internamente e no cliente.'),
 t('aprovadisparo',4,'Quem aprova o teste e libera o disparo?',O,'Nome e e-mail de quem dá o "Go".'),acomp(4),
 ...fim('Manual de marca, logos, template, textos, imagens, base de exemplo (sem dados reais).')],
 chk(A,F,out){idCheck(A,F,out);(A.emails||[]).forEach((r,i)=>{if(r.nome&&A.entrega&&r.data&&r.data<A.entrega)out.push({id:'emails',m:`E-mail ${i+1}: disparo antes da data de entrega do e-mail.`})});
  if(!/descadastr|opt.?out/i.test((A.filtros||'')+(A.infos||'')+(A.regras||''))&&A.tipoemail!=='Transacional')out.push({id:'infos',m:'Confirme o link de descadastro e a exclusão de descadastrados.'})}};

/* ---------- Campanha ---------- */
const campanha={id:'campanha',n:'Campanha',d:'Régua de envios, base, domínio e ferramenta.',secs:secs(),qs:[
 ...base({solH:'Nome de quem responde por dúvidas sobre esta campanha.',contH:'Nome e e-mail de quem decide e aprova a campanha pelo cliente.',tit:'Nome da campanha',titH:'Ex.: "Black Friday 2026".',
  id0:[t('contatotec',0,'Contato técnico no cliente',C,'Quem cuida da base e do domínio (TI ou fornecedor). Obrigatório se houver base ou domínio novo.')]}),
 mu('inclui',1,'O que a campanha inclui?',O,'Cada peça tem também o seu próprio briefing.',['E-mails avulsos','Régua de comunicação','SMS ou WhatsApp','Base de disparo nova ou atualizada','Domínio ou subdomínio de envio novo','LP ou site','Peças para redes sociais','Dashboard de resultados']),
 t('objetivo',2,'Objetivo da campanha',O,'Ex.: vender, gerar cadastros, reativar clientes.'),
 t('acao',2,'O que quem recebe deve fazer?',O,''),
 t('periodo',2,'Período da campanha',O,'Ex.: "de 20/11 a 30/11".'),
 t('meta',2,'Existe uma meta?',P,''),
 t('outras',2,'Outras campanhas no mesmo período',P,'Para a mesma base.'),
 L('descricao',2,'Descrição da campanha',O,'A oferta, o produto ou o evento, para quem é e por que agora.'),
 t('origem',3,'Origem da base',O,'Ex.: CRM, e-commerce, programa de pontos, planilha do cliente.'),
 t('comoenvia',3,'Como a base será enviada',C,'Quem envia, por qual canal seguro e formato. Nunca por e-mail aberto ou chat.'),
 t('campos',3,'Campos da base',O,'Ex.: nome, e-mail, telefone, cidade, segmento.'),
 t('tamanho',3,'Tamanho da base',O,'Aproximado.'),
 L('lgpd',3,'Permissão de envio (LGPD)',O,'Os contatos aceitaram receber comunicações? Como e quando. Sem permissão, a base não pode ser usada.'),
 t('atualizacao',3,'Atualização da base',O,'Envio único ou recorrente, e a frequência.'),
 t('limpeza',3,'Limpeza da base',P,'Ex.: remover duplicados, inválidos e descadastrados.'),
 t('segmentacao',3,'Segmentação',C,'Grupos que recebem mensagens diferentes.'),
 t('exclusao',3,'Quem não pode receber',C,'Lista de exclusão.'),
 tb('regua',3,'Régua de comunicação',O,'Uma linha por envio, em ordem. Campanha com um envio só: uma linha.',[col('etapa','Etapa','text',0,'1. Apresentação'),col('quando','Quando acontece','text',0,'Dia 1, às 10h'),col('quem','Quem recebe','text',0,'Toda a base'),col('canal','Canal','select',['E-mail','SMS','WhatsApp','Push','Outro']),col('obj','Objetivo','text',0,'Apresentar a campanha')]),
 t('quemsai',3,'Quem sai da régua',C,'Ex.: "quem comprou", "quem se descadastrou".'),
 t('horarios',3,'Horários e intervalos',P,'Ex.: "só entre 8h e 20h; mínimo 2 dias entre envios".'),
 t('ab',3,'Testes A/B',P,''),
 t('ferramenta',3,'Ferramenta de disparo',O,''),
 t('remetente',3,'Remetente padrão',O,'Nome e e-mail.'),
 t('resposta',3,'E-mail de resposta',P,''),
 t('padrao',3,'Padrão de nomes',O,'Ex.: aaaammdd_Cliente_campanha_etapa.'),
 L('utms',3,'Links e UTMs',O,'Destino dos links e parâmetros UTM de cada etapa.'),
 t('dominio',3,'Domínio ou subdomínio de envio',O,'Ex.: news.marcax.com.br.'),
 t('domenvia',3,'O domínio já existe e já envia e-mails?',O,'Sim, Não ou Não sei. Se já envia, por qual ferramenta e se teve problemas de entrega.'),
 t('dns',3,'Quem tem acesso ao DNS',O,'Nome e contato. Sem senhas.'),
 ynn('autent',3,'SPF, DKIM e DMARC já estão configurados?',O,'São exigidos pelos principais provedores para envios em massa.'),
 t('aquecimento',3,'Aquecimento do domínio',C,'Domínio novo começa com envios menores. Há tempo para isso?'),
 t('domlinks',3,'Domínio dos links',P,'Ex.: links.marcax.com.br.'),
 cen(3,'Situações reais e o resultado esperado, incluindo quem não deve receber.'),regras(3),
 D('primeiro',4,'Data do primeiro envio',O,''),
 t('encerramento',4,'Data de encerramento',O,'Data do último envio ou "sem data de fim".'),fixa(4),
 D('prazobase',4,'Prazo para receber a base',C,''),
 D('prazodominio',4,'Prazo para configurar o domínio',C,''),
 t('aprova',4,'Quem aprova a régua e os textos?',O,''),
 t('libera',4,'Quem libera os envios?',O,'Quem dá o "Go" final.'),acomp(4),
 ...fim('Regulamento, exemplo da base (sem dados reais), textos, referências.')],
 chk(A,F,out){const novo=(A.inclui||[]).some(x=>/Base de disparo|Domínio/.test(x));if(novo&&!String(A.contatotec||'').trim())out.push({id:'contatotec',m:'Há base ou domínio novo: informe o contato técnico no cliente.'});
  if(A.autent&&A.autent!=='Sim')out.push({id:'autent',m:'Autenticação do domínio (SPF, DKIM, DMARC) não confirmada: risco de os envios irem para spam.'});
  if(A.prazobase&&A.primeiro&&A.prazobase>A.primeiro)out.push({id:'prazobase',m:'A base chega depois do primeiro envio.'})}};

/* ---------- Apresentação ---------- */
const apres={id:'apres',n:'Apresentação',d:'Comercial, resultados, institucional, treinamento.',secs:secs('05 Prazo'),qs:[
 ...base({solH:'Nome de quem responde por dúvidas sobre esta apresentação.',det:['Área (se for apresentação interna)','Área da agência que vai usar a apresentação.'],cont:'Contato responsável',contH:'Nome e e-mail de quem aprova o conteúdo final.',tit:'Título da apresentação',titH:'O título da capa. Ex.: "Resultados do 3º trimestre".'}),
 ch('tipoapres',1,'Qual é o tipo de apresentação?',O,'',['Comercial ou proposta','Resultados ou relatório','Institucional','Treinamento ou passo a passo','Evento ou palestra','Reunião interna'],{other:1}),
 t('tema',2,'Tema',O,'Sobre o que é, em uma frase.'),
 t('objetivo',2,'Objetivo',O,'O que o público precisa saber, decidir ou fazer ao final.'),
 t('publico',2,'Público',O,'Ex.: diretoria do cliente, time de vendas.'),
 ch('uso',2,'Como será usada?',O,'Muda a quantidade de texto em cada slide.',['Reunião presencial','Reunião online','Evento','Enviada para leitura']),
 t('apresentador',2,'Quem vai apresentar?',C,'',{w:not('uso','Enviada para leitura')}),
 t('duracao',2,'Duração',C,'Ex.: 20 minutos.',{w:not('uso','Enviada para leitura')}),
 L('mensagem',2,'Mensagem principal',O,'O que ninguém pode sair da apresentação sem entender.'),
 ch('identidade',3,'Qual identidade visual usar?',O,'',['Da Indico','Do cliente','De uma campanha específica','Nova identidade']),
 yn('template',3,'Existe template de apresentação?',O,'Se for da Indico, a Criação usa o template padrão.'),
 t('coresevitar',3,'Cores que não são bem-vindas',P,''),
 t('referencias',3,'Referências visuais',P,''),
 L('roteiro',3,'Roteiro',O,'Os assuntos em ordem. Ex.: "1. Contexto; 2. Resultados; 3. Próximos passos".'),
 t('qtdslides',3,'Quantidade de slides',P,'Ex.: "até 15 slides".'),
 t('textos',3,'Textos',O,'Prontos (anexe) ou pedido para o Redator a partir dos materiais.'),
 t('dados',3,'Dados e gráficos',C,'Quais números e de onde vêm. Anexe a planilha ou relatório.'),
 t('imagens',3,'Imagens',C,'Enviadas (anexe) ou buscadas pela Criação (descreva).'),
 t('tom',3,'Tom de voz',O,'Ex.: formal, técnico, inspirador.'),
 t('idioma',3,'Idioma',P,'Se não for português.'),
 mu('materiais',3,'Quais materiais de apoio você vai enviar?',P,'Anexe na etapa de materiais.',['Apresentação anterior sobre o tema','Relatórios, planilhas ou dashboards','Briefings ou especificações','Logos de clientes ou parceiros','Fotos ou vídeos','Documentos técnicos ou propostas']),
 ch('formato',3,'Formato do arquivo',O,'',['Google Slides','PowerPoint','PDF']),
 t('proporcao',3,'Proporção',P,'16:9 ou outra, se for exibida num local específico.'),
 yn('notas',3,'Precisa de notas do apresentador?',P,''),
 t('animacoes',3,'Animações ou vídeos',P,''),
 yn('versaopdf',3,'Precisa de versão PDF leve para envio?',P,''),
 D('prazo',4,'Data em que a apresentação precisa estar pronta',O,''),
 ...fim('Apresentação anterior, relatórios, logos, fotos, documentos.')],
 chk(A,F,out){if(A.identidade&&A.identidade!=='Da Indico')needFiles(A,F,out,'A identidade não é da Indico: anexe logo, paleta, fontes e manual.');if((A.materiais||[]).length)needFiles(A,F,out,'Materiais de apoio foram marcados, mas nenhum arquivo foi anexado.')}};

/* ---------- Integração via API ---------- */
const api={id:'api',n:'Integração via API',d:'API, webhook ou troca de arquivos.',secs:secs(),qs:[
 ...base({solH:'Nome de quem responde por dúvidas sobre esta integração.',contH:'Nome e e-mail de quem decide as regras da integração pelo cliente.',tit:'Nome da integração',titH:'Ex.: "Cadastro de participantes", "Envio de pedidos para o CRM".',
  id0:[t('contatotec',0,'Contato técnico no cliente',O,'Quem responde por dúvidas técnicas da API (TI do cliente ou fornecedor).')]}),
 mu('tipoint',1,'Qual é o tipo de integração?',O,'Marque um ou mais.',['Vamos consumir uma API do cliente ou de terceiros','Vamos disponibilizar uma API nossa','Webhook recebido','Webhook enviado','Troca de arquivos (SFTP, planilha)']),
 t('objetivo',2,'Objetivo da integração',O,'O que precisa resolver.'),
 t('hoje',2,'Como é feito hoje',O,'Ex.: "planilha por e-mail toda segunda"; "não existe hoje".'),
 t('outras',2,'Outras integrações no mesmo período',P,''),
 L('descricao',2,'Descrição da integração',O,'Do começo ao fim: qual sistema envia, qual recebe, quais dados passam e quando.'),
 t('sistemas',3,'Sistemas envolvidos',O,'Origem e destino. Ex.: site, CRM, ERP.'),
 t('doc',3,'Documentação da API',O,'Link ou arquivo (Swagger, Postman, PDF). Se não existir, quem vai explicar.'),
 t('ambientes',3,'Ambientes disponíveis',O,'Homologação e produção, com os endereços.'),
 t('acessos',3,'Quem fornece os acessos',O,'Nome e contato. Não escreva senhas, tokens ou chaves.'),
 t('auth',3,'Tipo de autenticação',O,'Ex.: chave de API, token, OAuth 2.0, certificado. Se não souber, "Não sei".'),
 t('credenciais',3,'Como as credenciais serão entregues',O,'Canal seguro (ex.: cofre de senhas). Nunca no briefing.'),
 t('rede',3,'Restrições de rede',C,'Ex.: IP fixo, VPN.'),
 t('pessoais',3,'Dados pessoais trafegados',O,'Quais dados pessoais passam. Há dados sensíveis (LGPD)?'),
 tb('chamadas',3,'Chamadas e eventos',O,'Uma linha por chamada. Se não souber os detalhes técnicos, descreva o que precisa acontecer.',[col('cham','Chamada ou evento','text',0,'Cadastro de participante'),col('sentido','Sentido','select',['Nós enviamos','Nós consultamos','Recebemos','Nos avisam (webhook)']),col('faz','O que faz','text',0,'Envia nome, CPF, e-mail; recebe ID'),col('quando','Quando acontece','text',0,'No opt-in')]),
 t('identificador',3,'Identificador único',O,'Ex.: CPF, e-mail, ID do cliente, número do pedido.'),
 L('campos',3,'Campos e formatos',O,'Campos de cada chamada, obrigatoriedade e formato. Pode anexar.'),
 t('formatomsg',3,'Formato da mensagem',P,'JSON, XML, CSV.'),
 t('exemplos',3,'Exemplos de envio e resposta',P,'Anexe, sem dados pessoais reais.'),
 t('quando',3,'Quando a integração roda',O,'Tempo real, a cada intervalo ou horário fixo.'),
 t('volume',3,'Volume esperado',O,'Média e pico por dia.'),
 t('limites',3,'Limites da API',C,''),
 t('carga',3,'Carga inicial',C,'Registros antigos a importar: quantidade e período.'),
 t('falha',3,'O que fazer quando a chamada falha',O,'Ex.: "tentar a cada 15 minutos, até 3 vezes".'),
 t('avisado',3,'Quem é avisado em caso de erro',O,''),
 t('log',3,'Registro das chamadas (log)',P,''),
 t('codigos',3,'Códigos de erro da API',P,''),
 cen(3,'Situações reais e o resultado esperado, incluindo os casos de erro.'),sac(3),regras(3),
 D('homolog',4,'Data para testes (homologação)',O,''),
 t('producao',4,'Data de entrada em produção',O,'Data ou "A definir" e até quando será decidida.'),fixa(4),
 t('janela',4,'Janela para publicação',P,''),
 t('testes',4,'Responsável pelos testes no cliente',O,''),
 t('aprova',4,'Quem aprova a ida para produção?',O,''),acomp(4),
 ...fim('Documentação da API, exemplos de payload sem dados reais, diagramas.')],
 chk(A,F,out){if(A.homolog&&/^\d{4}-\d\d-\d\d$/.test(A.producao||'')&&A.producao<A.homolog)out.push({id:'producao',m:'A produção está antes da homologação.'})}};

/* ---------- Benefício ---------- */
const beneficio={id:'beneficio',n:'Inserção de benefício',d:'Um benefício ou parceiro no programa.',secs:['01 Identificação','02 Benefício','','','','06 Materiais'],qs:[
 ...base({solH:'Nome de quem responde por dúvidas sobre este benefício.',det:['Plataforma ou programa','Onde o benefício vai aparecer.'],cont:'Contato responsável',contH:'Nome e e-mail de quem aprova pelo cliente ou pelo parceiro.',noPri:1,
  tit:'Título do benefício',titH:'Chamada curta em destaque no card. Ex.: "20% de desconto em todo o site". Um briefing por benefício.'}),
 t('nomeben',1,'Nome do benefício ou parceiro',O,'Ex.: "Loja X".'),
 L('descricao',1,'Descrição',O,'O que o participante ganha, em poucas frases.'),
 L('modo',1,'Modo de uso',O,'Passo a passo. Ex.: "1. Acesse pelo link; 2. Escolha os produtos; 3. Use o código no carrinho".'),
 t('resgate',1,'Link para resgate ou código',O,'Link, código único ou códigos individuais. Lista de códigos vai por canal seguro, nunca aqui.'),
 t('vigencia',1,'Vigência',O,'Início e fim, ou "sem data de fim".'),
 t('quemusa',1,'Quem pode usar',C,'Ex.: "só participantes nível Ouro".'),
 t('pontos',1,'Pontos necessários',C,'Se houver troca por pontos.'),
 L('regras',1,'Regras e aplicação',O,'Condições de uso, onde se aplica (site, loja, app) e exceções. Se não houver, "Nenhuma".'),
 ...fim('Imagem ou logo do parceiro na maior resolução (obrigatório).')],
 chk(A,F,out){needFiles(A,F,out,'Anexe a imagem ou o logo do parceiro.')}};

/* ---------- Bucket ---------- */
const bucket={id:'bucket',n:'Bucket',d:'Espaço de armazenamento e acessos.',secs:['01 Identificação','02 Bucket','','','','06 Materiais'],qs:[
 ...base({solH:'Nome de quem responde por dúvidas sobre este bucket.',det:['Uso específico','Se o bucket for de uma frente específica do projeto.'],noCont:1,noPri:1,tit:'Nome do bucket',titH:'Só letras minúsculas, números e hífen. Ex.: cliente-projeto-arquivos.'}),
 L('funcao',1,'Função do bucket',O,'Para que vai servir. Ex.: guardar bases do cliente, receber arquivos de uma integração.'),
 tb('acessos',1,'Quem terá acesso?',O,'Uma linha por pessoa.',[col('nome','Nome'),col('email','E-mail'),col('tipo','Tipo de acesso','select',['Leitura','Leitura e escrita','Administrador'])])],
 chk(A,F,out){if(A.titulo&&!/^[a-z0-9-]+$/.test(A.titulo))out.push({id:'titulo',m:'O nome do bucket deve ter só letras minúsculas, números e hífen.'});(A.acessos||[]).forEach((r,i)=>{if(r.nome&&!/@/.test(r.email||''))out.push({id:'acessos',m:`Acesso ${i+1}: e-mail inválido ou vazio.`})})}};

return[pecas,lp,dash,missao,email,campanha,apres,api,beneficio,bucket];
})();
