import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes, createHash, scryptSync, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Store, ApiError } from './store.mjs';

const SESSION_MS = 8 * 60 * 60 * 1000;
const MAX_BODY = 16 * 1024;
const assets = new Map([
  ['/', ['index.html','text/html; charset=utf-8']],
  ['/assets/app.css', ['app.css','text/css; charset=utf-8']],
  ['/assets/app.js', ['app.js','text/javascript; charset=utf-8']]
]);
const hash = s => createHash('sha256').update(s).digest('hex');
const secureEqual = (x, y) => timingSafeEqual(Buffer.from(hash(x)), Buffer.from(hash(y)));

function configFromEnv(env) {
  return {
    dbPath: env.DB_PATH || './data/portal.sqlite',
    adminUser: env.ADMIN_USER || 'admin',
    adminPassword: env.ADMIN_PASSWORD,
    agentToken: env.AGENT_TOKEN,
    secureCookie: env.COOKIE_SECURE === 'true',
    port: Number(env.PORT || 8080),
    host: env.HOST || '0.0.0.0'
  };
}
function validateConfig(c) {
  if (!c.adminPassword || c.adminPassword.length < 12 || c.adminPassword.length > 256) throw new Error('ADMIN_PASSWORD precisa ter entre 12 e 256 caracteres.');
  if (!c.agentToken || c.agentToken.length < 32 || c.agentToken.length > 256) throw new Error('AGENT_TOKEN precisa ter entre 32 e 256 caracteres.');
  if (c.adminPassword === c.agentToken) throw new Error('Defina segredos distintos.');
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(c.adminUser)) throw new Error('ADMIN_USER inválido.');
}
function baseHeaders() {
  return {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'permissions-policy': 'camera=(), microphone=(), geolocation=()'
  };
}
function json(res, status, value, headers = {}) {
  res.writeHead(status, { ...baseHeaders(), 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(value));
}
async function body(req) {
  if (!(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) throw new ApiError(415, 'Use application/json.');
  const chunks = []; let n = 0;
  for await (const chunk of req) {
    n += chunk.length;
    if (n > MAX_BODY) throw new ApiError(413, 'Requisição muito grande.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new ApiError(400, 'JSON inválido.'); }
}
function string(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new ApiError(400, `${label} inválido.`);
  return value.trim();
}
function bool(value) { if (typeof value !== 'boolean') throw new ApiError(400, 'Informe um valor booleano.'); return value; }
function sessionToken(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)mmorpg_session=([a-f0-9]{64})(?:;|$)/);
  return m?.[1] || '';
}
function cookie(value, secure, maxAge) {
  return `mmorpg_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}
function reqWorker(value) {
  const id = string(value, 60, 'Worker');
  if (!/^[a-zA-Z0-9_.-]+$/.test(id)) throw new ApiError(400, 'Worker inválido.');
  return id;
}

export function createApp(config) {
  const c = { ...configFromEnv({}), ...config };
  validateConfig(c);
  const store = new Store(c.dbPath);
  const salt = randomBytes(16), passwordHash = scryptSync(c.adminPassword, salt, 32);
  const attempts = new Map();
  const session = req => {
    const token = sessionToken(req);
    const data = token && store.session(hash(token));
    if (!data) throw new ApiError(401, 'Sessão inválida ou expirada.');
    return { token, csrf: data.csrf, username: c.adminUser };
  };
  const csrf = (req, s) => {
    const header = req.headers['x-csrf-token'];
    if (typeof header !== 'string' || !secureEqual(header, s.csrf)) throw new ApiError(403, 'Token CSRF inválido.');
  };
  const rateCheck = req => {
    const id = req.socket.remoteAddress || 'unknown', now = Date.now();
    // Bound the in-memory limiter even with many different IP addresses.
    if (attempts.size >= 5000) for (const [k,v] of attempts) { if (v.until < now) attempts.delete(k); }
    if (attempts.size >= 5000 && !attempts.has(id)) throw new ApiError(429, 'Tente novamente mais tarde.');
    let v = attempts.get(id);
    if (!v || v.until <= now) v = { count: 0, until: now + 600000 };
    if (v.count >= 8) throw new ApiError(429, 'Muitas tentativas. Aguarde alguns minutos.');
    v.count++; attempts.set(id,v);
    return id;
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const p = url.pathname, method = req.method;
      if (method === 'GET' && assets.has(p)) {
        const [file, type] = assets.get(p);
        const data = readFileSync(new URL(`./public/${file}`, import.meta.url));
        res.writeHead(200, { ...baseHeaders(), 'content-type': type }); return res.end(data);
      }
      if (method === 'GET' && p === '/healthz') return json(res, 200, { status: 'ok' });
      if (p.startsWith('/internal/')) {
        const auth = req.headers.authorization || '';
        if (typeof auth !== 'string' || !auth.startsWith('Bearer ') || !secureEqual(auth.slice(7), c.agentToken)) throw new ApiError(401, 'Autenticação interna inválida.');
        if (method !== 'POST') throw new ApiError(405, 'Método não permitido.');
        const b = await body(req);
        if (p === '/internal/heartbeat') { store.heartbeat(reqWorker(b.workerId)); return json(res, 200, { ok: true }); }
        if (p === '/internal/claim') return json(res, 200, { run: store.claim(reqWorker(b.workerId)) });
        const match = p.match(/^\/internal\/runs\/([a-f0-9-]{36})\/(action|finish)$/);
        if (match && match[2] === 'action') {
          const seq = b.seq;
          if (!Number.isInteger(seq) || seq < 1 || seq > 30 || !b.action || typeof b.action !== 'object') throw new ApiError(400, 'Ação inválida.');
          const a = { type: string(b.action.type, 24, 'Ação') };
          if (b.action.target !== undefined) a.target = string(b.action.target, 24, 'Destino');
          if (b.action.qty !== undefined) { if (!Number.isInteger(b.action.qty)) throw new ApiError(400, 'Quantidade inválida.'); a.qty = b.action.qty; }
          return json(res, 200, store.applyRunAction(match[1], seq, a));
        }
        if (match && match[2] === 'finish') {
          if (!['passed','failed'].includes(b.result) || !Number.isInteger(b.assertions) || b.assertions < 0 || b.assertions > 50) throw new ApiError(400, 'Resultado inválido.');
          return json(res, 200, store.finish(match[1], b.result, string(b.summary, 240, 'Resumo'), b.assertions));
        }
        throw new ApiError(404, 'Rota não encontrada.');
      }
      if (p === '/api/auth/login' && method === 'POST') {
        const addr = rateCheck(req);
        const b = await body(req);
        const username = string(b.username, 32, 'Usuário');
        if (typeof b.password !== 'string' || !b.password.length || b.password.length > 256) throw new ApiError(400, 'Senha inválida.');
        const password = b.password;
        const candidate = scryptSync(password, salt, 32);
        if (!secureEqual(username, c.adminUser) || !timingSafeEqual(candidate,passwordHash)) throw new ApiError(401, 'Usuário ou senha inválidos.');
        attempts.delete(addr);
        const old = sessionToken(req);
        if (old) store.dropSession(hash(old));
        const token = randomBytes(32).toString('hex'), csrfToken = randomBytes(32).toString('hex');
        store.addSession(hash(token), csrfToken, Date.now()+SESSION_MS);
        store.log(c.adminUser, 'LOGIN_ADMIN', 'Portal');
        return json(res, 200, { username: c.adminUser, csrf: csrfToken }, { 'set-cookie': cookie(token,c.secureCookie,SESSION_MS/1000) });
      }
      if (!p.startsWith('/api/')) throw new ApiError(404, 'Rota não encontrada.');
      const s = session(req);
      if (method !== 'GET') csrf(req,s);
      if (p === '/api/auth/session' && method === 'GET') return json(res,200,{username:s.username,csrf:s.csrf});
      if (p === '/api/auth/logout' && method === 'POST') {
        store.dropSession(hash(s.token)); store.log(s.username,'LOGOUT_ADMIN','Portal');
        return json(res,200,{ok:true},{'set-cookie':cookie('',c.secureCookie,0)});
      }
      if (p === '/api/dashboard' && method === 'GET') return json(res,200,store.dashboard());
      if (p === '/api/accounts' && method === 'GET') return json(res,200,{ accounts:store.accounts((url.searchParams.get('q')||'').slice(0,100)) });
      if (p === '/api/accounts' && method === 'POST') {
        const b = await body(req);
        const username=string(b.username,32,'Usuário'), email=string(b.email,120,'E-mail').toLowerCase();
        if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) throw new ApiError(400,'Use 3 a 32 letras, números, ponto, hífen ou sublinhado.');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400,'E-mail inválido.');
        return json(res,201,store.addAccount(username,email,s.username));
      }
      const account = p.match(/^\/api\/accounts\/([a-f0-9-]{36})$/);
      if (account && method === 'PATCH') { const b=await body(req); return json(res,200,store.setAccount(account[1],bool(b.enabled),s.username)); }
      if (p === '/api/agents' && method === 'GET') return json(res,200,{agents:store.agentList(),worker:store.worker()});
      const agent=p.match(/^\/api\/agents\/([a-z]+)(\/run)?$/);
      if (agent && method === 'PATCH' && !agent[2]) { const b=await body(req); return json(res,200,store.setAgent(agent[1],bool(b.enabled),s.username)); }
      if (agent && method === 'POST' && agent[2]) { await body(req); return json(res,202,store.runNow(agent[1],s.username)); }
      if (p === '/api/runs' && method === 'GET') return json(res,200,{runs:store.runs()});
      const run=p.match(/^\/api\/runs\/([a-f0-9-]{36})$/);
      if (run && method === 'GET') return json(res,200,store.runDetail(run[1]));
      if (p === '/api/audit' && method === 'GET') return json(res,200,{audit:store.audit()});
      throw new ApiError(404,'Rota não encontrada.');
    } catch (err) {
      if (res.headersSent || res.destroyed) return;
      const status = err instanceof ApiError ? err.status : 500;
      if (status === 500) console.error('Erro interno do portal:', err.message);
      return json(res,status,{error:status===500?'Erro interno.':err.message});
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.on('close',()=>store.close());
  return { server, store };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const c=configFromEnv(process.env), {server}=createApp(c);
    server.listen(c.port,c.host,()=>console.log(`Portal disponível na porta ${c.port}`));
    const stop=()=>server.close(()=>process.exit(0));
    process.on('SIGTERM',stop); process.on('SIGINT',stop);
  } catch (err) { console.error(err.message); process.exitCode=1; }
}
