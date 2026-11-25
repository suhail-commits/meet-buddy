// Settings and API keys, saved in Chrome's storage on this laptop only.
// (Claude needs no key: it goes through the local helper and your Claude Code login.)

export interface Settings {
  assemblyAiKey: string;
}

const DEFAULTS: Settings = { assemblyAiKey: '' };

export async function getSettings(): Promise<Settings> {
  const saved = await browser.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...(saved as Partial<Settings>) };
}

export async function saveSettings(changes: Partial<Settings>): Promise<void> {
  await browser.storage.local.set(changes);
}
