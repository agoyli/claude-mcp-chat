"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ChatEvent, WireMessage } from "@/lib/chat/events";
import { publishLines } from "./lines-store";

type Item =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | {
      kind: "tool";
      id: string;
      server: string;
      tool: string;
      input: unknown;
      state: "running" | "ok" | "error";
      preview?: string;
      ms?: number;
    }
  | { kind: "error"; text: string };

function pretty(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? "";
  } catch {
    return String(value);
  }
}

export function Chat({ firstName, connected }: { firstName: string; connected: string[] }) {
  const [items, setItems] = useState<Item[]>([]);
  const [draft, setDraft] = useState("");
  const [working, setWorking] = useState(false);
  const history = useRef<WireMessage[]>([]);
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [items]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [draft]);

  const handle = useCallback((event: ChatEvent) => {
    switch (event.type) {
      case "servers":
        publishLines({ statuses: event.servers });
        break;
      case "text":
        setItems((prev) => {
          const last = prev.at(-1);
          if (last?.kind === "assistant") {
            return [...prev.slice(0, -1), { kind: "assistant", text: last.text + event.delta }];
          }
          return [...prev, { kind: "assistant", text: event.delta }];
        });
        break;
      case "tool_start":
        publishLines({ busy: event.server });
        setItems((prev) => [
          ...prev,
          { kind: "tool", id: event.id, server: event.server, tool: event.tool, input: event.input, state: "running" },
        ]);
        break;
      case "tool_end":
        publishLines({ busy: null });
        setItems((prev) =>
          prev.map((item) =>
            item.kind === "tool" && item.id === event.id
              ? { ...item, state: event.ok ? "ok" : "error", preview: event.preview, ms: event.ms }
              : item,
          ),
        );
        break;
      case "done":
        history.current.push(...event.messages);
        break;
      case "error":
        throw new Error(event.message);
    }
  }, []);

  async function send() {
    const text = draft.trim();
    if (!text || working) return;
    setDraft("");
    setWorking(true);
    setItems((prev) => [...prev, { kind: "user", text }]);
    history.current.push({ role: "user", content: text });
    const sentAt = history.current.length;
    const controller = new AbortController();
    abort.current = controller;
    let finished = false;

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history.current }),
        signal: controller.signal,
      });
      if (response.status === 401) {
        window.location.href = "/login";
        return;
      }
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || "The request could not be sent. Try again.");
      }

      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let cut: number;
        while ((cut = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          if (!frame.startsWith("data: ")) continue;
          const event = JSON.parse(frame.slice(6)) as ChatEvent;
          if (event.type === "done") finished = true;
          handle(event);
        }
      }
      if (!finished) throw new Error("The connection dropped before the reply finished. Send your message again.");
    } catch (error) {
      // The turn did not complete, so it is not part of the conversation Claude sees next time.
      history.current.length = sentAt - 1;
      const stopped = controller.signal.aborted;
      setItems((prev) => [
        ...prev.map((item) => (item.kind === "tool" && item.state === "running" ? { ...item, state: "error" as const } : item)),
        {
          kind: "error",
          text: stopped
            ? "Stopped. Claude will not remember this turn. Anything a tool already did still happened."
            : error instanceof Error
              ? error.message
              : "Something went wrong.",
        },
      ]);
      if (!stopped) setDraft(text);
    } finally {
      publishLines({ busy: null });
      setWorking(false);
      abort.current = null;
      box.current?.focus();
    }
  }

  function reset() {
    abort.current?.abort();
    history.current = [];
    setItems([]);
    setDraft("");
  }

  return (
    <div className="chat">
      <div className="transcript">
        <div className="transcript-inner">
          {items.length === 0 ? (
            <div className="welcome">
              <h1>{firstName ? `What do you need, ${firstName}?` : "What do you need?"}</h1>
              {connected.length > 0 ? (
                <p>
                  Claude can look things up and take actions in {connected.join(", ")} using your own access. Every
                  tool call is recorded in Activity.
                </p>
              ) : (
                <>
                  <p>
                    You can chat with Claude right away. To let it work in your apps, connect them first. Each app
                    asks you to approve access once.
                  </p>
                  <Link className="btn primary" href="/connections">
                    Connect a server
                  </Link>
                </>
              )}
            </div>
          ) : null}

          {items.map((item, index) => {
            if (item.kind === "user") {
              return (
                <div key={index} className="turn-user">
                  {item.text}
                </div>
              );
            }
            if (item.kind === "assistant") {
              return (
                <div key={index} className="turn-assistant">
                  <Markdown
                    remarkPlugins={[remarkGfm]}
                    components={{
                      a: ({ children, href }) => (
                        <a href={href} target="_blank" rel="noopener noreferrer">
                          {children}
                        </a>
                      ),
                    }}
                  >
                    {item.text}
                  </Markdown>
                </div>
              );
            }
            if (item.kind === "tool") {
              return (
                <details key={index} className={`call ${item.state}`}>
                  <summary>
                    <span className={`jack ${item.state === "running" ? "busy" : item.state === "ok" ? "live" : "fault"}`} aria-hidden="true" />
                    <span className="tool">{item.tool}</span>
                    <span className="on">
                      on {item.server}
                      {item.state === "running" ? ", running" : item.state === "error" ? ", failed" : ""}
                    </span>
                    {item.ms !== undefined ? <span className="ms">{item.ms} ms</span> : null}
                  </summary>
                  <div className="payload">
                    <div>
                      <h3>Sent</h3>
                      <pre>{pretty(item.input)}</pre>
                    </div>
                    {item.preview !== undefined ? (
                      <div>
                        <h3>Returned</h3>
                        <pre>{item.preview}</pre>
                      </div>
                    ) : null}
                  </div>
                </details>
              );
            }
            return (
              <div key={index} className="notice bad" role="alert">
                {item.text}
              </div>
            );
          })}
          <div ref={bottom} />
        </div>
      </div>

      <div className="composer">
        <form
          className="composer-inner"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            ref={box}
            rows={1}
            value={draft}
            placeholder="Message Claude"
            aria-label="Message"
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          {working ? (
            <button type="button" className="btn" onClick={() => abort.current?.abort()}>
              Stop
            </button>
          ) : (
            <button type="submit" className="btn primary" disabled={!draft.trim()}>
              Send
            </button>
          )}
        </form>
        <div className="composer-foot">
          <span>Enter to send, Shift+Enter for a new line</span>
          {items.length > 0 ? (
            <button type="button" className="btn quiet" onClick={reset}>
              New chat
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
