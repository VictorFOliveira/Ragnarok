'use strict';
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const when = value => value ? new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'}).format(new Date(value)) : '—';
const titles = {overview:'Visão geral',accounts:'Contas',agents:'Agentes de teste',runs:'Execuções',audit:'Auditoria'};
let csrf = '', activeView = 'overview', signedIn = false, revision = 0, inFlight = false, accountQuery = '', bannerTimeout;
const statusMeta = {
  passed:['Concluído','green'],failed:['Falhou','red'],running:['Em execução','blue'],
  enabled:['Ativo','green'],disabled:['Pausado','neutral'],online:['Worker online','green'],offline:['Worker offline','red'],none:['Aguardando','neutral']
};
const pill = status => { const meta=statusMeta[status]||statusMeta.none; return `<span class="pill ${meta[1]}">${meta[0]}</span>`; };
const empty = message => `<div class="empty">${esc(message)}</div>`;

async function api(path, method='GET', payload, noRedirect=false) {
  const headers={accept:'application/json'};
  if(method!=='GET'){headers['content-type']='application/json';if(csrf)headers['x-csrf-token']=csrf;}
  const response=await fetch(path,{method,headers,body:method==='GET'?undefined:JSON.stringify(payload||{}),credentials:'same-origin'});
  const data=await response.json().catch(()=>({error:'Resposta inválida.'}));
  if(!response.ok){if(response.status===401&&!noRedirect)showLogin();throw new Error(data.error||`Erro HTTP ${response.status}`);}
  return data;
}
function showLogin() {
  signedIn=false; csrf=''; revision++; $('app').hidden=true; $('login').hidden=false;
  if($('dialog').open)$('dialog').close();
  $('password').value='';
}
function signedInAs(data) {
  csrf=data.csrf; signedIn=true; $('login').hidden=true; $('app').hidden=false;
  $('avatar').textContent=String(data.username||'A').slice(0,1).toUpperCase();$('avatar').title=data.username;
  $('password').value='';$('login-error').hidden=true;openView('overview');
}
function notify(message,error=false) {
  clearTimeout(bannerTimeout); $('banner').textContent=message; $('banner').hidden=false;
  $('banner').classList.toggle('error-notice',error);
  bannerTimeout=setTimeout(()=>$('banner').hidden=true,6500);
}
function workerLabel(worker) {
  const el=$('worker-status'), meta=statusMeta[worker?.online?'online':'offline'];
  el.textContent=meta[0];el.className=`pill ${meta[1]}`;
  el.title=worker?.heartbeatAt?`Último sinal: ${when(worker.heartbeatAt)}`:'Nenhum sinal recebido.';
}
function metric(label,value,detail) {
  return `<article class="metric"><span class="label">${esc(label)}</span><strong class="value">${esc(value)}</strong><span class="detail">${esc(detail)}</span></article>`;
}
function runTable(runs,title='Execuções recentes') {
  const rows=runs.map(r=>`<tr><td class="strong">${esc(r.agentName)}</td><td>${pill(r.status)}</td><td>${esc(r.assertions)}</td><td>${esc(when(r.startedAt))}</td><td><button class="ghost" data-run="${esc(r.id)}">Detalhes</button></td></tr>`).join('');
  return `<section class="card table-card"><div class="section-head"><h2>${esc(title)}</h2></div>${runs.length?`<div class="table-scroll"><table><thead><tr><th>Agente</th><th>Status</th><th>Validações</th><th>Início</th><th>Ação</th></tr></thead><tbody>${rows}</tbody></table></div>`:empty('Nenhuma execução registrada.')}</section>`;
}
function renderOverview(d) {
  workerLabel(d.worker);
  const r=d.results, total=Math.max(r.total,1);
  const progress=(title,n,cls)=>`<div class="quality-row"><span>${title}</span><strong>${esc(n)}</strong><progress class="${cls}" value="${Number(n)}" max="${total}"></progress></div>`;
  $('content').innerHTML=`
    <div class="metrics">
      ${metric('Contas cadastradas',d.accounts.total,`${d.accounts.active} ativas · ${d.accounts.players} jogadores`)}
      ${metric('Testes nas últimas 24h',r.total,`${r.running} em execução`)}
      ${metric('Taxa de sucesso',r.passRate===null?'—':r.passRate+'%',`${r.passed} concluídos com sucesso`)}
      ${metric('Falhas nas últimas 24h',r.failed,'Ambiente de simulação')}
    </div>
    <div class="overview-grid">
      <section class="card"><div class="section-head"><div><h2>Agentes de teste</h2><p class="caption">Comportamentos autônomos de QA</p></div><button class="secondary" data-go="agents">Gerenciar</button></div><div class="agent-list">
      ${d.agents.map(a=>`<div class="agent-line"><div><h3>${esc(a.name)}</h3><p class="caption">${esc(a.description)}</p></div>${pill(a.enabled?(a.lastStatus||'enabled'):'disabled')}</div>`).join('')}
      </div></section>
      <section class="card"><div class="section-head"><div><h2>Qualidade dos testes</h2><p class="caption">Balanço das últimas 24 horas</p></div></div><div class="quality">${progress('Sucesso',r.passed,'pass')}${progress('Falha',r.failed,'fail')}${progress('Em execução',r.running,'running')}</div></section>
    </div>
    ${runTable(d.recent)}`;
}
function renderAccounts(d) {
  const rows=d.accounts.map(a=>`<tr><td class="strong">${esc(a.username)}</td><td>${esc(a.email)}<span class="cell-sub">${a.emailVerified?'Verificado':'Não verificado'}</span></td><td>${a.origin==='player'?'Jogador':'Administrativo'}<span class="cell-sub">${a.credentialReady?'Credencial criada':'Sem credencial'}</span></td><td>${pill(a.enabled?'enabled':'disabled')}</td><td>${esc(when(a.createdAt))}</td><td><button class="${a.enabled?'danger':'secondary'}" data-account="${esc(a.id)}" data-enabled="${a.enabled?'false':'true'}">${a.enabled?'Desativar':'Ativar'}</button></td></tr>`).join('');
  $('content').innerHTML=`<div class="toolbar"><form id="search-form" class="search-form" role="search"><input name="q" value="${esc(accountQuery)}" placeholder="Buscar usuário ou e-mail" aria-label="Buscar conta" maxlength="100"><button class="secondary" type="submit">Buscar</button></form><button class="primary" id="new-account">Registro manual</button></div>
  <section class="card table-card"><div class="section-head"><div><h2>Cadastro de contas</h2><p class="caption">Cadastros públicos de jogadores e registros manuais do administrador.</p></div><span class="caption">${d.accounts.length} registros exibidos</span></div>
  ${d.accounts.length?`<div class="table-scroll"><table><thead><tr><th>Usuário</th><th>E-mail</th><th>Origem / acesso</th><th>Status</th><th>Cadastro</th><th>Ação</th></tr></thead><tbody>${rows}</tbody></table></div>`:empty('Nenhuma conta encontrada.')}</section>`;
}
function renderAgents(d) {
  workerLabel(d.worker);
  $('content').innerHTML=`
    <section class="card worker-card"><div class="left"><h2>Worker de simulação</h2><p class="caption">Agentes orientados por objetivos; não interagem com contas reais.</p></div><div class="right">${pill(d.worker.online?'online':'offline')}<span class="caption">Último sinal: ${esc(when(d.worker.heartbeatAt))}</span></div></section>
    <div class="agent-grid">${d.agents.map(a=>`<article class="card agent-card">
      <div class="top"><div class="agent-mark">${esc(a.name.slice(0,1))}</div>${pill(a.enabled?'enabled':'disabled')}</div>
      <div><h2>${esc(a.name)}</h2><p class="caption">${esc(a.description)}</p></div>
      <div class="agent-facts"><div><span class="caption">Intervalo</span><strong>${Math.round(a.intervalMs/1000)} s</strong></div><div><span class="caption">Execuções</span><strong>${esc(a.runs)}</strong></div>
      <div><span class="caption">Último resultado</span><div>${pill(a.lastStatus||'none')}</div></div><div><span class="caption">Última execução</span><strong>${esc(when(a.lastRunAt))}</strong></div></div>
      <div class="agent-meta">Próxima execução: ${a.enabled?esc(when(a.dueAt)):'Pausada'}</div>
      <div class="agent-actions"><button class="secondary" data-agent="${esc(a.id)}" data-enabled="${a.enabled?'false':'true'}">${a.enabled?'Pausar':'Ativar'}</button><button class="primary" data-trigger="${esc(a.id)}" ${a.enabled?'':'disabled'}>Executar agora</button></div>
    </article>`).join('')}</div>`;
}
const auditLabel={ADMIN_CRIADO:'Administrador criado',ADMIN_SENHA_ALTERADA:'Senha administrativa alterada',JOGADOR_CADASTRADO:'Jogador cadastrado',LOGIN_JOGADOR:'Login de jogador',LOGOUT_JOGADOR:'Logout de jogador',LOGIN_ADMIN:'Login administrativo',LOGOUT_ADMIN:'Logout administrativo',CONTA_CRIADA:'Conta criada',CONTA_ATIVADA:'Conta ativada',CONTA_DESATIVADA:'Conta desativada',AGENTE_ATIVADO:'Agente ativado',AGENTE_PAUSADO:'Agente pausado',AGENTE_ENFILEIRADO:'Execução solicitada'};
function renderAudit(d) {
  $('content').innerHTML=`<section class="card table-card"><div class="section-head"><h2>Últimos eventos administrativos</h2><span class="caption">Até 100 registros</span></div>${d.audit.length?`<div class="table-scroll"><table><thead><tr><th>Data e hora</th><th>Responsável</th><th>Ação</th><th>Alvo</th></tr></thead><tbody>${d.audit.map(a=>`<tr><td>${esc(when(a.at))}</td><td>${esc(a.actor)}</td><td class="strong">${esc(auditLabel[a.action]||a.action)}</td><td>${esc(a.target)}</td></tr>`).join('')}</tbody></table></div>`:empty('Nenhuma atividade registrada.')}</section>`;
}
async function loadView(silent=false) {
  if(!signedIn)return;
  const current=activeView, ticket=++revision;inFlight=true;
  if(!silent)$('content').innerHTML='<div class="loading">Carregando…</div>';
  try{
    const route={overview:'/api/dashboard',accounts:'/api/accounts?q='+encodeURIComponent(accountQuery),agents:'/api/agents',runs:'/api/runs',audit:'/api/audit'}[current];
    const data=await api(route);
    if(ticket!==revision||current!==activeView||!signedIn)return;
    if(current==='overview')renderOverview(data);
    else if(current==='accounts')renderAccounts(data);
    else if(current==='agents')renderAgents(data);
    else if(current==='runs')$('content').innerHTML=runTable(data.runs,'Histórico de execuções');
    else renderAudit(data);
  }catch(err){if(ticket===revision&&signedIn){notify(err.message,true);if(!silent)$('content').innerHTML=empty('Não foi possível carregar os dados.');}}
  finally{if(ticket===revision)inFlight=false;}
}
function openView(view) {
  if(!titles[view])return;
  activeView=view;$('view-title').textContent=titles[view];
  document.querySelectorAll('[data-view]').forEach(x=>{x.classList.toggle('active',x.dataset.view===view);x.setAttribute('aria-current',x.dataset.view===view?'page':'false');});
  loadView();
}
function showDialog(title,content) {
  $('dialog-title').textContent=title;$('dialog-body').innerHTML=content;
  if(!$('dialog').open)$('dialog').showModal();
}
function newAccount() {
  showDialog('Novo registro manual',`<p class="caption">Este registro não cria credenciais de login. Para cadastro com senha, use o portal público do jogador.</p><form id="create-account" class="form-grid"><label for="account-user">Nome de usuário</label><input id="account-user" name="username" required minlength="3" maxlength="32"  autocomplete="off"><label for="account-email">E-mail</label><input id="account-email" name="email" type="email" maxlength="120" required autocomplete="off"><button type="submit" class="primary">Criar conta</button><p class="error form-message" id="account-error" role="alert" hidden></p></form>`);
}
async function runDetail(id) {
  showDialog('Detalhes da execução','<div class="loading">Carregando…</div>');
  try{
    const r=await api('/api/runs/'+id);
    if(!$('dialog').open)return;
    $('dialog-title').textContent=r.agentName+' · execução';
    const duration=r.endedAt?Math.max(0,r.endedAt-r.startedAt)+' ms':'Em andamento';
    $('dialog-body').innerHTML=`<div class="trace-summary">${pill(r.status)} <strong>${esc(r.assertions)} validações</strong><p>${esc(when(r.startedAt))} · ${esc(duration)}</p><p>${esc(r.summary||'Aguardando conclusão.')}</p></div>
      <h3>Trilha de ações</h3><div class="trace-grid">${r.events.length?r.events.map(e=>`<div class="trace-row"><div class="trace-top"><strong>${esc(e.seq)}. ${esc(e.action.type)}${e.action.target?' → '+esc(e.action.target):''}${e.action.qty?' × '+esc(e.action.qty):''}</strong><span class="pill ${e.accepted?'green':'neutral'}">${esc(e.code)}</span></div><code>Zona: ${esc(e.state.zone)} · Energia: ${esc(e.state.energy)} · Créditos: ${esc(e.state.credits)} · Itens: ${esc(e.state.items)} · Depósito: ${esc(e.state.stored)}</code></div>`).join(''):empty('Nenhuma ação registrada.')}</div>`;
  }catch(err){$('dialog-body').textContent=err.message;}
}
async function action(button,path,method,payload,message) {
  button.disabled=true;
  try{await api(path,method,payload);notify(message);await loadView(true);}
  catch(err){notify(err.message,true);}
  finally{button.disabled=false;}
}

