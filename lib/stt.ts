// Speech-to-text: everything specific to AssemblyAI lives in this one file,
// so another service (Soniox, Deepgram) can replace it later.
// Docs: https://www.assemblyai.com/docs/streaming/api-spec/streaming-websocket

export const STT_SAMPLE_RATE = 16000;

/** One live transcription connection (one per speaker: "You" and "Them"). */
export interface SttTurn {
  turnOrder: number;
  text: string;
  /** true once the person has finished this sentence and the text is final */
  final: boolean;
}

export interface SttConnection {
  sendAudio(pcm16: ArrayBuffer): void;
  close(): Promise<void>;
}

interface Handlers {
  onTurn(turn: SttTurn): void;
  /** the connection dropped unexpectedly */
  onDrop(reason: string): void;
}

/**
 * Browsers can't attach the API key to a live connection, so we first swap
 * the key for a short-lived token, then connect with that token.
 */
async function fetchToken(apiKey: string): Promise<string> {
  const res = await fetch('https://token.assemblyai.com/v1/token', {
    method: 'POST',
    headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ product: 'streaming', expires_in_seconds: 60 }),
  });
  if (res.ok) return ((await res.json()) as { token: string }).token;

  // Older token endpoint, in case the new one isn't available on this account.
  const legacy = await fetch('https://streaming.assemblyai.com/v3/token?expires_in_seconds=60', {
    headers: { Authorization: apiKey },
  });
  if (legacy.ok) return ((await legacy.json()) as { token: string }).token;

  if (res.status === 401 || legacy.status === 401) {
    throw new Error('AssemblyAI rejected the API key. Check it in Settings.');
  }
  throw new Error(`Could not get an AssemblyAI token (error ${res.status}).`);
}

export async function connectStt(apiKey: string, handlers: Handlers): Promise<SttConnection> {
  const token = await fetchToken(apiKey);
  const params = new URLSearchParams({
    speech_model: 'universal-streaming-english',
    sample_rate: String(STT_SAMPLE_RATE),
    encoding: 'pcm_s16le',
    format_turns: 'true', // punctuation and capitals on finished sentences
    token,
  });
  const ws = new WebSocket(`wss://streaming.assemblyai.com/v3/ws?${params}`);
  ws.binaryType = 'arraybuffer';

  let closing = false;

  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('Could not connect to AssemblyAI.'));
  });

  ws.onmessage = (event) => {
    if (typeof event.data !== 'string') return;
    const msg = JSON.parse(event.data);
    if (msg.type === 'Begin') {
      console.info('[Meet Buddy] AssemblyAI session started', msg.configuration ?? msg);
    } else if (msg.type === 'Turn') {
      // A finished sentence arrives twice: first raw, then formatted.
      // We only treat the formatted one as final, so it isn't counted twice.
      handlers.onTurn({
        turnOrder: msg.turn_order,
        text: msg.transcript ?? '',
        final: Boolean(msg.end_of_turn && msg.turn_is_formatted),
      });
    }
  };

  ws.onclose = (event) => {
    if (!closing) {
      handlers.onDrop(event.reason || `connection closed (code ${event.code})`);
    }
  };

  return {
    sendAudio(pcm16) {
      if (ws.readyState === WebSocket.OPEN) ws.send(pcm16);
    },
    close() {
      closing = true;
      return new Promise<void>((resolve) => {
        if (ws.readyState !== WebSocket.OPEN) return resolve();
        ws.send(JSON.stringify({ type: 'Terminate' }));
        // Give AssemblyAI a moment to send the last sentence, then hang up.
        const timer = setTimeout(() => {
          ws.close();
          resolve();
        }, 1500);
        ws.addEventListener('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
  };
}
