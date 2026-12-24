'use strict';
const $=id=>document.getElementById(id);
let csrf='', registrationEnabled=true;
async function api(path,method='GET',payload) {
  const headers={accept:'application/json'};
  if(method!=='GET'){headers['content-type']='application/json';if(csrf)headers['x-csrf-token']=csrf;}
  const res=await fetch('/api/player/'+path,{method,headers,credentials:'same-origin',body:method==='GET'?undefined:JSON.stringify(payload||{})});
  const data=await res.json().catch(()=>({error:'Resposta inválida.'}));
  if(!res.ok){const err=new Error(data.error||'Não foi possível concluir a solicitação.');err.status=res.status;throw err;}
  return data;
}
function error(id,message) {const el=$(id);el.textContent=message;el.hidden=!message;}
function tab(name) {
  const showRegister=name==='register'&&registrationEnabled;
  $('tab-login').setAttribute('aria-selected',String(!showRegister));
  $('tab-register').setAttribute('aria-selected',String(showRegister));
  $('login-form').hidden=showRegister;$('register-form').hidden=!showRegister;
  $('auth-title').textContent=showRegister?'Crie sua conta':'Acesse sua conta';
  error('login-error','');error('register-error','');
}
function showAuth() {
  csrf='';$('account').hidden=true;$('auth').hidden=false;
  $('login-form').reset();$('register-form').reset();tab('login');
}
function showAccount(data,created=false) {
  const p=data.player;csrf=data.csrf;
  $('auth').hidden=true;$('account').hidden=false;
  $('account-title').textContent='Olá, '+p.username;
  $('account-icon').textContent=p.username.slice(0,1).toUpperCase();
  $('profile-username').textContent=p.username;$('profile-email').textContent=p.email;
  $('profile-verified').textContent=p.emailVerified?'Confirmado':'Não verificado';
  $('profile-date').textContent=new Intl.DateTimeFormat('pt-BR',{dateStyle:'medium',timeStyle:'short'}).format(new Date(p.createdAt));
  $('profile-status').textContent=p.enabled?'Ativa':'Desativada';
  $('account-message').textContent=created?'Conta criada com sucesso.':'';
  $('account-message').hidden=!created;error('account-error','');
  $('login-form').reset();$('register-form').reset();
}
$('tab-login').addEventListener('click',()=>tab('login'));
$('tab-register').addEventListener('click',()=>tab('register'));
$('login-form').addEventListener('submit',async e=>{
  e.preventDefault();const form=e.currentTarget,button=form.querySelector('button');button.disabled=true;error('login-error','');
  try{showAccount(await api('login','POST',Object.fromEntries(new FormData(form))));}
  catch(err){error('login-error',err.message);}
  finally{button.disabled=false;}
});
$('register-form').addEventListener('submit',async e=>{
  e.preventDefault();const form=e.currentTarget,button=form.querySelector('button');error('register-error','');
  const fields=Object.fromEntries(new FormData(form));
  if(fields.password!==fields.passwordConfirmation){error('register-error','As senhas não coincidem.');return;}
  button.disabled=true;
  try{showAccount(await api('register','POST',fields),true);}
  catch(err){error('register-error',err.message);}
  finally{button.disabled=false;}
});
$('logout-player').addEventListener('click',async()=>{
  const b=$('logout-player');b.disabled=true;
  try{await api('logout','POST',{});showAuth();}
  catch(err){if(err.status===401)showAuth();else error('account-error',err.message);}
  finally{b.disabled=false;}
});
(async()=>{
  try{
    const conf=await api('config');registrationEnabled=conf.registrationEnabled;
    $('tab-register').disabled=!registrationEnabled;$('closed').hidden=registrationEnabled;
    $('availability-text').textContent=registrationEnabled?'Cadastro de jogadores disponível':'Novos cadastros temporariamente fechados';
    $('availability-dot').classList.toggle('closed',!registrationEnabled);
    tab(location.pathname.endsWith('/register')?'register':'login');
  }catch{$('availability-text').textContent='Disponibilidade não confirmada';$('availability-dot').classList.add('closed');error('login-error','Não foi possível verificar o estado do cadastro.');}
  try{showAccount(await api('session'));}
  catch(err){if(err.status!==401)error('login-error',err.message);}
})();

// Detecte revogação de sessão sem manter credenciais no armazenamento do navegador.
setInterval(async()=>{if(!csrf||$('account').hidden)return;try{await api('session');}catch(err){if(err.status===401){showAuth();error('login-error','Sua sessão foi encerrada.');}}},30000);
