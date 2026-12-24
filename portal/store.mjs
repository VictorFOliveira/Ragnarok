import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { PROFILES, initialState, applyAction } from '../shared/world.mjs';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export class Store {
  constructor(path) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
        email TEXT NOT NULL COLLATE NOCASE UNIQUE, enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        origin TEXT NOT NULL DEFAULT 'admin', password_hash TEXT, password_salt TEXT,
        email_verified INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS administrators (
        username TEXT PRIMARY KEY, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
        is_demo INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires_at INTEGER NOT NULL, admin_username TEXT
      );
      CREATE TABLE IF NOT EXISTS audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL,
        target TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1, interval_ms INTEGER NOT NULL, due_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id),
        worker_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('running','passed','failed')),
        state_json TEXT NOT NULL, steps INTEGER NOT NULL DEFAULT 0, assertions INTEGER NOT NULL DEFAULT 0,
        summary TEXT, started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, ended_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS runs_agent_time ON runs(agent_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS runs_time ON runs(started_at DESC);
      CREATE INDEX IF NOT EXISTS runs_ended_time ON runs(ended_at);
      CREATE TABLE IF NOT EXISTS events (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
        action_json TEXT NOT NULL, result_json TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(run_id,seq)
      );
      CREATE TABLE IF NOT EXISTS worker (
        id INTEGER PRIMARY KEY CHECK(id=1), worker_id TEXT NOT NULL, heartbeat_at INTEGER NOT NULL
      );
    `);
    // Upgrade the first MVP database in place; preserve existing account records.
    this.tx(() => {
      const sessionColumns = new Set(this.db.prepare('PRAGMA table_info(sessions)').all().map(x => x.name));
      if (!sessionColumns.has('admin_username')) this.db.exec('ALTER TABLE sessions ADD COLUMN admin_username TEXT');
      this.db.exec('DELETE FROM sessions WHERE admin_username IS NULL');
      const columns = new Set(this.db.prepare('PRAGMA table_info(accounts)').all().map(x => x.name));
      const migrations = {
        origin: "TEXT NOT NULL DEFAULT 'admin'",
        password_hash: "TEXT",
        password_salt: "TEXT",
        email_verified: "INTEGER NOT NULL DEFAULT 0"
      };
      for (const [column, definition] of Object.entries(migrations)) {
        if (!columns.has(column)) this.db.exec(`ALTER TABLE accounts ADD COLUMN ${column} ${definition}`);
      }
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS player_sessions (
          token_hash TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          csrf TEXT NOT NULL, expires_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS player_sessions_player ON player_sessions(player_id);
        CREATE INDEX IF NOT EXISTS player_sessions_expiry ON player_sessions(expires_at);
      `);
    });
    PROFILES.forEach((p, i) => this.db.prepare(
      'INSERT OR IGNORE INTO agents(id,name,description,interval_ms,due_at) VALUES(?,?,?,?,?)'
    ).run(p.id, p.name, p.description, p.intervalMs, Date.now() + i * 1000));
  }
  close() { this.db.close(); }
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  log(actor, action, target) {
    this.db.prepare('INSERT INTO audit(actor,action,target,at) VALUES(?,?,?,?)').run(actor, action, target, Date.now());
    this.db.exec('DELETE FROM audit WHERE id IN (SELECT id FROM audit ORDER BY id DESC LIMIT -1 OFFSET 1000)');
  }
  bootstrapAdmin(username, passwordHash, passwordSalt, {demo=false,reset=false}={}) {
    return this.tx(() => {
      const existing = this.adminForAuth(username);
      const now = Date.now();
      if (existing) {
        if (existing.isDemo !== demo && !reset) throw new Error('A conta existente pertence a outro modo. Defina ADMIN_RESET_PASSWORD=true para trocar a credencial explicitamente.');
        if (reset) {
          this.db.prepare('UPDATE administrators SET password_hash=?,password_salt=?,is_demo=?,updated_at=? WHERE username=?').run(passwordHash,passwordSalt,Number(demo),now,username);
          this.db.exec('DELETE FROM sessions');
          this.log(username,'ADMIN_SENHA_ALTERADA','Portal');
        }
      } else {
        this.db.prepare('INSERT INTO administrators(username,password_hash,password_salt,is_demo,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(username,passwordHash,passwordSalt,Number(demo),now,now);
        this.log(username,'ADMIN_CRIADO','Portal');
      }
      return this.adminForAuth(username);
    });
  }
  adminForAuth(username) {
    const row = this.db.prepare('SELECT username,password_hash AS passwordHash,password_salt AS passwordSalt,is_demo AS isDemo FROM administrators WHERE username=?').get(username);
    return row ? {...row,isDemo:!!row.isDemo} : null;
  }
  addSession(hash, csrf, expiry,username) {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
    this.db.prepare('INSERT INTO sessions(token_hash,csrf,expires_at,admin_username) VALUES(?,?,?,?)').run(hash, csrf, expiry,username);
  }
  session(hash,username) { return this.db.prepare('SELECT csrf FROM sessions WHERE token_hash=? AND expires_at>? AND admin_username=?').get(hash, Date.now(),username); }
  dropSession(hash) { this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash); }
  accounts(search = '') {
    const pattern = '%' + search.replace(/[%_\\]/g, '\\$&') + '%';
    return this.db.prepare(`SELECT id,username,email,enabled,created_at AS createdAt,updated_at AS updatedAt,origin,email_verified AS emailVerified,(password_hash IS NOT NULL) AS credentialReady FROM accounts WHERE username LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' ORDER BY created_at DESC LIMIT 500`).all(pattern, pattern).map(x => ({ ...x, enabled: !!x.enabled, emailVerified: !!x.emailVerified, credentialReady: !!x.credentialReady }));
  }
  addAccount(username, email, actor) {
    const id = randomUUID(), now = Date.now();
    return this.tx(() => {
      if (this.db.prepare('SELECT 1 FROM accounts WHERE username=? OR email=?').get(username, email)) throw new ApiError(409, 'Usuário ou e-mail já cadastrado.');
      this.db.prepare('INSERT INTO accounts(id,username,email,enabled,created_at,updated_at) VALUES(?,?,?,1,?,?)').run(id, username, email, now, now);
      this.log(actor, 'CONTA_CRIADA', username);
      return { id, username, email, enabled: true, createdAt: now, updatedAt: now, origin: 'admin', credentialReady: false, emailVerified: false };
    });
  }
  registerPlayer(username, email, passwordHash, passwordSalt) {
    const id = randomUUID(), now = Date.now();
    return this.tx(() => {
      if (this.db.prepare('SELECT 1 FROM accounts WHERE username=? OR email=?').get(username, email)) throw new ApiError(409, 'Usuário ou e-mail indisponível.');
      this.db.prepare("INSERT INTO accounts(id,username,email,enabled,created_at,updated_at,origin,password_hash,password_salt) VALUES(?,?,?,1,?,?,'player',?,?)")
        .run(id, username, email, now, now, passwordHash, passwordSalt);
      this.log(username, 'JOGADOR_CADASTRADO', username);
      return this.playerProfile(id);
    });
  }
  playerProfile(id) {
    const a = this.db.prepare('SELECT id,username,email,enabled,email_verified AS emailVerified,created_at AS createdAt FROM accounts WHERE id=?').get(id);
    return a ? { ...a, enabled: !!a.enabled, emailVerified: !!a.emailVerified } : null;
  }
  playerForAuth(identifier) {
    return this.db.prepare('SELECT id,username,enabled,password_hash AS passwordHash,password_salt AS passwordSalt FROM accounts WHERE username=? OR email=?').get(identifier, identifier);
  }
  addPlayerSession(hash, id, csrf, expiry) {
    this.db.prepare('DELETE FROM player_sessions WHERE expires_at<=?').run(Date.now());
    const r = this.db.prepare('INSERT INTO player_sessions(token_hash,player_id,csrf,expires_at) SELECT ?,id,?,? FROM accounts WHERE id=? AND enabled=1 AND password_hash IS NOT NULL').run(hash,csrf,expiry,id);
    if (!r.changes) throw new ApiError(401, 'Usuário ou senha inválidos.');
  }
  playerSession(hash) {
    const row = this.db.prepare('SELECT s.csrf,s.player_id AS playerId FROM player_sessions s JOIN accounts a ON a.id=s.player_id WHERE s.token_hash=? AND s.expires_at>? AND a.enabled=1 AND a.password_hash IS NOT NULL').get(hash, Date.now());
    if (!row) return null;
    return { csrf: row.csrf, profile: this.playerProfile(row.playerId) };
  }
  dropPlayerSession(hash) { this.db.prepare('DELETE FROM player_sessions WHERE token_hash=?').run(hash); }
  setAccount(id, enabled, actor) {
    return this.tx(() => {
      const row = this.db.prepare('SELECT username FROM accounts WHERE id=?').get(id);
      if (!row) throw new ApiError(404, 'Conta não encontrada.');
      this.db.prepare('UPDATE accounts SET enabled=?,updated_at=? WHERE id=?').run(Number(enabled), Date.now(), id);
      if (!enabled) this.db.prepare('DELETE FROM player_sessions WHERE player_id=?').run(id);
      this.log(actor, enabled ? 'CONTA_ATIVADA' : 'CONTA_DESATIVADA', row.username);
      return { id, enabled };
    });
  }
  agentList() {
    return this.db.prepare(`SELECT a.id,a.name,a.description,a.enabled,a.interval_ms AS intervalMs,a.due_at AS dueAt,
      r.status AS lastStatus,r.started_at AS lastRunAt,r.ended_at AS lastEndAt,
      (SELECT COUNT(*) FROM runs t WHERE t.agent_id=a.id) AS runs
      FROM agents a LEFT JOIN runs r ON r.id=(SELECT id FROM runs WHERE agent_id=a.id ORDER BY started_at DESC,rowid DESC LIMIT 1)
      ORDER BY a.id`).all().map(x => ({ ...x, enabled: !!x.enabled }));
  }
  setAgent(id, enabled, actor) {
    return this.tx(() => {
      const row = this.db.prepare('SELECT name FROM agents WHERE id=?').get(id);
      if (!row) throw new ApiError(404, 'Agente não encontrado.');
      this.db.prepare('UPDATE agents SET enabled=?,due_at=? WHERE id=?').run(Number(enabled), Date.now(), id);
      this.log(actor, enabled ? 'AGENTE_ATIVADO' : 'AGENTE_PAUSADO', row.name);
      return { id, enabled };
    });
  }
  runNow(id, actor) {
    return this.tx(() => {
      const row = this.db.prepare('SELECT name,enabled FROM agents WHERE id=?').get(id);
      if (!row) throw new ApiError(404, 'Agente não encontrado.');
      if (!row.enabled) throw new ApiError(409, 'Ative o agente antes de executar.');
      this.db.prepare('UPDATE agents SET due_at=? WHERE id=?').run(Date.now(), id);
      this.log(actor, 'AGENTE_ENFILEIRADO', row.name);
      return { id, queued: true };
    });
  }
  heartbeat(workerId) {
    this.db.prepare('INSERT INTO worker VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET worker_id=excluded.worker_id,heartbeat_at=excluded.heartbeat_at').run(workerId, Date.now());
  }
  worker() {
    const x = this.db.prepare('SELECT worker_id AS id, heartbeat_at AS heartbeatAt FROM worker WHERE id=1').get();
    return x ? { ...x, online: Date.now() - x.heartbeatAt < 45000 } : { id: null, heartbeatAt: null, online: false };
  }
  claim(workerId) {
    return this.tx(() => {
      const now = Date.now();
      this.db.prepare("UPDATE runs SET status='failed',summary='Execução expirada: worker sem resposta',updated_at=?,ended_at=? WHERE status='running' AND updated_at<?").run(now, now, now - 120000);
      const a = this.db.prepare(`SELECT * FROM agents a WHERE enabled=1 AND due_at<=?
        AND NOT EXISTS(SELECT 1 FROM runs r WHERE r.agent_id=a.id AND r.status='running')
        ORDER BY due_at,id LIMIT 1`).get(now);
      if (!a) return null;
      const id = randomUUID(), state = initialState();
      this.db.prepare("INSERT INTO runs(id,agent_id,worker_id,status,state_json,started_at,updated_at) VALUES(?,?,?,'running',?,?,?)").run(id, a.id, workerId, JSON.stringify(state), now, now);
      this.db.prepare('UPDATE agents SET due_at=? WHERE id=?').run(now + a.interval_ms, a.id);
      this.db.prepare("DELETE FROM runs WHERE status!='running' AND ended_at<?").run(now - 172800000);
      return { id, profile: a.id, state };
    });
  }
  applyRunAction(id, seq, action) {
    return this.tx(() => {
      const r = this.db.prepare('SELECT * FROM runs WHERE id=?').get(id);
      if (!r) throw new ApiError(404, 'Execução não encontrada.');
      const encoded = JSON.stringify(action);
      const old = this.db.prepare('SELECT action_json,result_json FROM events WHERE run_id=? AND seq=?').get(id, seq);
      if (old) {
        if (old.action_json !== encoded) throw new ApiError(409, 'Sequência já utilizada.');
        return JSON.parse(old.result_json);
      }
      if (r.status !== 'running' || seq !== r.steps + 1 || seq > 30) throw new ApiError(409, 'Execução ou sequência inválida.');
      const result = applyAction(JSON.parse(r.state_json), action);
      const now = Date.now();
      this.db.prepare('INSERT INTO events VALUES(?,?,?,?,?)').run(id, seq, encoded, JSON.stringify(result), now);
      this.db.prepare('UPDATE runs SET state_json=?,steps=?,updated_at=? WHERE id=?').run(JSON.stringify(result.state), seq, now, id);
      return result;
    });
  }
  finish(id, result, summary, assertions) {
    return this.tx(() => {
      const r = this.db.prepare('SELECT * FROM runs WHERE id=?').get(id);
      if (!r) throw new ApiError(404, 'Execução não encontrada.');
      if (r.status !== 'running') {
        if (r.status === result && r.summary === summary && r.assertions === assertions) return { id, result };
        throw new ApiError(409, 'Execução já finalizada.');
      }
      if (result === 'passed' && (r.steps < 1 || assertions !== r.steps + 1 || JSON.parse(r.state_json).online)) throw new ApiError(422, 'Conclusão de sucesso inconsistente.');
      const now = Date.now();
      this.db.prepare('UPDATE runs SET status=?,summary=?,assertions=?,updated_at=?,ended_at=? WHERE id=?').run(result, summary, assertions, now, now, id);
      return { id, result };
    });
  }
  runs(limit = 60) {
    return this.db.prepare(`SELECT r.id,r.agent_id AS agentId,a.name AS agentName,r.status,r.steps,r.assertions,r.summary,
      r.started_at AS startedAt,r.ended_at AS endedAt,r.worker_id AS workerId
      FROM runs r JOIN agents a ON a.id=r.agent_id ORDER BY r.started_at DESC,r.rowid DESC LIMIT ?`).all(limit);
  }
  runDetail(id) {
    const r = this.db.prepare(`SELECT r.id,r.agent_id AS agentId,a.name AS agentName,r.status,r.steps,r.assertions,r.summary,
      r.started_at AS startedAt,r.ended_at AS endedAt,r.worker_id AS workerId,r.state_json AS stateJson
      FROM runs r JOIN agents a ON a.id=r.agent_id WHERE r.id=?`).get(id);
    if (!r) throw new ApiError(404, 'Execução não encontrada.');
    const events = this.db.prepare('SELECT * FROM events WHERE run_id=? ORDER BY seq').all(id).map(e => ({ seq: e.seq, action: JSON.parse(e.action_json), ...JSON.parse(e.result_json), at: e.at }));
    const { stateJson, ...run } = r;
    return { ...run, state: JSON.parse(stateJson), events };
  }
  audit() { return this.db.prepare('SELECT id,actor,action,target,at FROM audit ORDER BY id DESC LIMIT 100').all(); }
  dashboard() {
    const accounts = this.db.prepare(`SELECT COUNT(*) AS total,COALESCE(SUM(enabled),0) AS active,COALESCE(SUM(origin='player'),0) AS players,COALESCE(SUM(origin='player' AND enabled=1),0) AS activePlayers FROM accounts`).get();
    const results = this.db.prepare(`SELECT COUNT(*) AS total,COALESCE(SUM(status='passed'),0) AS passed,
      COALESCE(SUM(status='failed'),0) AS failed,COALESCE(SUM(status='running'),0) AS running
      FROM runs WHERE started_at>=?`).get(Date.now() - 86400000);
    const finished = results.passed + results.failed;
    return { accounts, results: { ...results, passRate: finished ? Math.round(results.passed / finished * 100) : null }, agents: this.agentList(), worker: this.worker(), recent: this.runs(8) };
  }
}
