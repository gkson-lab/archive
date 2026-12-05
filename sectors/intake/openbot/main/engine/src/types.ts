// Shapes that cross module boundaries. Conversations are kept in the chat-completions shape that every provider but
// Anthropic speaks; models/anthropic.ts converts on the way in and out.

/** A piece of a message: text, or an image as base64. */
export type Part = { type: 'text'; text: string } | { type: 'image'; mime: string; data: string };

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | Part[] | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  /** An assistant turn exactly as its provider wrote it (Claude's content blocks), sent back to that provider only. */
  raw?: unknown;
}

export interface ToolDef {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface Usage {
  input: number;
  output: number;
  /** True when the provider reported nothing and the numbers were estimated from the text. */
  estimated: boolean;
}

/** How hard to think. Off still lets models that always reason (gpt-oss) reason briefly. */
export type Think = 'off' | 'low' | 'medium' | 'high';
export const THINK: readonly Think[] = ['off', 'low', 'medium', 'high'];

export type Perm = 'allow' | 'ask' | 'deny';

/** The text of a message's content, without its images. */
export function textOf(content: ChatMessage['content']): string {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  return content.map((p) => (p.type === 'text' ? p.text : '')).join('\n');
}

/** Something the engine reports while it works: streamed over SSE to the app. */
export interface EngineEvent {
  type: string;
  [key: string]: unknown;
}
export type Emit = (e: EngineEvent) => void;
