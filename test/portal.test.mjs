import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../portal/server.mjs';
import { createClient, runOnce } from '../agent-worker/worker.mjs';
import { Store } from '../portal/store.mjs';
import { initialState, applyAction } from '../shared/world.mjs';

const adminPassword='Test-admin-2026!only';
const agentToken='test-worker-private-token-0123456789-not-production';
async function fixture(t, dbPath=':memory:') {
  const {server}=createApp({dbPath,adminUser:'admin',adminPassword,agentToken,secureCookie:false});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  let cookie='',csrf='';
  async function call(path,method='GET',payload,options={}) {
    const headers={accept:'application/json',...options.headers};
    if(!options.anonymous&&cookie)headers.cookie=cookie;
    if(method!=='GET'){headers['content-type']='application/json';if(!options.noCsrf&&csrf)headers['x-csrf-token']=csrf;}
    const res=await fetch(base+path,{method,headers,body:method==='GET'?undefined:JSON.stringify(payload||{})});
    const raw=await res.text();
    let data;try{data=JSON.parse(raw);}catch{data=raw;}
    if(res.headers.get('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
    if(path==='/api/auth/login'&&res.ok)csrf=data.csrf;
    return {status:res.status,data,headers:res.headers};
  }
  const login=()=>call('/api/auth/login','POST',{username:'admin',password:adminPassword});
  return {base,call,login};
}

test('autenticação, CSRF, cadastro, busca, duplicidade, alteração de status e auditoria',async t=>{
  const {call,login}=await fixture(t);
  assert.equal((await call('/api/accounts')).status,401);
  assert.equal((await call('/healthz')).data.status,'ok');
  assert.equal((await call('/')).status,200);
  assert.equal((await call('/assets/app.js')).status,200);
  assert.equal((await call('/api/auth/login','POST',{username:'admin',password:'senha-incorreta'})).status,401);
  const auth=await login();assert.equal(auth.status,200);assert.match(auth.headers.get('set-cookie'),/HttpOnly/);assert.match(auth.headers.get('set-cookie'),/SameSite=Strict/);
  assert.equal((await call('/api/accounts','POST',{username:'test_user',email:'test@example.com'},{noCsrf:true})).status,403);
  const account=await call('/api/accounts','POST',{username:'test_user',email:'test@example.com'});
  assert.equal(account.status,201);assert.equal(account.data.enabled,true);
  assert.equal((await call('/api/accounts','POST',{username:'TEST_USER',email:'different@example.com'})).status,409);
  assert.equal((await call('/api/accounts','POST',{username:'second',email:'invalid'})).status,400);
  assert.equal((await call('/api/accounts?q=test_user')).data.accounts.length,1);
  assert.equal((await call('/api/accounts?q=%25')).data.accounts.length,0);
  assert.equal((await call('/api/accounts/'+account.data.id,'PATCH',{enabled:false})).status,200);
  const d=(await call('/api/dashboard')).data;
  assert.equal(d.accounts.total,1);assert.equal(d.accounts.active,0);
  assert.ok((await call('/api/audit')).data.audit.some(x=>x.action==='CONTA_DESATIVADA'));
  assert.equal((await call('/api/auth/logout','POST',{})).status,200);
  assert.equal((await call('/api/dashboard')).status,401);
});

test('três agentes autônomos validam cenários e persistem trilhas sem criar contas reais', async t=>{
  const {base,call,login}=await fixture(t);await login();
  assert.equal((await call('/internal/claim','POST',{workerId:'bad'})).status,401);
  for(const profile of ['explorer','collector','merchant'])assert.equal((await call('/api/agents/'+profile+'/run','POST',{})).status,202);
  const client=createClient(base,agentToken);
  const outcomes=[];
  for(let i=0;i<3;i++) outcomes.push(await runOnce(client,'test-worker'));
  assert.equal(outcomes.length,3);assert.ok(outcomes.every(r=>r?.result==='passed'),JSON.stringify(outcomes));
  const d=(await call('/api/dashboard')).data;
  assert.equal(d.results.passed,3);assert.equal(d.results.failed,0);assert.equal(d.results.passRate,100);
  assert.equal(d.accounts.total,0);assert.equal(d.worker.online,true);
  const runs=(await call('/api/runs')).data.runs;
  assert.equal(runs.length,3);
  for(const r of runs){
    const detail=(await call('/api/runs/'+r.id)).data;
    assert.equal(detail.events.length,r.steps);
    assert.equal(r.assertions,r.steps+1);
    assert.ok(detail.events.some(e=>!e.accepted));
    assert.equal(detail.state.online,false);
  }
  assert.equal((await call('/api/agents/explorer','PATCH',{enabled:false})).status,200);
  assert.equal((await call('/api/agents/explorer/run','POST',{})).status,409);
});

test('replay idempotente, conflito de sequência, execução com falha e isolamento',async t=>{
  const {base,call,login}=await fixture(t);await login();
  for(const id of ['collector','merchant'])await call('/api/agents/'+id,'PATCH',{enabled:false});
  const client=createClient(base,agentToken);
  const {run}=await client('/internal/claim',{workerId:'qa'});
  assert.ok(run);
  const path='/internal/runs/'+run.id+'/action';
  const payload={seq:1,action:{type:'connect'}};
  const a=await client(path,payload), b=await client(path,payload);
  assert.deepEqual(a,b);
  await assert.rejects(client(path,{seq:1,action:{type:'disconnect'}}),/HTTP 409/);
  await assert.rejects(client(path,{seq:3,action:{type:'move',target:'field'}}),/HTTP 409/);
  await assert.rejects(client('/internal/runs/'+run.id+'/finish',{result:'passed',summary:'inválido',assertions:2}),/HTTP 422/);
  await client('/internal/runs/'+run.id+'/finish',{result:'failed',summary:'Falha de teste simulada',assertions:1});
  const r=(await call('/api/runs/'+run.id)).data;
  assert.equal(r.status,'failed');assert.equal(r.events.length,1);
});
test('persistência de dados no disco',t=>{
  const dir=mkdtempSync(join(tmpdir(),'mmorpg-qa-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'portal.sqlite');let store=new Store(path);
  store.addAccount('persistent','p@example.com','admin');store.close();
  store=new Store(path);assert.equal(store.accounts().length,1);assert.equal(store.audit().length,1);store.close();
});
test('mundo sintético protege o estado em ações inválidas',()=>{
  const s=initialState();
  assert.deepEqual(applyAction(s,{type:'buy',qty:2}).state,s);
  assert.equal(applyAction(s,{type:'buy',qty:2}).code,'NOT_CONNECTED');
  const connected=applyAction(s,{type:'connect'}).state;
  const field=applyAction(connected,{type:'move',target:'field'}).state;
  const invalid=applyAction(field,{type:'move',target:'market'});
  assert.equal(invalid.accepted,false);assert.deepEqual(invalid.state,field);
});
