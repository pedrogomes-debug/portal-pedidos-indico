// Modelos de briefing (versão enxuta): perguntas por tipo, na ordem do passo a passo.
// s = seção (0 Identificação, 1 Classificação, 2 Contextualização, 3 Detalhamento, 4 Prazos, 5 Materiais)
// r = 'obr' | 'opt' | 'cond'. w = só aparece quando a função devolve true. att = aceita anexo.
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
const isForm=A=>A.form==='Sim'||A.acao==='Preencher um formulário';
const not=(k,v)=>A=>!!A[k]&&A[k]!==v;
const PRI=['Baixa','Média','Alta','Crítica'],SAC=['Baixa','Média','Alta'],IMG=['Enviadas pelo cliente','Buscadas pela Criação','As duas'];

function base(o){return[
 t('solicitante',0,'Quem está solicitando?',O,'Nome e sobrenome de quem responde por dúvidas sobre esta demanda. Só letras.',{name:1}),
 q('email',0,'Qual é o seu e-mail?','email',O,'Usado para enviar o protocolo e pedir complementos.'),
 q('cliente',0,'Qual é o projeto?','project',O,'O briefing fica guardado neste projeto no portal.'),
 ...(o.det?[t('projeto',0,o.det[0],P,o.det[1])]:[]),
 ...(o.noCont?[]:[t('contato',0,o.cont||'Quem aprova pelo cliente?',O,o.contH||'Nome e e-mail.')]),
 ...(o.id0||[]),
 t('titulo',1,o.tit||'Dê um título curto para a demanda',O,o.titH||''),
 ...(o.noPri?[]:[ch('prioridade',1,'Qual a prioridade, na sua visão?',O,'A prioridade final é definida na triagem.',PRI)])]}
const fim=()=>[q('anexos',5,'Outros materiais','files',P,'Algum arquivo que não entrou nas perguntas anteriores? Anexe e descreva o que é cada um.')];
const extra=(s,itens)=>L('extra',s,'Mais alguma coisa?',P,'Use se fizer diferença para a entrega: '+itens+'.',{att:1});
const cen=(s,h)=>tb('cenarios',s,'Cenários',O,h||'Situações reais e o resultado esperado, incluindo o que não deve acontecer. Uma linha por cenário.',[col('cen','Cenário','text',0,'Ex.: participante faz a ação duas vezes no mesmo dia'),col('res','Resultado esperado','text',0,'Ex.: pontua só a primeira')]);
const regras=(s,h,x)=>L('regras',s,'Regras de negócio e exceções',O,h||'Regras que a entrega precisa respeitar, com as exceções ("exceto quando..."). Se não houver, escreva "Nenhuma".',x);
const fixa=s=>t('fixa',s,'A data é fixa?',O,'Sim ou Não. Se sim, o motivo. Ex.: "Início da campanha em 01/12".');
const idv=(s,extraH)=>[L('identidade',s,'Identidade visual',O,'Qual marca ou campanha usar, as cores principais (HEX) e o que evitar (cores, estilos, elementos). Anexe logo, paleta, fontes'+(extraH||'')+'.',{att:1}),
 yn('manual',s,'Existe manual de marca?',O,'Se sim, anexe aqui.',{att:'Sim'})];
const tom=(s,pub)=>t('tom',s,'Tom de voz',O,`Como a marca fala (ex.: descontraído, técnico, acolhedor), como tratar ${pub||'o público'} e palavras ou assuntos a evitar. Se houver guia, anexe.`,{att:1});
const imgs=s=>[ch('imagens',s,'As imagens serão enviadas ou buscadas pela Criação?',O,'Se enviadas, anexe aqui na maior resolução.',IMG,{att:'!Buscadas pela Criação'}),
 L('imgdesc',s,'O que as imagens devem mostrar?',O,'Pessoas, produto, ambiente, clima.',{w:not('imagens','Enviadas pelo cliente')})];
const refs=(s,r)=>L('referencias',s,'Referências',r||O,'O que seguir como inspiração (link, print ou arquivo) e o que gosta em cada um. Inclua também o que não quer ver.',{att:1});
const has=(A,k,list)=>(A[k]||[]).some(r=>list.includes(r.tipo));
const needFiles=(A,F,out,msg,qid)=>{const ok=qid?F.some(x=>x.q===qid):(F.length||String(A.anexos||'').trim());if(!ok)out.push({id:qid||'anexos',m:msg})};
const idCheck=(A,F,out)=>{if(A.manual==='Sim')needFiles(A,F,out,'Existe manual de marca, mas ele não foi anexado.','manual');if(A.imagens&&A.imagens!=='Buscadas pela Criação')needFiles(A,F,out,'As imagens serão enviadas, mas nenhuma foi anexada.','imagens')};
const secs=a=>['01 Identificação','02 Classificação','03 Contextualização','04 Detalhamento',a||'05 Prazos e aprovação','06 Materiais'];