$('login-form').addEventListener('submit',async e=>{
  e.preventDefault();const b=e.currentTarget.querySelector('button');b.disabled=true;$('login-error').hidden=true;
  try{const d=await api('/api/auth/login','POST',{username:$('username').value,password:$('password').value},true);signedInAs(d);}
  catch(err){$('login-error').textContent=err.message;$('login-error').hidden=false;}
  finally{b.disabled=false;}
});
$('logout').addEventListener('click',async()=>{try{await api('/api/auth/logout','POST',{});showLogin();}catch(err){notify(err.message,true);}});
$('refresh').addEventListener('click',()=>loadView());
$('dialog-close').addEventListener('click',()=>$('dialog').close());
document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b||!signedIn)return;
  if(b.dataset.view||b.dataset.go)openView(b.dataset.view||b.dataset.go);
  if(b.id==='new-account')newAccount();
  if(b.dataset.run)runDetail(b.dataset.run);
  if(b.dataset.account){
    const enabled=b.dataset.enabled==='true';
    if(!enabled&&!confirm('Desativar esta conta?'))return;
    action(b,'/api/accounts/'+b.dataset.account,'PATCH',{enabled},'Conta atualizada.');
  }
  if(b.dataset.agent)action(b,'/api/agents/'+b.dataset.agent,'PATCH',{enabled:b.dataset.enabled==='true'},'Agente atualizado.');
  if(b.dataset.trigger)action(b,'/api/agents/'+b.dataset.trigger+'/run','POST',{},'Execução solicitada; o worker buscará a próxima tarefa.');
});
document.addEventListener('submit',async e=>{
  if(e.target.id==='search-form'){e.preventDefault();accountQuery=new FormData(e.target).get('q').trim();loadView();}
  if(e.target.id==='create-account'){
    e.preventDefault();const form=e.target,b=form.querySelector('button');b.disabled=true;const fields=Object.fromEntries(new FormData(form));
    try{await api('/api/accounts','POST',fields);$('dialog').close();notify('Conta criada com sucesso.');accountQuery='';await loadView(true);}
    catch(err){$('account-error').textContent=err.message;$('account-error').hidden=false;b.disabled=false;}
  }
});
setInterval(()=>{if(signedIn&&!inFlight&&!$('dialog').open&&['overview','agents','runs'].includes(activeView))loadView(true);},12000);
api('/api/auth/session','GET',undefined,true).then(signedInAs).catch(showLogin);
