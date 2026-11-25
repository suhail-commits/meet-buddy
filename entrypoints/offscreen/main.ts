// The hidden offscreen page: does all the audio work.
// 1. Captures the meeting tab's sound ("Them") and the microphone ("You").
// 2. Plays the tab's sound back, because Chrome mutes a tab while it's captured.
// 3. Streams both to AssemblyAI and keeps the live transcript.
// Note: offscreen pages can only use chrome.runtime, so the background worker
// passes in the API key.
import { connectStt, STT_SAMPLE_RATE, type SttConnection } from '@/lib/stt';
import type { CaptureState, OffscreenMsg, PanelMsg, Speaker } from '@/lib/messages';

interface Session {
  streams: MediaStream[];
  contexts: AudioContext[];
  connections: SttConnection[];
}

let session: Session | null = null;
const state: CaptureState = { status: 'idle', lines: [] };

function toPanel(msg: PanelMsg) {
  // Nobody may be listening (side panel closed). That's fine.
  browser.runtime.sendMessage(msg).catch(() => {});
}

function setStatus(status: CaptureState['status'], extra: { error?: string; warning?: string } = {}) {
  state.status = status;
  state.error = extra.error;
  state.warning = extra.warning ?? (status === 'idle' || status === 'error' ? undefined : state.warning);
  toPanel({ target: 'panel', type: 'state', state });
}

function upsertLine(speaker: Speaker, turnOrder: number, text: string, final: boolean) {
  if (!text.trim()) return;
  const id = `${speaker}-${turnOrder}`;
  let line = state.lines.find((l) => l.id === id);
  if (line) {
    if (line.final && !final) return; // never go backwards
    line.text = text;
    line.final = final;
  } else {
    line = { id, speaker, text, final, at: Date.now() };
    state.lines.push(line);
  }
  toPanel({ target: 'panel', type: 'line', line });
}

async function openChannel(speaker: Speaker, stream: MediaStream, ctx: AudioContext, apiKey: string) {
  const connection = await connectStt(apiKey, {
    onTurn: (turn) => upsertLine(speaker, turn.turnOrder, turn.text, turn.final),
    onDrop: (reason) => {
      if (!session) return;
      // Shut everything down cleanly so you can press Start again.
      void stop().then(() => setStatus('error', { error: `Transcription for "${speaker}" stopped: ${reason}` }));
    },
  });

  const source = ctx.createMediaStreamSource(stream);
  const worklet = new AudioWorkletNode(ctx, 'pcm-capture');
  worklet.port.onmessage = (event) => connection.sendAudio(event.data as ArrayBuffer);
  // Web Audio only processes nodes that lead to the speakers, so we route the
  // worklet into a silent (volume 0) node to keep it running.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  source.connect(worklet).connect(mute).connect(ctx.destination);
  return connection;
}

async function start(streamId: string, apiKey: string): Promise<void> {
  if (session) return;
  state.lines = [];
  setStatus('starting');
  const current: Session = { streams: [], contexts: [], connections: [] };
  session = current;

  try {
    // Their voices: the meeting tab's sound.
    const tabStream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } } as MediaTrackConstraints,
      video: false,
    });
    current.streams.push(tabStream);
    tabStream.getAudioTracks()[0]?.addEventListener('ended', () => void stop());

    // Keep the meeting audible for you.
    const playback = new AudioContext();
    current.contexts.push(playback);
    playback.createMediaStreamSource(tabStream).connect(playback.destination);

    // Your voice: the microphone. If it fails, carry on with their voices only.
    let warning: string | undefined;
    let micStream: MediaStream | null = null;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      current.streams.push(micStream);
    } catch {
      warning = 'Microphone not allowed, so only the other people are transcribed. Open Settings and click "Allow microphone".';
    }

    // Converts audio to 16 kHz for AssemblyAI.
    const processing = new AudioContext({ sampleRate: STT_SAMPLE_RATE });
    current.contexts.push(processing);
    await processing.audioWorklet.addModule(browser.runtime.getURL('/pcm-worklet.js'));

    current.connections.push(await openChannel('Them', tabStream, processing, apiKey));
    if (micStream) current.connections.push(await openChannel('You', micStream, processing, apiKey));

    if (session === current) setStatus('live', { warning });
  } catch (error) {
    await cleanup(current);
    if (session === current) session = null;
    setStatus('error', { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

async function cleanup(s: Session) {
  await Promise.all(s.connections.map((c) => c.close()));
  s.streams.forEach((stream) => stream.getTracks().forEach((track) => track.stop()));
  await Promise.all(s.contexts.map((ctx) => ctx.close().catch(() => {})));
}

async function stop(): Promise<void> {
  const current = session;
  if (!current) return;
  setStatus('stopping');
  session = null;
  await cleanup(current);
  setStatus('idle');
}

browser.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
  const msg = raw as OffscreenMsg;
  if (msg?.target !== 'offscreen') return;

  if (msg.type === 'get-state') {
    sendResponse(state);
    return;
  }
  const work = msg.type === 'start' ? start(msg.streamId, msg.assemblyAiKey) : stop();
  work.then(
    () => sendResponse({ ok: true }),
    (error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }),
  );
  return true; // tells Chrome we'll reply later
});
