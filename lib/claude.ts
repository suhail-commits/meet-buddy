// Talking to Claude, through the local helper (helper/meet-buddy-helper.mjs),
// which uses your Claude Code login. Start it with: npm run helper
//
// Sessions:
// - "hint":  fast model for live hints
// - "ask":   for questions you type into "Ask buddy"
// - "notes": strongest model for the after-call notes

export const HELPER_URL = 'http://127.0.0.1:7823';

export type ClaudeSession = 'hint' | 'ask' | 'notes';
export type ClaudeModel = 'haiku' | 'sonnet' | 'opus';

export interface AskOptions {
  session: ClaudeSession;
  model: ClaudeModel;
  /** instructions for Claude; changing them restarts that session */
  system: string;
  message: string;
  /** live hints: if Claude is still busy, drop older waiting requests */
  latestOnly?: boolean;
}

export interface AskResult {
  text: string;
  ms: number;
  /** true if a newer request replaced this one before it ran */
  skipped?: boolean;
}

const NOT_RUNNING =
  'The Meet Buddy helper is not running. Open a terminal in the project folder and run: npm run helper';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${HELPER_URL}${path}`, init);
  } catch {
    throw new Error(NOT_RUNNING);
  }
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & T;
  if (!res.ok || !body.ok) throw new Error(body.error ?? `Helper error (${res.status}).`);
  return body;
}

/** true if the helper is running and reachable */
export async function checkHelper(): Promise<boolean> {
  try {
    await call('/health');
    return true;
  } catch {
    return false;
  }
}

export function askClaude(options: AskOptions): Promise<AskResult> {
  return call<AskResult>('/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
}

/** Start fresh (e.g. a new meeting): Claude forgets the earlier conversation. */
export async function resetClaude(session?: ClaudeSession): Promise<void> {
  await call('/reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ session }),
  });
}
