"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Channel,
  ChaosFlag,
  ChatMessage,
  Citation,
  PublicSessionState,
  ServerEvent,
  Span,
  StepEvent,
  TurnTrace,
} from "@/lib/types";

export interface UIMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  channel: Channel;
  status: "streaming" | "done" | "interrupted" | "error";
  steps: StepEvent[];
  notices: { level: "info" | "warn" | "error"; message: string }[];
  citations?: Citation[];
  escalation?: { reason: string; ticketId?: string };
  replacedReason?: string;
  turnId?: string;
  mode?: "llm" | "fallback";
}

export interface LiveTrace {
  turnId: string;
  messageId: string;
  model: string;
  mode: "llm" | "fallback";
  channel: Channel;
  spans: Span[];
  final?: TurnTrace;
}

export interface StreamHandlers {
  onToken?: (delta: string) => void;
  onReplace?: (content: string) => void;
  /** Fires once the stream ends for any reason other than an interruption. */
  onDone?: () => void;
}

const STORAGE_KEY = "lumen-support-session-v1";
const uid = () => Math.random().toString(36).slice(2, 10);

async function* readSSE(res: Response): AsyncGenerator<ServerEvent> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const data = block
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (data) yield JSON.parse(data) as ServerEvent;
    }
  }
}

export function useAgentChat() {
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [traces, setTraces] = useState<LiveTrace[]>([]);
  const [session, setSession] = useState<PublicSessionState>({ verified: false });
  const [busy, setBusy] = useState(false);
  const tokenRef = useRef<string | undefined>(undefined);
  const messagesRef = useRef<UIMessage[]>([]);
  const abortRef = useRef<{ ctrl: AbortController; messageId: string } | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Session memory survives reloads and is shared by chat and voice (same message list + token).
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (saved) {
        setMessages(
          (saved.messages as UIMessage[]).map((m) =>
            m.status === "streaming" ? { ...m, status: "interrupted" } : m,
          ),
        );
        setTraces(saved.traces ?? []);
        setSession(saved.session ?? { verified: false });
        tokenRef.current = saved.sessionToken;
      }
    } catch {}
    loaded.current = true;
  }, []);

  useEffect(() => {
    if (!loaded.current || busy) return;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          messages: messages.slice(-60),
          traces: traces.slice(-20),
          session,
          sessionToken: tokenRef.current,
        }),
      );
    } catch {}
  }, [messages, traces, session, busy]);

  const patch = useCallback((id: string, fn: (m: UIMessage) => UIMessage) => {
    setMessages((ms) => ms.map((m) => (m.id === id ? fn(m) : m)));
  }, []);

  const interrupt = useCallback(() => {
    const cur = abortRef.current;
    if (!cur) return false;
    cur.ctrl.abort();
    abortRef.current = null;
    patch(cur.messageId, (m) => (m.status === "streaming" ? { ...m, status: "interrupted" } : m));
    setBusy(false);
    return true;
  }, [patch]);

  /** Marks the last assistant reply as interrupted even if its stream already finished (TTS barge-in). */
  const markInterrupted = useCallback(() => {
    setMessages((ms) => {
      const last = [...ms].reverse().find((m) => m.role === "assistant");
      return last ? ms.map((m) => (m.id === last.id ? { ...m, status: "interrupted" } : m)) : ms;
    });
  }, []);

  const send = useCallback(
    async (text: string, channel: Channel, chaos: ChaosFlag[], handlers: StreamHandlers = {}) => {
      const message = text.trim();
      if (!message) return;
      interrupt();

      const history: ChatMessage[] = messagesRef.current
        .filter((m) => m.status !== "error" && m.content)
        .slice(-12)
        .map((m) => ({
          role: m.role,
          content: m.status === "interrupted" ? `${m.content} [interrupted by customer]` : m.content,
          channel: m.channel,
        }));

      const userMsg: UIMessage = { id: uid(), role: "user", content: message, channel, status: "done", steps: [], notices: [] };
      const botId = uid();
      const botMsg: UIMessage = { id: botId, role: "assistant", content: "", channel, status: "streaming", steps: [], notices: [] };
      setMessages((ms) => [...ms, userMsg, botMsg]);
      setBusy(true);

      const ctrl = new AbortController();
      abortRef.current = { ctrl, messageId: botId };
      let turnId = "";

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message, channel, history, sessionToken: tokenRef.current, chaos }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

        for await (const e of readSSE(res)) {
          switch (e.type) {
            case "meta":
              turnId = e.turnId;
              patch(botId, (m) => ({ ...m, turnId: e.turnId, mode: e.mode }));
              setTraces((ts) => [...ts, { turnId: e.turnId, messageId: botId, model: e.model, mode: e.mode, channel, spans: [] }]);
              break;
            case "step":
              patch(botId, (m) => {
                const i = m.steps.findIndex((s) => s.id === e.step.id);
                const steps = i === -1 ? [...m.steps, e.step] : m.steps.map((s, j) => (j === i ? e.step : s));
                return { ...m, steps };
              });
              break;
            case "token":
              handlers.onToken?.(e.delta);
              patch(botId, (m) => ({ ...m, content: m.content + e.delta }));
              break;
            case "replace":
              handlers.onReplace?.(e.content);
              patch(botId, (m) => ({ ...m, content: e.content, replacedReason: e.reason }));
              break;
            case "citations":
              patch(botId, (m) => ({ ...m, citations: e.citations }));
              break;
            case "escalation":
              patch(botId, (m) => ({ ...m, escalation: { reason: e.reason, ticketId: e.ticketId } }));
              break;
            case "notice":
              if (e.message) patch(botId, (m) => ({ ...m, notices: [...m.notices, { level: e.level, message: e.message }] }));
              break;
            case "span":
              setTraces((ts) => ts.map((t) => (t.turnId === turnId ? { ...t, spans: [...t.spans, e.span] } : t)));
              break;
            case "done":
              tokenRef.current = e.sessionToken;
              setSession(e.session);
              patch(botId, (m) => ({ ...m, content: e.content, status: "done", mode: e.trace.mode }));
              setTraces((ts) => ts.map((t) => (t.turnId === e.trace.turnId ? { ...t, mode: e.trace.mode, model: e.trace.model, final: e.trace } : t)));
              break;
            case "error":
              patch(botId, (m) => ({
                ...m,
                status: "error",
                content: m.content || e.message,
                notices: [...m.notices, { level: "error", message: e.message }],
              }));
              break;
          }
        }
      } catch (err) {
        if (ctrl.signal.aborted) return;
        const msg = "Connection lost before the reply finished. Please try again.";
        patch(botId, (m) => ({
          ...m,
          status: "error",
          content: m.content || msg,
          notices: [...m.notices, { level: "error", message: (err as Error).message }],
        }));
      } finally {
        if (!ctrl.signal.aborted) handlers.onDone?.();
        if (abortRef.current?.ctrl === ctrl) {
          abortRef.current = null;
          setBusy(false);
          patch(botId, (m) => (m.status === "streaming" ? { ...m, status: "done" } : m));
        }
      }
    },
    [interrupt, patch],
  );

  const reset = useCallback(() => {
    interrupt();
    setMessages([]);
    setTraces([]);
    setSession({ verified: false });
    tokenRef.current = undefined;
    localStorage.removeItem(STORAGE_KEY);
  }, [interrupt]);

  return { messages, traces, session, busy, send, interrupt, markInterrupted, reset };
}