/* ---------- Peças de criação ---------- */
const PT=['Post estático para feed','Carrossel','Stories (estático ou animado)','Reels','GIF ou animação curta','Capa de Reels ou de destaque','Post para LinkedIn ou Facebook','Banner para site, e-mail ou anúncio','Outro'];
const ANIM=['Stories (estático ou animado)','Reels','GIF ou animação curta'],SEQ=['Carrossel','Stories (estático ou animado)','Reels'];
const pecas={id:'pecas',n:'Peças de criação',d:'Posts, carrossel, Stories, Reels, GIF, banners.',secs:secs('05 Impactos'),qs:[
 ...base({titH:'Ex.: "Posts Black Friday 2026".',id0:[D('entrega',0,'Data final de entrega',O,'Prazo para tudo estar pronto. A publicação de cada peça vai na tabela de peças.')]}),
 tb('pecas',1,'Quais peças são necessárias?',O,'Uma linha por peça. Desdobramento da mesma arte entra aqui; peça nova pede outro briefing.',
  [col('tipo','Tipo','select',PT),col('formato','Formato / rede','text',0,'Feed Instagram 4:5'),col('qtd','Qtd.','number'),col('data','Publicação','date'),col('obs','Observação','text',0,'Ex.: versão Stories 9:16')]),
 ch('objetivo',2,'Qual é o objetivo das peças?',O,'',['Divulgar','Engajar','Vender','Informar','Levar tráfego para um link'],{other:1}),
 ch('veic',2,'Publicação orgânica ou patrocinada?',O,'Anúncios têm regras próprias de texto e área segura.',['Orgânica','Anúncio','As duas']),
 L('contexto',2,'Contexto e mensagem',O,'Por que agora, o que precisa ser comunicado (oferta, produto, evento) e o diferencial.'),
 L('publico',2,'Quem é o público?',O,'Perfil, momento de vida, o que valoriza e o que faria parar de rolar o feed.'),
 L('textos',3,'Textos da arte',O,'Título (a frase lida em segundos), texto de apoio, CTA (ex.: "Link na bio") e informações obrigatórias (preço, data, @, aviso legal). Pode ser rascunho.'),
 L('ordem',3,'Ordem dos slides ou quadros',C,'O que aparece em cada slide, em ordem. Ex.: "1. Capa; 2. Problema; 3. Solução; 4. CTA".',{w:A=>has(A,'pecas',SEQ)}),
 L('animacao',3,'Animação',C,'Duração, o que se move, música ou áudio (a peça deve funcionar sem som) e se precisa de legenda.',{w:A=>has(A,'pecas',ANIM),att:1}),
 ...idv(3,' ou template de feed'),tom(3),
 L('legenda',3,'Legenda do post',C,'Texto pronto ou pedido para o Redator, com hashtags, menções e link de destino.',{att:1}),
 ...imgs(3),refs(3),
 regras(3,'Validade da oferta, preços, regulamento, regras do setor e o que não pode ser divulgado. Se não houver, escreva "Nenhuma".'),
 extra(3,'meta, tamanho fora do padrão, formato do arquivo, elementos que não podem ser cortados, direitos de uso de foto ou música'),
 L('impactos',4,'O que acontece se as peças atrasarem?',O,'Ex.: anúncio parado, data perdida. Cite LPs, e-mails ou campanhas ligadas.'),
 ...fim()],
 chk(A,F,out){(A.pecas||[]).forEach((r,i)=>{if(!r.tipo)return;if(A.entrega&&r.data&&r.data<A.entrega)out.push({id:'pecas',m:`Peça ${i+1}: publicação antes da data final de entrega.`});if(!r.formato)out.push({id:'pecas',m:`Peça ${i+1}: falta o formato ou a rede.`});if(r.tipo==='Outro'&&!r.obs)out.push({id:'pecas',m:`Peça ${i+1}: descreva o tipo "Outro" na observação.`})});idCheck(A,F,out)}};

