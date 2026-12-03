import type { ServerStatus } from "@/lib/chat/events";

/** Tiny pub/sub so the chat can light up servers in the left rail while it works. */
export interface LinesState {
  statuses: ServerStatus[] | null;
  busy: string | null;
}

let state: LinesState = { statuses: null, busy: null };
const listeners = new Set<(s: LinesState) => void>();

export function publishLines(patch: Partial<LinesState>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener(state));
}

export function subscribeLines(listener: (s: LinesState) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
