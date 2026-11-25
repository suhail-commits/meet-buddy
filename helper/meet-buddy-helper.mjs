// Meet Buddy helper: a tiny local server that lets the Chrome extension use
// Claude Code (your own Claude login, no API key).
//
// Start it with:  npm run helper
//
// How it works:
// - The extension sends requests to http://127.0.0.1:7823 (only this laptop can reach it).
// - For each "session" (hint, ask, notes) we keep ONE Claude Code process running and
//   feed it messages, so there is no slow start-up for every hint.
// - Claude Code runs with ALL tools switched off: it can only reply with text,
//   never read files or run commands.
// - Only requests coming from a Chrome extension are accepted, not from websites.

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline';

const PORT = Number(process.env.MEET_BUDDY_PORT ?? 7823);
const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const ALLOWED_MODELS = new Set(['haiku', 'sonnet', 'opus']);
const TIMEOUT_MS = { hint: 60_000, ask: 120_000, notes: 600_000 };

// An empty folder for Claude Code to run in, so it doesn't pick up any project files.
const WORK_DIR = mkdtempSync(join(tmpdir(), 'meet-buddy-'));

/** @type {Map<string, Worker>} */
const workers = new Map();

class Worker {
  /** @param {string} name @param {string} model @param {string} system */
  constructor(name, model, system) {
    this.name = name;
    this.model = model;
    this.system = system;
    this.dead = false;
    /** @type {{ message: string, resolve: Function, reject: Function, latestOnly: boolean }[]} */
    this.queue = [];
    /** @type {null | { resolve: Function, reject: Function, timer: NodeJS.Timeout, startedAt: number }} */
    this.current = null;

    const systemFile = join(WORK_DIR, `${name}-system.txt`);
    writeFileSync(systemFile, system, 'utf8');

    this.proc = spawn(
      'claude',
      [
        '-p',
        '--input-format', 'stream-json',
        '--output-format', 'stream-json',
        '--verbose',
        '--model', model,
        '--tools', '', // no tools at all: text replies only
        '--strict-mcp-config', // no MCP servers
        '--setting-sources', '', // ignore your personal Claude Code settings/hooks
        '--no-session-persistence', // don't save these chats in Claude Code's history
        '--system-prompt-file', systemFile,
      ],
      { cwd: WORK_DIR, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
    );

    this.proc.stderr.on('data', (data) => log(`[${name}] ${String(data).trim()}`));
    this.proc.on('error', (error) => this.fail(`Could not start Claude Code: ${error.message}`));
    this.proc.on('exit', (code) => this.fail(`Claude Code stopped (exit code ${code}).`));

    readline.createInterface({ input: this.proc.stdout }).on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.type !== 'result' || !this.current) return;
      const { resolve, reject, timer, startedAt } = this.current;
      clearTimeout(timer);
      this.current = null;
      const ms = Date.now() - startedAt;
      if (msg.is_error || msg.subtype !== 'success') {
        reject(new Error(typeof msg.result === 'string' && msg.result ? msg.result : `Claude Code error: ${msg.subtype}`));
      } else {
        resolve({ text: String(msg.result ?? '').trim(), ms });
      }
      this.next();
    });
  }

  /** @param {string} message @param {boolean} latestOnly */
  ask(message, latestOnly) {
    if (this.dead) return Promise.reject(new Error('Claude Code session is not running.'));
    if (latestOnly) {
      // For live hints only the newest request matters: drop older waiting ones.
      for (const waiting of this.queue.splice(0)) waiting.resolve({ text: '', skipped: true, ms: 0 });
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ message, resolve, reject, latestOnly });
      this.next();
    });
  }

  next() {
    if (this.current || this.dead) return;
    const job = this.queue.shift();
    if (!job) return;
    const timer = setTimeout(() => {
      this.fail('Claude Code took too long to answer.');
    }, TIMEOUT_MS[this.name] ?? 120_000);
    this.current = { resolve: job.resolve, reject: job.reject, timer, startedAt: Date.now() };
    this.proc.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: job.message } }) + '\n');
  }

  /** @param {string} reason */
  fail(reason) {
    if (this.dead) return;
    this.dead = true;
    if (this.current) {
      clearTimeout(this.current.timer);
      this.current.reject(new Error(reason));
      this.current = null;
    }
    for (const waiting of this.queue.splice(0)) waiting.reject(new Error(reason));
    if (workers.get(this.name) === this) workers.delete(this.name);
    this.proc.kill();
    log(`[${this.name}] ${reason}`);
  }
}

/** Returns the running session, starting (or restarting) it if needed. */
function getWorker(name, model, system) {
  const existing = workers.get(name);
  if (existing && !existing.dead && existing.model === model && existing.system === system) return existing;
  existing?.fail('Restarting with new settings.');
  const worker = new Worker(name, model, system);
  workers.set(name, worker);
  log(`[${name}] started Claude Code session (${model})`);
  return worker;
}

function log(text) {
  console.log(`${new Date().toLocaleTimeString()}  ${text}`);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request too large.'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('Invalid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, body, origin) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
  });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin ?? '';
  // Only the Chrome extension may use the helper, not websites you visit.
  if (!origin.startsWith('chrome-extension://')) {
    return send(res, 403, { ok: false, error: 'Only the Meet Buddy extension can use this helper.' });
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  try {
    if (req.method === 'GET' && req.url === '/health') {
      return send(res, 200, { ok: true, sessions: [...workers.keys()] }, origin);
    }

    if (req.method === 'POST' && req.url === '/ask') {
      const body = await readJson(req);
      const { session, model, system, message, latestOnly } = body;
      if (!['hint', 'ask', 'notes'].includes(session)) throw new Error('Unknown session.');
      if (!ALLOWED_MODELS.has(model)) throw new Error('Unknown model.');
      if (typeof system !== 'string' || typeof message !== 'string' || !message.trim()) {
        throw new Error('Missing system prompt or message.');
      }
      const result = await getWorker(session, model, system).ask(message, Boolean(latestOnly));
      if (!result.skipped) log(`[${session}] answered in ${result.ms} ms`);
      return send(res, 200, { ok: true, ...result }, origin);
    }

    if (req.method === 'POST' && req.url === '/reset') {
      // A new meeting: forget the previous conversation.
      const { session } = await readJson(req);
      const names = session ? [session] : [...workers.keys()];
      for (const name of names) workers.get(name)?.fail('Reset for a new meeting.');
      return send(res, 200, { ok: true }, origin);
    }

    send(res, 404, { ok: false, error: 'Not found.' }, origin);
  } catch (error) {
    send(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) }, origin);
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Is the Meet Buddy helper already running in another window?`);
  } else {
    console.error(error);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log('');
  console.log(`  Meet Buddy helper is running on http://${HOST}:${PORT}`);
  console.log('  It uses your Claude Code login. Keep this window open during meetings.');
  console.log('  Press Ctrl+C to stop.');
  console.log('');
});

function shutdown() {
  for (const worker of workers.values()) worker.fail('Helper shutting down.');
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