/* ---------- Nova LP ---------- */
const lp={id:'lp',n:'Nova LP ou site',d:'Landing page, site, formulário, medição e dashboard.',secs:secs('05 Impactos e prazos'),qs:[
 ...base({tit:'Título da LP',titH:'Ex.: "LP Black Friday 2026".'}),
 ch('intencao',2,'Qual é a intenção da LP?',O,'',['Geração de leads','Venda','Explicação de um processo'],{other:1}),
 ch('acao',2,'O que o visitante deve fazer?',O,'Escolha a ação principal ou descreva outra.',['Preencher um formulário','Comprar','Baixar um material'],{other:1,att:'Preencher um formulário',attL:'Envie a planilha com os campos do formulário',dl:{file:'modelo-campos-formulario.xlsx',name:'Modelo - Campos do formulário (LP).xlsx'}}),
 L('contexto',2,'Contexto e problema',O,'Por que agora, qual problema ou oportunidade resolve, a oferta e o diferencial.'),
 L('publico',2,'Quem é o público?',O,'Perfil, dores que a oferta resolve e dúvidas ou objeções antes de agir.'),
 ...idv(3),
 yn('wireframe',3,'Existe layout ou wireframe pronto?',O,'Se sim, cole o link do Figma ou anexe.',{att:'Sim'}),
 refs(3,P),
 L('esperado',3,'Como deve ser a LP?',O,'As seções em ordem e o que cada uma mostra, o que acontece em cada clique e o que muda no celular. Se não souber, descreva o indispensável e o UX/UI propõe.'),
 L('conteudo',3,'Conteúdo principal',O,'Headline, benefícios em ordem de importância e o botão principal (texto e destino). Se os textos estiverem prontos, anexe.',{att:1}),
 tom(3,'o visitante'),
 L('legais',3,'Textos legais e privacidade (LGPD)',C,'Termos, regulamento, rodapé e a política de privacidade, obrigatória se a LP coletar dados.',{att:1}),
 ...imgs(3),
 yn('form',3,'A LP terá formulário?',O,'',{w:A=>A.acao!=='Preencher um formulário'}),
 L('formdet',3,'Como funciona o formulário?',O,'Se já enviou a planilha na pergunta da ação, complete só o que faltar. Senão, escreva aqui ou anexe uma planilha (Excel) com todos os campos: nome do campo, se é obrigatório e o formato (texto, e-mail, telefone, lista). Informe também a caixa de consentimento LGPD, o que acontece após o envio e para onde vão os dados.',{w:isForm,att:1,orFile:['formdet','acao'],dl:{file:'modelo-campos-formulario.xlsx',name:'Modelo - Campos do formulário (LP).xlsx'}}),
 L('dominio',3,'Domínio e acessos',O,'Endereço completo, se já existe e está ativo (ou quem vai comprar), quem libera o DNS e os acessos. Não escreva senhas.'),
 t('integracao',3,'Integração com algum sistema?',O,'Não, ou qual e o que envia/recebe. Ex.: leads para o CRM.'),
 yn('ga',3,'A LP será medida no Google Analytics?',O,''),
 mu('tags',3,'O que precisa ser medido?',O,'',['Visitas à página','Cliques em botões','Cliques em links','Formulários enviados','Formulários iniciados e não enviados','Até onde o visitante rola a página','Origem das visitas (UTMs)'],{w:is('ga','Sim')}),
 L('tagdet',3,'Detalhe da medição',O,'Para cada item, qual elemento e o que quer saber. Informe também a conta do GA (ID) e quem dá o acesso.',{w:is('ga','Sim')}),
 yn('dash',3,'Será necessário um dashboard?',O,'Se for um dashboard grande, use também o briefing de Dashboard.'),
 L('dashdet',3,'O que o dashboard deve mostrar?',O,'KPIs (visitas, leads, conversão, origem...), gráficos, quem acessa (e-mails) e a frequência de atualização.',{w:is('dash','Sim')}),
 regras(3,'Validade da oferta, preços, regiões ou públicos atendidos e o que não pode ser divulgado. Se não houver, escreva "Nenhuma".'),
 extra(3,'meta, como o visitante chega (e-mail, anúncio...), UTMs, imagens que não podem ser cortadas no celular, como é feito hoje'),
 L('impactos',4,'O que acontece se a LP atrasar?',O,'Ex.: mídia comprada sem destino. Cite e-mails, peças ou campanhas ligadas.'),
 D('golive',4,'Data para ir ao ar',O,''),fixa(4),
 t('go',4,'Quem dá o "Go" para publicar?',O,'Nome e e-mail.'),
 ...fim()],
 chk(A,F,out){idCheck(A,F,out);if(isForm(A)&&!/privacidade|lgpd/i.test((A.legais||'')+(A.formdet||''))&&!F.some(x=>x.q==='legais'))out.push({id:'legais',m:'A LP terá formulário, mas falta a política de privacidade (LGPD). Sem ela a LP não pode ser publicada.'})}};

/* ---------- Dashboard ---------- */
const IND=['Site/LP: visitas e visitantes','Site/LP: funil e conversão','Site/LP: origem e dispositivo','E-mail: entrega e bounces','E-mail: aberturas e cliques','E-mail: opt-out','E-mail: resultado por etapa e assunto (A/B)',
 'Leads: totais, origem e local','Leads: perfil e opt-in','Pontos: participantes por nível e tipo','Pontos: transações e saldos','Pontos: resgates e pedidos','Mídia paga: investimento, CPC, CPL','Vendas: receita e ticket médio'];
