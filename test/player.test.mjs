import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scryptSync, randomBytes } from 'node:crypto';
import { createApp } from '../portal/server.mjs';
import { Store } from '../portal/store.mjs';

const adminPassword='Test-admin-2026!only', agentToken='test-worker-private-token-0123456789-not-production';
const password='an-exclusive-player-passphrase!';
async function fixture(t,config={}) {
  const {server,store}=createApp({dbPath:':memory:',adminUser:'admin',adminPassword,agentToken,secureCookie:false,...config});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  function client() {
    let cookie='',csrf='';
    return async (path,method='GET',payload,options={})=>{
      const headers={accept:'application/json'};
      if(cookie)headers.cookie=cookie;
      if(method!=='GET'){
        headers['content-type']=options.type||'application/json';
        if(csrf&&!options.noCsrf)headers['x-csrf-token']=csrf;
      }
      const res=await fetch(base+path,{method,headers,body:method==='GET'?undefined:JSON.stringify(payload||{})});
      const raw=await res.text();
      let data;try{data=JSON.parse(raw);}catch{data=raw;}
      if(res.headers.get('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
      if(res.ok&&data.csrf)csrf=data.csrf;
      return {status:res.status,data,headers:res.headers};
    };
  }
  return {client,store};
}
const registration=(overrides={})=>({username:'PlayerOne',email:'PLAYER@EXAMPLE.COM',password,passwordConfirmation:password,...overrides});

test('cadastro público, validações, duplicidade, senha protegida e área do jogador',async t=>{
  const {client,store}=await fixture(t);
  const player=client(), anonymous=client();
  assert.equal((await anonymous('/players')).status,200);
  assert.equal((await anonymous('/players/register')).status,200);
  assert.equal((await anonymous('/assets/player.js')).status,200);
  assert.equal((await anonymous('/api/player/config')).data.registrationEnabled,true);
  assert.equal((await anonymous('/api/player/session')).status,401);
  assert.equal((await anonymous('/api/player/register','POST',registration({username:'a'}))).status,400);
  assert.equal((await anonymous('/api/player/register','POST',registration({username:'Admin'}))).status,400);
  assert.equal((await anonymous('/api/player/register','POST',registration({email:'invalid'}))).status,400);
  assert.equal((await anonymous('/api/player/register','POST',registration({password:'short',passwordConfirmation:'short'}))).status,400);
  assert.equal((await anonymous('/api/player/register','POST',registration({passwordConfirmation:'another-passphrase'}))).status,400);
  const result=await player('/api/player/register','POST',registration());
  assert.equal(result.status,201);assert.equal(result.data.player.username,'PlayerOne');assert.equal(result.data.player.email,'player@example.com');
  assert.equal(result.data.player.enabled,true);assert.equal(result.data.player.emailVerified,false);
  assert.match(result.headers.get('set-cookie'),/^mmorpg_player=/);assert.match(result.headers.get('set-cookie'),/HttpOnly/);
  assert.ok(!JSON.stringify(result.data).includes(password));assert.ok(!('passwordHash' in result.data.player));
  const stored=store.playerForAuth('PlayerOne');
  assert.match(stored.passwordHash,/^[a-f0-9]{64}$/);assert.match(stored.passwordSalt,/^[a-f0-9]{32}$/);
  assert.notEqual(stored.passwordHash,password);
  assert.equal(scryptSync(password,Buffer.from(stored.passwordSalt,'hex'),32).toString('hex'),stored.passwordHash);
  assert.equal((await anonymous('/api/player/register','POST',registration({username:'playerone',email:'other@example.com'}))).status,409);
  assert.equal((await anonymous('/api/player/register','POST',registration({username:'PlayerTwo',email:'PLAYER@example.com'}))).status,409);
  const second=await anonymous('/api/player/register','POST',registration({username:'PlayerTwo',email:'other@example.com'}));
  assert.equal(second.status,201);
  const storedSecond=store.playerForAuth('PlayerTwo');
  assert.notEqual(storedSecond.passwordSalt,stored.passwordSalt);assert.notEqual(storedSecond.passwordHash,stored.passwordHash);
  assert.equal((await player('/api/player/session')).data.player.id,result.data.player.id);
  assert.equal((await player('/api/player/logout','POST',{}, {noCsrf:true})).status,403);
  assert.equal((await player('/api/player/logout','POST',{})).status,200);
  assert.equal((await player('/api/player/session')).status,401);
  assert.equal((await player('/api/player/login','POST',{identifier:'player@example.com',password:'wrong-password'})).status,401);
  assert.equal((await player('/api/player/login','POST',{identifier:'PLAYER@EXAMPLE.COM',password})).status,200);
  assert.equal((await player('/api/player/logout','POST',{})).status,200);
  assert.equal((await player('/api/player/login','POST',{identifier:'playerone',password})).status,200);
});

test('admin vê jogadores, não recebe hashes e revoga todas as sessões ao desativar',async t=>{
  const {client}=await fixture(t);const player=client(), player2=client(), admin=client();
  const registrationResult=await player('/api/player/register','POST',registration());
  const id=registrationResult.data.player.id;
  assert.equal((await player2('/api/player/login','POST',{identifier:'PlayerOne',password})).status,200);
  assert.equal((await player('/api/dashboard')).status,401);
  assert.equal((await admin('/api/auth/login','POST',{username:'admin',password:adminPassword})).status,200);
  assert.equal((await admin('/api/player/session')).status,401);
  const accounts=(await admin('/api/accounts?q=playerone')).data.accounts;
  assert.equal(accounts.length,1);assert.equal(accounts[0].origin,'player');assert.equal(accounts[0].credentialReady,true);
  assert.equal(accounts[0].emailVerified,false);assert.ok(!('passwordHash' in accounts[0]));assert.ok(!('passwordSalt' in accounts[0]));
  assert.equal((await admin('/api/dashboard')).data.accounts.players,1);
  assert.equal((await admin('/api/dashboard')).data.accounts.activePlayers,1);
  assert.equal((await admin('/api/accounts/'+id,'PATCH',{enabled:false})).status,200);
  assert.equal((await player('/api/player/session')).status,401);
  assert.equal((await player2('/api/player/session')).status,401);
  assert.equal((await player('/api/player/login','POST',{identifier:'PlayerOne',password})).status,401);
  assert.equal((await admin('/api/dashboard')).data.accounts.activePlayers,0);
  assert.equal((await admin('/api/accounts/'+id,'PATCH',{enabled:true})).status,200);
  assert.equal((await player2('/api/player/session')).status,401);
  assert.equal((await player('/api/player/login','POST',{identifier:'PlayerOne',password})).status,200);
  assert.ok((await admin('/api/audit')).data.audit.some(e=>e.action==='JOGADOR_CADASTRADO'));
  const manual=await admin('/api/accounts','POST',{username:'manual_user',email:'manual@example.com'});
  assert.equal(manual.status,201);assert.equal(manual.data.credentialReady,false);
  assert.equal((await player2('/api/player/login','POST',{identifier:'manual_user',password})).status,401);
});

test('migração de contas do MVP preserva dados e fechamento de cadastro mantém login existente',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'player-migration-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const dbPath=join(dir,'portal.sqlite'), db=new DatabaseSync(dbPath);
  db.exec("CREATE TABLE accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE, email TEXT NOT NULL COLLATE NOCASE UNIQUE, enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)");
  db.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,?)').run('legacy-id','legacy','legacy@example.com',1,1,1);db.close();
  const store=new Store(dbPath);const old=store.accounts()[0];
  assert.equal(old.id,'legacy-id');assert.equal(old.origin,'admin');assert.equal(old.credentialReady,false);
  const salt=randomBytes(16);store.registerPlayer('Existing','existing@example.com',scryptSync(password,salt,32).toString('hex'),salt.toString('hex'));store.close();
  const {client}=await fixture(t,{dbPath,playerRegistration:false});
  const player=client();assert.equal((await player('/api/player/config')).data.registrationEnabled,false);
  assert.equal((await player('/api/player/register','POST',registration())).status,403);
  const result=await player('/api/player/login','POST',{identifier:'Existing',password});
  assert.equal(result.status,200);assert.equal(result.data.player.username,'Existing');
});

test('limitador de cadastro protege contra tentativas repetidas e o cookie pode ser Secure',async t=>{
  const {client}=await fixture(t,{secureCookie:true});
  const c=client();
  const ok=await c('/api/player/register','POST',registration());assert.equal(ok.status,201);assert.match(ok.headers.get('set-cookie'),/; Secure/);
  for(let i=0;i<9;i++)assert.equal((await c('/api/player/register','POST',registration({username:'x'}))).status,400);
  assert.equal((await c('/api/player/register','POST',registration({username:'another',email:'another@example.com'}))).status,429);
});
