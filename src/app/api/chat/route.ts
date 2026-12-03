import { randomUUID } from "node:crypto";
import { z } from "zod";
import { runChat } from "@/lib/chat/agent";
import type { ChatEvent } from "@/lib/chat/events";
import { getAuth, isSameOrigin, jsonError } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_BODY_BYTES = 8 * 1024 * 1024;

const bodySchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.union([z.string().min(1), z.array(z.record(z.string(), z.unknown())).min(1)]),
      }),
    )
    .min(1)
    .max(400),
});

export async function POST(request: Request) {
  const auth = await getAuth();
  if (!auth) return jsonError(401, "Your session has ended. Sign in again.");
  if (!isSameOrigin(request)) return jsonError(403, "Cross-site request refused.");

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return jsonError(413, "This conversation is too long. Start a new chat.");
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return jsonError(400, "Malformed request.");
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success || parsed.data.messages.at(-1)?.role !== "user") {
    return jsonError(400, "Malformed request.");
  }

  const requestId = randomUUID();
  const encoder = new TextEncoder();
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit = (event: ChatEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          open = false;
        }
      };
      await runChat({ auth, history: parsed.data.messages, requestId, signal: abort.signal, emit });
      open = false;
      try {
        controller.close();
      } catch {
        // client already went away
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      "X-Request-Id": requestId,
    },
  });
}