const dash={id:'dash',n:'Dashboard',d:'Painel de resultados ou de consulta.',secs:secs(),qs:[
 ...base({tit:'Título do dashboard',titH:'Ex.: "Cliente – Disparos".'}),
 ch('tipodash',1,'Que tipo de dashboard?',O,'Resultados: números e gráficos. Consulta: listas de registros.',['Resultados','Consulta','Os dois']),
 L('objetivo',2,'O que será acompanhado e para quê?',O,'LP, régua, campanha, programa de pontos... (com link ou protocolo) e o objetivo. Ex.: comparar etapas da régua.'),
 L('publico',2,'Quem vai usar?',O,'Quem acessa (nome e e-mail), se o cliente terá acesso, com que frequência e quais decisões cada um toma.'),
 t('freq',3,'Frequência de atualização',O,'Ex.: tempo real, diária, semanal.'),
 L('fontes',3,'De onde vêm os dados?',O,'Ferramentas e bases (GA, disparador, CRM, arquivos do cliente), como se ligam (CPF, e-mail, ID) e o padrão de nomes das campanhas. Anexe exemplos sem dados reais.',{att:1}),
 tb('paginas',3,'Estrutura: uma linha por página',O,'Se não souber, descreva o indispensável e o BI propõe.',[col('pag','Página','text',0,'Ex.: Performance'),col('mostra','O que mostra','text',0,'Resultado por etapa'),col('formato','Formato','text',0,'Números, gráficos'),col('filtros','Filtros','text',0,'Período, etapa')]),
 mu('indicadores',3,'Quais indicadores?',O,'Marque todos. Metas vão no campo de cálculos.',IND),
 yn('listas',3,'Terá listas de consulta?',O,'Ex.: leads, pontos, pedidos.'),
 L('listadet',3,'Como são as listas?',O,'Colunas, busca por quais campos, totais e ordem padrão.',{w:is('listas','Sim')}),
 L('calculos',3,'Cálculos e decisões',O,'Como cada número é calculado e para que serve. Ex.: "taxa de abertura = aberturas ÷ entregues".'),
 regras(3,'Dados pessoais que não podem aparecer ou devem ser mascarados (LGPD), o que o cliente não pode ver, registros a excluir. Se não houver, escreva "Nenhuma".'),
 extra(3,'meta, filtros gerais, comparações, gráficos preferidos, período padrão, dashboard de referência'),
 D('prazo',4,'Data para estar pronto',O,''),
 t('aprova',4,'Quem aprova?',O,'Nome e e-mail.'),
 ...fim()],
 chk(A,F,out){if(/CPF|CNPJ|telefone|e-mail/i.test((A.listadet||'')+(A.fontes||''))&&/^nenhuma\.?$/i.test(String(A.regras||'').trim()))out.push({id:'regras',m:'Há dados pessoais nas listas ou fontes, mas nenhuma regra de acesso ou mascaramento (LGPD).'})}};

/* ---------- Missão ---------- */
const missao={id:'missao',n:'Missão',d:'Forma de ganhar pontos no programa.',secs:secs(),qs:[
 ...base({contH:'Nome e e-mail de quem decide as regras da missão.',tit:'Nome da missão',titH:'Como aparece para o participante e no extrato.'}),
 mu('tipomissao',1,'Qual é o tipo de missão?',O,'',['Bônus por data ou campanha','Bônus de entrada (opt-in)','Indicação','Ação fora do programa','Meta de uso','Multiplicador']),
 t('objetivo',2,'Objetivo da missão',O,'O comportamento que quer gerar.'),
 L('descricao',2,'Descrição da missão',O,'Do ponto de vista do participante: o que faz, o que ganha e quando ganha.'),
 L('quem',3,'Quem participa?',O,'Perfis elegíveis, quem fica de fora (e se vê a missão), se vale para existentes e/ou novos (data de corte), ações antes do opt-in e quem tem mais de um acesso.'),
 L('mecanica',3,'O que conclui a missão?',O,'A ação exata, etapas e como aparece o progresso ("1 de 2 = 50%").'),
 ch('comosabe',3,'Como o sistema sabe que a ação foi feita?',O,'',['Base recorrente','Base separada enviada pelo cliente','Ação dentro do app','Carga manual de pontos'],{other:1}),
 L('basenova',3,'Base de dados nova',O,'Quem envia, frequência, campos e o que fazer se atrasar. Anexe um exemplo sem dados reais.',{w:A=>/separada/.test(A.comosabe||''),att:1}),
 t('pontos',3,'Recompensa',O,'Pontos fixos ou multiplicador, e a quantidade ou regra. Ex.: "3.500 pontos".'),
 t('recebe',3,'Quem recebe?',O,'Ex.: só quem conclui; indicador e indicado.'),
 L('regrasrec',3,'Quando e quantas vezes ganha?',O,'Quando os pontos são creditados, quantas vezes pode ganhar, casos no mesmo dia, prazos e validade.'),
 mu('telas',3,'O que aparece para o participante?',O,'',['Só a linha no extrato','Banner na home','Pop-up','Card na seção de missões','Barra de progresso','Tela própria','Campo para código','Mensagem para compartilhar','Aviso na home']),
 L('textos',3,'Textos e artes',O,'Textos prontos ou pedido ao Redator, quem vê cada item, e se aparece na lista de missões. Artes: abra o briefing de Peças.',{att:1}),
 L('extrato',3,'Como aparece no extrato?',O,'Nome, descrição e quantas linhas. Ex.: "Dia do Cliente – pontos dobrados pela compra 123".'),
 cen(3),
 regras(3,0,{att:1}),
 extra(3,'campanha ou data relacionada, outras missões no período, meta, situações para o SAC, ações em datas específicas'),
 t('inicio',4,'Início e fim',O,'Datas ou "A definir" (e até quando será decidido). Ex.: "01/03 a 31/03".'),fixa(4),
 t('aprova',4,'Quem aprova a missão?',O,'Nome e e-mail, no cliente e internamente.'),
 ...fim()],
 chk(A,F,out){if((A.cenarios||[]).filter(r=>r.cen).length<2)out.push({id:'cenarios',m:'Descreva pelo menos dois cenários, incluindo um caso que não deve pontuar.'});
  if((A.tipomissao||[]).some(x=>/Indicação/.test(x))&&!/indic/i.test(A.recebe||''))out.push({id:'recebe',m:'É uma missão de indicação: diga se indicador e indicado recebem.'})}};

