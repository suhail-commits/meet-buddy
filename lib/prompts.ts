// The instructions we give Claude. Kept in one place so they're easy to tune.
import type { TranscriptLine } from './messages';

export const ASK_SYSTEM = `You are Meet Buddy, a private assistant helping a startup founder during a live meeting.
Only the founder can see your answers. They are in the middle of a conversation, so:
- Answer in plain, simple English, in 1-4 short sentences or bullet points.
- If they ask what a term means, explain it in one line, then say why it matters here.
- If it helps, suggest one thing they could say or ask next, starting with "You could say:".
- Use the meeting transcript for context. "You" is the founder, "Them" is everyone else.
- If you don't know something specific about their company, say so instead of guessing.`;

/** Turns the transcript into plain text for Claude. */
export function formatTranscript(lines: TranscriptLine[], maxLines = 60): string {
  const recent = lines.filter((l) => l.text.trim()).slice(-maxLines);
  if (recent.length === 0) return '(nothing said yet)';
  return recent.map((l) => `${l.speaker}: ${l.text}`).join('\n');
}

export function askMessage(question: string, lines: TranscriptLine[]): string {
  return `Recent meeting transcript:\n${formatTranscript(lines)}\n\nMy question: ${question}`;
}
