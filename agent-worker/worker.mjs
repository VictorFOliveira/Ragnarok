import { pathToFileURL } from 'node:url';
import { choose, checkStep, checkGoal } from './policy.mjs';

export function createClient(baseUrl, agentToken) {
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('PORTAL_URL deve usar HTTP(S)');
  if (!agentToken || agentToken.length < 32) throw new Error('AGENT_TOKEN deve conter no mínimo 32 caracteres');
  return async (path, payload = {}) => {
    const res = await fetch(new URL(path, url), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${agentToken}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(7000)
    });
    if (!res.ok) throw new Error(`API interna: HTTP ${res.status}`);
    return res.json();
  };
}

export async function runOnce(call, workerId = 'worker-01') {
  await call('/internal/heartbeat', { workerId });
  const claim = await call('/internal/claim', { workerId });
  if (!claim.run) return null;
  const { id, profile, state: initial } = claim.run;
  let state = initial;
  const history = [];
  let assertions = 0;
  try {
    for (let i = 0; i < 18; i++) {
      const choice = choose(profile, state, history);
      if (!choice) break;
      const result = await call(`/internal/runs/${id}/action`, { seq: i + 1, action: choice.action });
      checkStep(state, choice, result);
      assertions++;
      history.push({ action: choice.action, code: result.code, accepted: result.accepted });
      state = result.state;
    }
    checkGoal(profile, state, history);
    assertions++;
    await call(`/internal/runs/${id}/finish`, { result: 'passed', summary: 'Objetivo e invariantes validados', assertions });
    return { id, result: 'passed', assertions };
  } catch (err) {
    const summary = String(err?.message || err).slice(0, 240);
    await call(`/internal/runs/${id}/finish`, { result: 'failed', summary, assertions });
    return { id, result: 'failed', assertions, summary };
  }
}

async function main() {
  const call = createClient(process.env.PORTAL_URL || 'http://portal:8080', process.env.AGENT_TOKEN);
  const workerId = process.env.WORKER_ID || 'worker-01';
  const poll = Math.max(1000, Math.min(30000, Number(process.env.AGENT_POLL_MS) || 5000));
  let stopping = false;
  process.on('SIGTERM', () => { stopping = true; });
  process.on('SIGINT', () => { stopping = true; });
  while (!stopping) {
    try {
      const result = await runOnce(call, workerId);
      if (result) console.log(JSON.stringify({ at: new Date().toISOString(), ...result }));
    } catch (err) {
      console.error(JSON.stringify({ at: new Date().toISOString(), error: String(err.message).slice(0, 240) }));
    }
    if (!stopping) await new Promise(resolve => setTimeout(resolve, poll));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch(err => { console.error(err.message); process.exitCode = 1; });
}