/* ---------- E-mail ---------- */
const email={id:'email',n:'E-mail',d:'E-mail, newsletter e transacional.',secs:secs(),qs:[
 ...base({tit:'Nome do e-mail',titH:'Copie o nome da tarefa na ferramenta de gestão, se houver.'}),
 ch('tipoemail',1,'Qual é o tipo de e-mail?',O,'',['E-mail marketing','Newsletter','Transacional','Sequência ou régua','Comunicado interno'],{other:1}),
 tb('emails',1,'Quais e-mails?',O,'Uma linha por e-mail.',[col('nome','E-mail','text',0,'Ex.: "Vem aí"'),col('assunto','Assunto','text',0,'Rascunho'),col('data','Disparo','date'),col('hora','Horário','text',0,'7h'),col('obs','Observação','text',0,'Repique para quem não abriu')]),
 L('objetivo',2,'Objetivo e ação esperada',O,'Por que o e-mail vai ser enviado e o que quem recebe deve fazer.'),
 L('contexto',2,'Contexto e mensagem',O,'Por que agora, a oferta ou o evento, e o que precisa ficar claro.'),
 L('publico',3,'Quem recebe?',O,'Perfil, de onde vem a base e quem não deve receber (ex.: descadastrados).'),
 L('disparo',3,'Configuração do disparo',O,'Ferramenta, nome no disparador (aaaammdd_Cliente_nome), remetente (nome e e-mail) e quem recebe o teste.'),
 L('textos',3,'Conteúdo',O,'Título, blocos em ordem, textos (prontos ou pedido ao Redator), botões com links/UTM e informações obrigatórias (validade, regulamento, link de descadastro).',{att:1}),
 L('identidade',3,'Identidade visual',O,'Marca ou KV da campanha, cores principais e o que evitar. Anexe manual, logo e template de e-mail, se houver.',{att:1}),
 tom(3,'quem recebe'),...imgs(3),
 ch('entregavel',3,'O que deve ser entregue?',O,'',['HTML pronto para a ferramenta','Imagens para montar na ferramenta','Layout só para aprovação']),
 cen(3,'Situações de envio e o resultado esperado, incluindo quem não deve receber.'),regras(3),
 extra(3,'referências, campanha relacionada, outros envios no período, meta, tamanho da base, pré-cabeçalho, teste A/B, personalização, exigências técnicas, direitos de uso'),
 D('entrega',4,'Data de entrega do e-mail',O,'Quando precisa estar aprovado e pronto para disparo.'),fixa(4),
 t('aprova',4,'Quem aprova e quem libera o disparo?',O,'Nome e e-mail de cada um, no cliente e internamente.'),
 ...fim()],
 chk(A,F,out){(A.emails||[]).forEach((r,i)=>{if(r.nome&&A.entrega&&r.data&&r.data<A.entrega)out.push({id:'emails',m:`E-mail ${i+1}: disparo antes da data de entrega.`})});
  if(A.imagens&&A.imagens!=='Buscadas pela Criação')needFiles(A,F,out,'As imagens serão enviadas, mas nenhuma foi anexada.','imagens');
  if(A.tipoemail!=='Transacional'&&!/descadastr|opt.?out/i.test((A.publico||'')+(A.textos||'')+(A.regras||'')))out.push({id:'textos',m:'Confirme o link de descadastro e a exclusão de descadastrados.'})}};

