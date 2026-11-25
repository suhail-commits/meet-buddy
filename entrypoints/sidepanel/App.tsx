// The side panel: what you see next to your meeting tab.
// Start/Stop, the live transcript, and the "Ask buddy" box (answered by Claude Code).
import { useEffect, useRef, useState } from 'react';
import { askClaude, resetClaude } from '@/lib/claude';
import type { BackgroundMsg, CaptureState, PanelMsg, Reply, TranscriptLine } from '@/lib/messages';
import { ASK_SYSTEM, askMessage } from '@/lib/prompts';
import { getSettings } from '@/lib/settings';

interface Answer {
  id: number;
  question: string;
  text?: string;
  error?: string;
}

function toBackground<T>(msg: BackgroundMsg): Promise<T> {
  return browser.runtime.sendMessage(msg) as Promise<T>;
}

const STATUS_TEXT: Record<CaptureState['status'], string> = {
  idle: 'Not listening',
  starting: 'Starting…',
  live: 'Listening',
  stopping: 'Stopping…',
  error: 'Stopped with a problem',
};

export default function App() {
  const [state, setState] = useState<CaptureState>({ status: 'idle', lines: [] });
  const [hasKey, setHasKey] = useState(true);
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState<Answer[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const linesRef = useRef<TranscriptLine[]>([]);
  linesRef.current = state.lines;

  // On open: load the current state (a meeting may already be running).
  useEffect(() => {
    toBackground<CaptureState>({ target: 'background', type: 'get-state' })
      .then((s) => s && 'lines' in s && setState(s))
      .catch(() => {});
    getSettings().then((s) => setHasKey(Boolean(s.assemblyAiKey)));

    const onStorage = () => getSettings().then((s) => setHasKey(Boolean(s.assemblyAiKey)));
    browser.storage.onChanged.addListener(onStorage);

    const onMessage = (raw: unknown) => {
      const msg = raw as PanelMsg;
      if (msg?.target !== 'panel') return;
      if (msg.type === 'state') setState(msg.state);
      if (msg.type === 'line') setState((prev) => ({ ...prev, lines: upsert(prev.lines, msg.line) }));
    };
    browser.runtime.onMessage.addListener(onMessage);
    return () => {
      browser.runtime.onMessage.removeListener(onMessage);
      browser.storage.onChanged.removeListener(onStorage);
    };
  }, []);

  // Keep the newest line in view.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [state.lines]);

  const listening = state.status === 'live' || state.status === 'starting';

  async function onAsk(event: React.FormEvent) {
    event.preventDefault();
    const q = question.trim();
    if (!q) return;
    const id = Date.now();
    setQuestion('');
    setAnswers((prev) => [{ id, question: q }, ...prev]);
    try {
      const result = await askClaude({
        session: 'ask',
        model: 'sonnet',
        system: ASK_SYSTEM,
        message: askMessage(q, linesRef.current),
      });
      setAnswers((prev) => prev.map((a) => (a.id === id ? { ...a, text: result.text } : a)));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setAnswers((prev) => prev.map((a) => (a.id === id ? { ...a, error: message } : a)));
    }
  }

  async function onStart() {
    setBusy(true);
    setAnswers([]);
    // New meeting: Claude forgets the previous one. Fine if the helper isn't running yet.
    resetClaude().catch(() => {});
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error('Could not find the meeting tab. Click on it and try again.');
      const reply = await toBackground<Reply>({ target: 'background', type: 'start', tabId: tab.id });
      if (!reply?.ok) setState((prev) => ({ ...prev, status: 'error', error: reply?.error ?? 'Could not start.' }));
    } catch (error) {
      setState((prev) => ({ ...prev, status: 'error', error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  }

  async function onStop() {
    setBusy(true);
    try {
      await toBackground<Reply>({ target: 'background', type: 'stop' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex h-screen flex-col bg-slate-50 text-slate-900">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
        <div>
          <h1 className="text-base font-semibold">Meet Buddy</h1>
          <p className="flex items-center gap-1.5 text-xs text-slate-500">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                state.status === 'live' ? 'animate-pulse bg-red-500' : state.status === 'error' ? 'bg-amber-500' : 'bg-slate-300'
              }`}
            />
            {STATUS_TEXT[state.status]}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-100"
            onClick={() => browser.runtime.openOptionsPage()}
          >
            Settings
          </button>
          {listening ? (
            <button
              className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              onClick={onStop}
              disabled={busy || state.status === 'starting'}
            >
              Stop
            </button>
          ) : (
            <button
              className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              onClick={onStart}
              disabled={busy || !hasKey || state.status === 'stopping'}
            >
              Start
            </button>
          )}
        </div>
      </header>

      {!hasKey && (
        <Notice tone="info">
          First, add your AssemblyAI API key in{' '}
          <button className="underline" onClick={() => browser.runtime.openOptionsPage()}>
            Settings
          </button>
          .
        </Notice>
      )}
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.warning && <Notice tone="warn">{state.warning}</Notice>}

      <section className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
        {state.lines.length === 0 ? (
          <p className="mt-8 text-center text-sm text-slate-400">
            {listening
              ? 'Listening… the transcript will appear here.'
              : 'Open your meeting tab, then press Start. Tip: wear headphones so your mic doesn’t pick up the other people.'}
          </p>
        ) : (
          state.lines.map((line) => <Line key={line.id} line={line} />)
        )}
        <div ref={bottomRef} />
      </section>

      <section className="border-t border-slate-200 bg-white px-4 py-3">
        {answers.length > 0 && (
          <div className="mb-3 max-h-64 space-y-2 overflow-y-auto">
            {answers.map((a) => (
              <div key={a.id} className="rounded-lg bg-emerald-50 px-3 py-2 text-sm">
                <p className="text-xs font-medium text-emerald-800">{a.question}</p>
                {a.text && <p className="mt-1 whitespace-pre-wrap text-slate-800">{a.text}</p>}
                {a.error && <p className="mt-1 text-red-700">{a.error}</p>}
                {!a.text && !a.error && <p className="mt-1 text-slate-400">Thinking…</p>}
              </div>
            ))}
          </div>
        )}
        <form className="flex gap-2" onSubmit={onAsk}>
          <input
            className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
            placeholder="Ask buddy, e.g. what does ARR mean?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button
            className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            type="submit"
            disabled={!question.trim()}
          >
            Ask
          </button>
        </form>
      </section>
    </main>
  );
}

function Line({ line }: { line: TranscriptLine }) {
  const you = line.speaker === 'You';
  return (
    <div className={`flex flex-col ${you ? 'items-end' : 'items-start'}`}>
      <span className="mb-0.5 text-[11px] font-medium text-slate-400">{line.speaker}</span>
      <p
        className={`max-w-[90%] rounded-lg px-3 py-1.5 text-sm ${
          you ? 'bg-indigo-50 text-indigo-950' : 'bg-white text-slate-800 shadow-sm'
        } ${line.final ? '' : 'opacity-60'}`}
      >
        {line.text}
      </p>
    </div>
  );
}

function Notice({ tone, children }: { tone: 'info' | 'warn' | 'error'; children: React.ReactNode }) {
  const styles = {
    info: 'bg-indigo-50 text-indigo-900',
    warn: 'bg-amber-50 text-amber-900',
    error: 'bg-red-50 text-red-900',
  }[tone];
  return <div className={`mx-4 mt-3 rounded-md px-3 py-2 text-xs ${styles}`}>{children}</div>;
}

function upsert(lines: TranscriptLine[], line: TranscriptLine): TranscriptLine[] {
  const index = lines.findIndex((l) => l.id === line.id);
  if (index === -1) return [...lines, line];
  const next = lines.slice();
  next[index] = line;
  return next;
}
