// The extension's pieces can't share variables, so they send each other messages.
// This file lists every message, so all pieces agree on the shape.

export type Speaker = 'You' | 'Them';

export interface TranscriptLine {
  /** e.g. "Them-3": speaker plus AssemblyAI's turn number */
  id: string;
  speaker: Speaker;
  text: string;
  /** false while the person is still talking (text may still change) */
  final: boolean;
  /** when this line first appeared (ms since 1970) */
  at: number;
}

export type CaptureStatus = 'idle' | 'starting' | 'live' | 'stopping' | 'error';

export interface CaptureState {
  status: CaptureStatus;
  error?: string;
  warning?: string;
  lines: TranscriptLine[];
}

export interface Reply {
  ok: boolean;
  error?: string;
}

/** Messages for the background worker (sent by the side panel). */
export type BackgroundMsg =
  | { target: 'background'; type: 'start'; tabId: number }
  | { target: 'background'; type: 'stop' }
  | { target: 'background'; type: 'get-state' };

/** Messages for the hidden offscreen page (sent by the background worker). */
export type OffscreenMsg =
  | { target: 'offscreen'; type: 'start'; streamId: string; assemblyAiKey: string }
  | { target: 'offscreen'; type: 'stop' }
  | { target: 'offscreen'; type: 'get-state' };

/** Messages for the side panel (sent by the offscreen page). */
export type PanelMsg =
  | { target: 'panel'; type: 'state'; state: CaptureState }
  | { target: 'panel'; type: 'line'; line: TranscriptLine };

export type Msg = BackgroundMsg | OffscreenMsg | PanelMsg;