/* ---------- Campanha ---------- */
const campanha={id:'campanha',n:'Campanha',d:'E-mail, régua de envios, base, domínio e ferramenta.',secs:secs(),qs:[
 ...base({contH:'Nome e e-mail de quem decide e aprova a campanha.',tit:'Nome da campanha',titH:'Ex.: "Black Friday 2026".',
  id0:[t('contatotec',0,'Contato técnico no cliente',C,'Quem cuida da base e do domínio. Obrigatório se houver base ou domínio novo.')]}),
 mu('inclui',1,'O que a campanha inclui?',O,'Cada peça tem também o seu próprio briefing.',['E-mails avulsos','Régua de comunicação','SMS ou WhatsApp','Base de disparo nova ou atualizada','Domínio de envio novo','LP ou site','Peças para redes sociais','Dashboard de resultados']),
 L('objetivo',2,'Objetivo e ação esperada',O,'O resultado que a campanha quer gerar e o que quem recebe deve fazer.'),
 L('descricao',2,'Descrição da campanha',O,'A oferta, o produto ou o evento, para quem é, por que agora e o período.'),
 L('base',3,'Base de disparo',O,'Origem, campos, tamanho, se é envio único ou recorrente e como será enviada (canal seguro, nunca e-mail aberto).'),
 L('lgpd',3,'Permissão de envio (LGPD)',O,'Os contatos aceitaram receber comunicações? Como e quando. Sem permissão, a base não pode ser usada.'),
 L('segmentacao',3,'Segmentação e exclusões',C,'Grupos que recebem mensagens diferentes e quem não pode receber.'),
 tb('regua',3,'Régua de comunicação',O,'Uma linha por envio, em ordem.',[col('etapa','Etapa','text',0,'1. Apresentação'),col('quando','Quando','text',0,'Dia 1, 10h'),col('quem','Quem recebe','text',0,'Toda a base'),col('canal','Canal','select',['E-mail','SMS','WhatsApp','Push','Outro']),col('obj','Objetivo','text',0,'Apresentar')]),
 t('quemsai',3,'Quem sai da régua?',C,'Ex.: quem comprou, quem se descadastrou.'),
 L('envio',3,'Ferramenta e envio',O,'Ferramenta, remetente (nome e e-mail), padrão de nomes dos envios e links com UTM.'),
 L('dominio',3,'Domínio de envio',O,'Endereço, se já existe e envia e-mails, quem tem acesso ao DNS. Não escreva senhas.'),
 ynn('autent',3,'SPF, DKIM e DMARC já estão configurados?',O,'Exigidos pelos principais provedores para envio em massa.'),
 cen(3,'Situações reais e o resultado esperado, incluindo quem não deve receber.'),
 regras(3,'Validade da oferta, regulamento, limite de envios por pessoa. Anexe o regulamento, se houver. Se não houver regras, escreva "Nenhuma".',{att:1}),
 extra(3,'meta, outras campanhas no período, horários permitidos, testes A/B, limpeza da base, aquecimento do domínio, domínio dos links, acompanhamento em dashboard'),
 D('primeiro',4,'Data do primeiro envio',O,''),
 t('encerramento',4,'Data de encerramento',O,'Último envio ou "sem data de fim".'),fixa(4),
 t('prazos',4,'Prazos de base e domínio',C,'Quando a base precisa chegar e o DNS estar configurado.'),
 t('aprova',4,'Quem aprova e quem libera os envios?',O,'Nome e e-mail de cada um.'),
 ...fim()],
 chk(A,F,out){if((A.inclui||[]).some(x=>/Base de disparo|Domínio/.test(x))&&!String(A.contatotec||'').trim())out.push({id:'contatotec',m:'Há base ou domínio novo: informe o contato técnico no cliente.'});
  if(A.autent&&A.autent!=='Sim')out.push({id:'autent',m:'SPF, DKIM e DMARC não confirmados: risco de os envios irem para spam.'})}};

/* ---------- Apresentação ---------- */
const apres={id:'apres',n:'Apresentação',d:'Comercial, resultados, institucional, treinamento.',secs:secs('05 Prazo'),qs:[
 ...base({det:['Área (se for interna)','Área da agência que vai usar a apresentação.'],contH:'Nome e e-mail de quem aprova o conteúdo final.',tit:'Título da apresentação',titH:'O título da capa.'}),
 ch('tipoapres',1,'Qual é o tipo de apresentação?',O,'',['Comercial ou proposta','Resultados ou relatório','Institucional','Treinamento','Evento ou palestra','Reunião interna'],{other:1}),
 L('objetivo',2,'Tema e objetivo',O,'Sobre o que é e o que o público precisa saber, decidir ou fazer ao final.'),
 t('publico',2,'Para quem?',O,'Ex.: diretoria do cliente, time de vendas.'),
 ch('uso',2,'Como será usada?',O,'Muda a quantidade de texto por slide.',['Reunião presencial','Reunião online','Evento','Enviada para leitura']),
 t('apresentacao',2,'Quem apresenta e por quanto tempo?',C,'Ex.: "Ana, 20 minutos".',{w:not('uso','Enviada para leitura')}),
 L('mensagem',2,'Mensagem principal',O,'O que ninguém pode sair sem entender.'),
 ch('identidade',3,'Qual identidade visual?',O,'Se não for da Indico, anexe logo, paleta, fontes e manual.',['Da Indico','Do cliente','De uma campanha','Nova identidade'],{att:'!Da Indico'}),
 L('roteiro',3,'Roteiro',O,'Os assuntos em ordem e a quantidade aproximada de slides. Se não souber, a Criação propõe.'),
 L('textos',3,'Textos, dados e imagens',O,'Textos prontos ou pedido ao Redator, números e gráficos (de onde vêm) e imagens. Anexe planilhas, relatórios e a apresentação anterior.',{att:1}),
 t('tom',3,'Tom de voz',O,'Ex.: formal, técnico, inspirador.'),
 ch('formato',3,'Formato do arquivo',O,'',['Google Slides','PowerPoint','PDF']),
 extra(3,'template, referências visuais, cores a evitar, idioma, proporção, notas do apresentador, animações, versão PDF para envio'),
 D('prazo',4,'Data para estar pronta',O,''),
 ...fim()],
 chk(A,F,out){if(A.identidade&&A.identidade!=='Da Indico')needFiles(A,F,out,'A identidade não é da Indico: anexe logo, paleta, fontes e manual.','identidade')}};

