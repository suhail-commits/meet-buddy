// The background worker: the "traffic controller" of the extension. It has no screen.
// - Makes the toolbar icon open the side panel.
// - When you press Start: gets permission to hear the tab, opens the hidden
//   offscreen page, and tells it to start.
import type { BackgroundMsg, CaptureState, OffscreenMsg, Reply } from '@/lib/messages';
import { getSettings } from '@/lib/settings';

const OFFSCREEN_URL = '/offscreen.html';

export default defineBackground(() => {
  browser.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => console.error('Could not set side panel behaviour', error));

  browser.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
    const msg = raw as BackgroundMsg;
    if (msg?.target !== 'background') return;
    handle(msg).then(sendResponse, (error: unknown) =>
      sendResponse({ ok: false, error: friendlyError(error) } satisfies Reply),
    );
    return true; // tells Chrome we'll reply later
  });
});

async function handle(msg: BackgroundMsg): Promise<Reply | CaptureState> {
  switch (msg.type) {
    case 'start': {
      const { assemblyAiKey } = await getSettings();
      if (!assemblyAiKey) {
        return { ok: false, error: 'Add your AssemblyAI API key in Settings first.' };
      }
      const streamId = await browser.tabCapture.getMediaStreamId({ targetTabId: msg.tabId });
      await ensureOffscreen();
      return sendToOffscreen({ target: 'offscreen', type: 'start', streamId, assemblyAiKey });
    }
    case 'stop':
      if (!(await hasOffscreen())) return { ok: true };
      return sendToOffscreen({ target: 'offscreen', type: 'stop' });
    case 'get-state':
      if (!(await hasOffscreen())) return { status: 'idle', lines: [] } satisfies CaptureState;
      return sendToOffscreen({ target: 'offscreen', type: 'get-state' });
  }
}

async function hasOffscreen(): Promise<boolean> {
  const contexts = await browser.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT' as Browser.runtime.ContextType],
    documentUrls: [browser.runtime.getURL(OFFSCREEN_URL)],
  });
  return contexts.length > 0;
}

async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  await browser.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA' as Browser.offscreen.Reason],
    justification: 'Capture the meeting tab and microphone audio for live transcription.',
  });
}

/** Sends to the offscreen page, retrying briefly in case it is still loading. */
async function sendToOffscreen<T>(msg: OffscreenMsg): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return (await browser.runtime.sendMessage(msg)) as T;
    } catch (error) {
      if (attempt >= 5) throw error;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

function friendlyError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (text.includes('not been invoked')) {
    return 'Chrome needs you to click the Meet Buddy toolbar icon while you are on the meeting tab. Do that, then press Start again.';
  }
  if (text.includes('active stream')) {
    return 'This tab is already being captured. Press Stop first.';
  }
  if (text.includes('Chrome pages cannot be captured')) {
    return 'Chrome settings pages cannot be captured. Open your meeting tab and press Start there.';
  }
  return text;
}
