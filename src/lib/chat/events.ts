/** Events streamed from /api/chat to the browser. Shared by server and client. */

export interface ServerStatus {
  name: string;
  status: "ready" | "needs_reconnect" | "error";
  tools: number;
  message?: string;
}

/** An Anthropic-format message. The browser stores these and sends them back as history. */
export interface WireMessage {
  role: "user" | "assistant";
  content: string | Array<Record<string, unknown>>;
}

export type ChatEvent =
  | { type: "servers"; servers: ServerStatus[] }
  | { type: "text"; delta: string }
  | { type: "tool_start"; id: string; server: string; tool: string; input: unknown }
  | { type: "tool_end"; id: string; ok: boolean; preview: string; ms: number }
  | { type: "done"; messages: WireMessage[]; stopReason: string | null }
  | { type: "error"; message: string };