/* ---------- Integração via API ---------- */
const api={id:'api',n:'Integração via API',d:'API, webhook ou troca de arquivos.',secs:secs(),qs:[
 ...base({contH:'Nome e e-mail de quem decide as regras.',tit:'Nome da integração',titH:'Ex.: "Cadastro de participantes".',
  id0:[t('contatotec',0,'Contato técnico no cliente',O,'Quem responde pela API (TI do cliente ou fornecedor).')]}),
 mu('tipoint',1,'Qual é o tipo de integração?',O,'',['Consumir API do cliente ou de terceiros','Disponibilizar API nossa','Webhook recebido','Webhook enviado','Troca de arquivos (SFTP, planilha)']),
 L('objetivo',2,'Objetivo e como é hoje',O,'O que a integração resolve e como o processo é feito hoje.'),
 L('descricao',2,'Descrição da integração',O,'Do começo ao fim: quem envia, quem recebe, quais dados e quando.'),
 L('sistemas',3,'Sistemas e ambientes',O,'Sistemas de origem e destino, e os endereços de homologação e produção.'),
 t('doc',3,'Documentação da API',O,'Link ou arquivo (Swagger, Postman, PDF). Se não existir, quem vai explicar.',{att:1}),
 L('acesso',3,'Autenticação e acessos',O,'Tipo de autenticação (chave, token, OAuth...), quem fornece os acessos, por qual canal seguro e restrições de rede. Nunca escreva senhas ou tokens aqui.'),
 t('pessoais',3,'Dados pessoais trafegados',O,'Quais dados pessoais passam e se há dados sensíveis (LGPD).'),
 tb('chamadas',3,'Chamadas e eventos',O,'Uma linha por chamada.',[col('cham','Chamada ou evento','text',0,'Cadastro de participante'),col('sentido','Sentido','select',['Nós enviamos','Nós consultamos','Recebemos','Nos avisam (webhook)']),col('faz','O que faz','text',0,'Envia CPF; recebe ID'),col('quando','Quando','text',0,'No opt-in')]),
 L('campos',3,'Identificador e campos',O,'O dado que identifica o registro nos dois sistemas e os campos de cada chamada (formato, obrigatoriedade). Pode anexar.',{att:1}),
 t('frequencia',3,'Frequência e volume',O,'Tempo real ou intervalo, e registros por dia (média e pico).'),
 L('erros',3,'Erros e alertas',O,'O que fazer quando a chamada falha e quem é avisado.'),
 cen(3,'Situações reais e o resultado esperado, incluindo os casos de erro.'),regras(3),
 extra(3,'outras integrações no período, formato da mensagem, exemplos de envio e resposta, limites da API, carga inicial, logs, códigos de erro, situações para o SAC, janela de publicação, acompanhamento em dashboard'),
 D('homolog',4,'Data para testes (homologação)',O,''),
 t('producao',4,'Data de entrada em produção',O,'Data ou "A definir".'),fixa(4),
 t('aprova',4,'Quem testa e quem aprova a produção?',O,'Nome e e-mail de cada um.'),
 ...fim()],
 chk(A,F,out){}};

/* ---------- Benefício ---------- */
const beneficio={id:'beneficio',n:'Inserção de benefício',d:'Um benefício ou parceiro no programa.',secs:['01 Identificação','02 Benefício','','','','06 Materiais'],qs:[
 ...base({det:['Plataforma ou programa','Onde o benefício vai aparecer.'],contH:'Nome e e-mail de quem aprova pelo cliente ou parceiro.',noPri:1,
  tit:'Título do benefício',titH:'Chamada curta do card. Ex.: "20% de desconto em todo o site". Um briefing por benefício.'}),
 t('nomeben',1,'Nome do benefício ou parceiro',O,'Ex.: "Loja X".'),
 L('descricao',1,'Descrição e modo de uso',O,'O que o participante ganha e o passo a passo para usar.'),
 t('resgate',1,'Link para resgate ou código',O,'Link, código único ou códigos individuais (lista vai por canal seguro, nunca aqui).'),
 t('vigencia',1,'Vigência',O,'Início e fim, ou "sem data de fim".'),
 q('imagem',1,'Imagem ou logo do parceiro','files',O,'Na maior resolução.'),
 L('regras',1,'Regras e aplicação',O,'Condições de uso, quem pode usar, pontos necessários, onde se aplica e exceções. Se não houver, "Nenhuma".'),
 ...fim()],
 chk(){}};

