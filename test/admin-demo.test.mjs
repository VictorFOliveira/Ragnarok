import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scryptSync } from 'node:crypto';
import { createApp } from '../portal/server.mjs';

const token='test-agent-token-only-not-for-production-123';
const demo={dbPath:':memory:',adminUser:'admin',adminPassword:'admin',agentToken:token,demoMode:true,nodeEnv:'development',host:'127.0.0.1'};
test('admin/admin inicializa conta persistida e permite login exclusivamente em modo de demonstração local',async t=>{
  assert.throws(()=>createApp({...demo,demoMode:false}),/12 e 256/);
  assert.throws(()=>createApp({...demo,host:'0.0.0.0'}),/loopback/);
  assert.throws(()=>createApp({...demo,nodeEnv:'production'}),/loopback/);
  const {server,store}=createApp(demo);
  const record=store.adminForAuth('admin');
  assert.equal(record.isDemo,true);assert.notEqual(record.passwordHash,'admin');
  assert.equal(scryptSync('admin',Buffer.from(record.passwordSalt,'hex'),32).toString('hex'),record.passwordHash);
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'admin',password:'admin'})});
  assert.equal(res.status,200);
});
test('admin existente não é redefinido silenciosamente e migração de demo exige reset explícito',t=>{
  const dir=mkdtempSync(join(tmpdir(),'admin-db-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const dbPath=join(dir,'portal.sqlite');
  let app=createApp({...demo,dbPath});
  const initial=app.store.adminForAuth('admin');app.store.close();
  app=createApp({...demo,dbPath});
  assert.equal(app.store.adminForAuth('admin').passwordHash,initial.passwordHash);app.store.close();
  const production={...demo,dbPath,demoMode:false,nodeEnv:'production',host:'0.0.0.0',adminPassword:'different-strong-password!'};
  assert.throws(()=>createApp(production),/ADMIN_RESET_PASSWORD/);
  app=createApp({...production,resetAdmin:true});
  const changed=app.store.adminForAuth('admin');assert.equal(changed.isDemo,false);assert.notEqual(changed.passwordHash,initial.passwordHash);app.store.close();
});
