// Settings page: microphone permission, AssemblyAI key, Claude Code helper status.
// (Document upload comes in a later step.)
import { useEffect, useState } from 'react';
import { checkHelper } from '@/lib/claude';
import { getSettings, saveSettings, type Settings } from '@/lib/settings';

type MicState = 'unknown' | 'granted' | 'denied' | 'prompt';

export default function App() {
  const [settings, setSettings] = useState<Settings>({ assemblyAiKey: '' });
  const [saved, setSaved] = useState(false);
  const [mic, setMic] = useState<MicState>('unknown');
  const [micError, setMicError] = useState('');
  const [helper, setHelper] = useState<'checking' | 'ok' | 'off'>('checking');

  async function refreshHelper() {
    setHelper('checking');
    setHelper((await checkHelper()) ? 'ok' : 'off');
  }

  useEffect(() => {
    getSettings().then(setSettings);
    void refreshHelper();
    navigator.permissions
      .query({ name: 'microphone' as PermissionName })
      .then((status) => {
        setMic(status.state as MicState);
        status.onchange = () => setMic(status.state as MicState);
      })
      .catch(() => {});
  }, []);

  async function onSave(event: React.FormEvent) {
    event.preventDefault();
    await saveSettings({ assemblyAiKey: settings.assemblyAiKey.trim() });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  // The hidden audio page can't show Chrome's "Allow microphone?" popup,
  // so we ask here once. The permission then applies to the whole extension.
  async function allowMic() {
    setMicError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setMic('granted');
    } catch {
      setMic('denied');
      setMicError(
        'Chrome blocked the microphone. Click the icon at the left of the address bar, set Microphone to "Allow", then reload this page.',
      );
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900">
      <div className="mx-auto max-w-xl space-y-8">
        <header>
          <h1 className="text-2xl font-semibold">Meet Buddy settings</h1>
          <p className="mt-1 text-sm text-slate-600">Everything here is saved only in Chrome on this laptop.</p>
        </header>

        <section className="rounded-lg bg-white p-5 shadow-sm">
          <h2 className="font-medium">1. Microphone</h2>
          <p className="mt-1 text-sm text-slate-600">
            Needed so Meet Buddy can transcribe your own voice. You only need to do this once.
          </p>
          {mic === 'granted' ? (
            <p className="mt-3 text-sm font-medium text-emerald-700">✓ Microphone allowed</p>
          ) : (
            <button className="mt-3 rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white" onClick={allowMic}>
              Allow microphone
            </button>
          )}
          {micError && <p className="mt-2 text-sm text-red-700">{micError}</p>}
        </section>

        <form className="space-y-4 rounded-lg bg-white p-5 shadow-sm" onSubmit={onSave}>
          <h2 className="font-medium">2. AssemblyAI key (speech to text)</h2>
          <label className="block">
            <span className="text-sm font-medium">AssemblyAI API key</span>
            <input
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm focus:border-indigo-500 focus:outline-none"
              type="password"
              autoComplete="off"
              value={settings.assemblyAiKey}
              onChange={(e) => setSettings({ ...settings, assemblyAiKey: e.target.value })}
            />
            <span className="mt-1 block text-xs text-slate-500">Find it in your AssemblyAI dashboard.</span>
          </label>
          <div className="flex items-center gap-3">
            <button className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white" type="submit">
              Save
            </button>
            {saved && <span className="text-sm text-emerald-700">Saved</span>}
          </div>
        </form>

        <section className="rounded-lg bg-white p-5 shadow-sm">
          <h2 className="font-medium">3. Claude (through Claude Code)</h2>
          <p className="mt-1 text-sm text-slate-600">
            Meet Buddy uses your Claude Code login, so no Claude API key is needed. Before a meeting, open a terminal in
            the project folder and run <code className="rounded bg-slate-100 px-1">npm run helper</code>, then keep that
            window open.
          </p>
          <div className="mt-3 flex items-center gap-3">
            {helper === 'ok' && <span className="text-sm font-medium text-emerald-700">✓ Helper connected</span>}
            {helper === 'off' && <span className="text-sm font-medium text-amber-700">Helper not running</span>}
            {helper === 'checking' && <span className="text-sm text-slate-500">Checking…</span>}
            <button className="rounded-md px-2 py-1 text-xs text-slate-600 hover:bg-slate-100" onClick={refreshHelper}>
              Check again
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}