/* ---------- Bucket ---------- */
const bucket={id:'bucket',n:'Bucket',d:'Espaço de armazenamento e acessos.',secs:['01 Identificação','02 Bucket','','','',''],qs:[
 ...base({noPri:1,cont:'Quem aprova a criação do bucket?',contH:'Nome e e-mail.',tit:'Nome do bucket',titH:'Só letras minúsculas, números e hífen. Ex.: cliente-projeto-arquivos.'}),
 L('funcao',1,'Para que vai servir?',O,'Ex.: guardar bases do cliente, receber arquivos de uma integração.'),
 tb('acessos',1,'Quem terá acesso?',O,'Uma linha por pessoa.',[col('nome','Nome'),col('email','E-mail'),col('tipo','Acesso','select',['Leitura','Leitura e escrita','Administrador'])])],
 chk(A,F,out){if(A.titulo&&!/^[a-z0-9-]+$/.test(A.titulo))out.push({id:'titulo',m:'O nome do bucket deve ter só letras minúsculas, números e hífen.'});(A.acessos||[]).forEach((r,i)=>{if(r.nome&&!/@/.test(r.email||''))out.push({id:'acessos',m:`Acesso ${i+1}: e-mail inválido ou vazio.`})})}};

/* ---------- Solicitação de ajuste ---------- */
const ajuste={id:'ajuste',n:'Solicitação de ajuste',d:'Correções ou alterações em um projeto existente.',secs:['01 Identificação','02 Classificação','03 Descrição do ajuste','04 Comportamento e reprodução','','05 Evidências'],qs:[
 ...base({cont:'Quem aprova o ajuste?',contH:'Nome e e-mail de quem valida o ajuste pelo cliente ou internamente.',tit:'Título do ajuste',titH:'Resumo objetivo do que precisa ser alterado.',
  id0:[D('limite',0,'Data limite desejada',O,'Data necessária para a conclusão.')]}),
 L('oque',2,'O que precisa ser ajustado?',O,'Descreva de forma clara e específica a alteração.'),
 t('onde',2,'Onde ocorre?',O,'Tela, página, funcionalidade, etapa do fluxo, ambiente ou dispositivo.'),
 L('motivo',2,'Motivo da solicitação',O,'A necessidade, o problema ou a oportunidade que motivou o ajuste.'),
 L('atual',3,'Comportamento atual',O,'O que acontece hoje: o que o usuário faz, o que aparece na tela, em qual etapa, mensagens de erro e em quais condições. Anexe prints.',{att:1}),
 L('esperado',3,'Comportamento esperado',O,'Como deve funcionar depois do ajuste: o que deve aparecer ou acontecer em cada etapa e o resultado final.'),
 regras(3,'Validações, campos obrigatórios, exceções, permissões, limites, dependências, mensagens e cenários alternativos. Se não houver, escreva "Nenhuma".'),
 yn('erro',3,'O ajuste corrige um erro?',O,'Se sim, as próximas perguntas ajudam a reproduzir o problema.'),
 L('passos',3,'Como reproduzir o problema',O,'O caminho até o problema e o passo a passo. Ex.: "1. Login como participante; 2. Abrir Extrato; 3. Filtrar por mês".',{w:is('erro','Sim'),att:1}),
 ch('ambiente',3,'Em qual ambiente acontece?',O,'',['Produção','Homologação','Os dois'],{w:is('erro','Sim')}),
 t('dispositivo',3,'Dispositivo, navegador e versão',O,'Ex.: iPhone, iOS 17, Safari; Windows 11, Chrome.',{w:is('erro','Sim')}),
 t('perfil',3,'Perfil de acesso',C,'Identificador do usuário em que o problema acontece. Não escreva senhas.',{w:is('erro','Sim')}),
 ch('frequencia',3,'Com que frequência acontece?',O,'',['Sempre','Às vezes (intermitente)','Só para um perfil, período ou tipo de cadastro'],{w:is('erro','Sim'),other:1}),
 q('evidencias',5,'Prints e evidências','files',P,'Prints, vídeos curtos ou arquivos que mostrem o problema ou a referência do ajuste. Descreva o que é cada um.')],
 chk(A,F,out){if(A.erro==='Sim'&&!F.some(x=>['atual','passos','evidencias'].includes(x.q)))out.push({id:'evidencias',m:'É um erro, mas nenhum print ou evidência foi anexado. Prints ajudam a reproduzir o problema.'})}};

const ALL=[pecas,lp,dash,missao,email,campanha,apres,api,beneficio,bucket,ajuste];
// Campos de aprovação exigem pelo menos um e-mail válido.
for(const tp of ALL)for(const q of tp.qs)if(['contato','go','aprova'].includes(q.id)){q.needEmail=1;q.h=(q.h||'Nome e e-mail.')+' Ex.: Ana Souza – ana@cliente.com.br'}
for(const tp of ALL)for(const q of tp.qs)if(q.att!==undefined&&typeof q.att!=='function'){const c=q.att;q.att=c===1?()=>true:c[0]==='!'?v=>!!v&&v!==c.slice(1):v=>v===c}
return ALL;
})();
