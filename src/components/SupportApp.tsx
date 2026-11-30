"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAgentChat } from "@/hooks/useAgentChat";
import { useVoice } from "@/hooks/useVoice";
import type { Channel, ChaosFlag } from "@/lib/types";
import { MessageBubble } from "./MessageBubble";
import { ObservabilityDrawer } from "./ObservabilityDrawer";
import { Waveform } from "./Waveform";

interface Health {
  llm: { enabled: boolean; model: string };
  vectorStore: string;
  embeddingModel: string;
  chunks: number;
  degraded?: string | null;
}

const SUGGESTIONS = [
  "What's your refund policy for Pro?",
  "I'd like a refund for my last charge",
  "How do I set up SAML SSO with Okta?",
  "Our workspace was down yesterday, can I get a credit?",
  "What's the capital of France?",
];

const DEMO_ACCOUNTS = [
  { id: "C-1001", email: "ava@northwind.io", zip: "94107", note: "Pro · active · charged 6 days ago" },
  { id: "C-1002", email: "marcus@globex.com", zip: "10001", note: "Enterprise · active" },
  { id: "C-1003", email: "priya@initech.dev", zip: "60601", note: "Free" },
  { id: "C-1004", email: "diego@umbrella.co", zip: "73301", note: "Pro · past due" },
  { id: "C-1005", email: "sam@flaky.dev", zip: "02139", note: "Pro · contract API always fails" },
];

const CHAOS: { flag: ChaosFlag; label: string; hint: string }[] = [
  { flag: "rate_limit", label: "LLM rate limit", hint: "First LLM call returns 429, then backoff + retry" },
  { flag: "llm_timeout", label: "LLM timeout", hint: "All LLM calls time out → rule-based fallback" },
  { flag: "tool_failure", label: "Tool failure", hint: "Subscription API fails once → automatic retry" },
];

const STATUS_TEXT = {
  off: "Voice is off",
  listening: "Listening… just start talking",
  thinking: "Thinking… (talk to interrupt)",
  speaking: "Speaking… (talk to interrupt)",
};

export function SupportApp() {
  const chat = useAgentChat();
  const [mode, setMode] = useState<Channel>("chat");
  const [input, setInput] = useState("");
  const [chaos, setChaos] = useState<ChaosFlag[]>([]);
  const [chaosOpen, setChaosOpen] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [focusTurn, setFocusTurn] = useState<string>();
  const [health, setHealth] = useState<Health | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(chat.busy);
  const chaosRef = useRef(chaos);
  useEffect(() => {
    busyRef.current = chat.busy;
    chaosRef.current = chaos;
  }, [chat.busy, chaos]);

  const voiceApiRef = useRef<ReturnType<typeof useVoice> | null>(null);

  const sendMessage = useCallback(
    (text: string, channel: Channel) => {
      const v = voiceApiRef.current;
      const speak = v && v.status !== "off";
      if (v) v.stopSpeaking();
      if (speak) v.setThinking();
      chat.send(
        text,
        channel,
        chaosRef.current,
        speak ? { onToken: v.feed, onReplace: v.replaceSpeech, onDone: () => v.endStream() } : {},
      );
    },
    [chat],
  );

  const voice = useVoice({
    onUtterance: (text) => sendMessage(text, "voice"),
    onBargeIn: () => {
      if (busyRef.current) chat.interrupt();
      else chat.markInterrupted();
    },
  });
  useEffect(() => {
    voiceApiRef.current = voice;
  });

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [chat.messages, voice.interim]);

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!input.trim()) return;
    sendMessage(input, mode === "voice" ? "voice" : "chat");
    setInput("");
  };

  const switchMode = async (m: Channel) => {
    setMode(m);
    if (m === "voice" && voice.status === "off") await voice.start();
    if (m === "chat" && voice.status !== "off") voice.stop();
  };

  const showTrace = (turnId: string) => {
    setFocusTurn(turnId);
    setDrawer(true);
  };

  return (
    <div className="flex h-dvh bg-zinc-950 text-zinc-100">
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <header className="flex flex-wrap items-center gap-3 border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-sky-500 font-bold">L</div>
            <div>
              <h1 className="text-sm font-semibold leading-tight">Lumen Support</h1>
              <p className="text-[11px] text-zinc-500">AI agent · chat + voice</p>
            </div>
          </div>

          <div className="hidden items-center gap-1.5 text-[11px] md:flex">
            {health && (
              <>
                <Pill ok={health.llm.enabled} label={health.llm.enabled ? health.llm.model : "No LLM key · rule-based"} />
                <Pill ok={health.vectorStore === "qdrant"} label={`${health.vectorStore} · ${health.embeddingModel}`} />
              </>
            )}
            {chat.session.verified && (
              <span className="rounded-full border border-emerald-800 bg-emerald-950/50 px-2 py-0.5 text-emerald-300">
                ✓ {chat.session.customerName} · {chat.session.tier?.toUpperCase()}
              </span>
            )}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <div className="flex rounded-lg border border-zinc-800 p-0.5 text-xs">
              {(["chat", "voice"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => switchMode(m)}
                  className={`rounded-md px-3 py-1 capitalize ${mode === m ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-zinc-200"}`}
                >
                  {m === "voice" ? "🎙 Voice" : "💬 Chat"}
                </button>
              ))}
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => setChaosOpen((o) => !o)}
                className={`rounded-lg border px-2.5 py-1 text-xs ${
                  chaos.length ? "border-amber-700 bg-amber-950/50 text-amber-300" : "border-zinc-800 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                ⚡ Chaos{chaos.length ? ` (${chaos.length})` : ""}
              </button>
              {chaosOpen && (
                <div className="absolute right-0 z-20 mt-2 w-72 rounded-xl border border-zinc-800 bg-zinc-900 p-2 shadow-xl">
                  <p className="px-2 pb-1 text-[11px] text-zinc-500">Inject failures to see resilience paths</p>
                  {CHAOS.map((c) => (
                    <label key={c.flag} className="flex cursor-pointer gap-2 rounded-lg px-2 py-1.5 hover:bg-zinc-800">
                      <input
                        type="checkbox"
                        className="mt-0.5 accent-amber-500"
                        checked={chaos.includes(c.flag)}
                        onChange={(e) =>
                          setChaos((cs) => (e.target.checked ? [...cs, c.flag] : cs.filter((x) => x !== c.flag)))
                        }
                      />
                      <span>
                        <span className="block text-xs text-zinc-200">{c.label}</span>
                        <span className="block text-[11px] text-zinc-500">{c.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={chat.reset}
              className="rounded-lg border border-zinc-800 px-2.5 py-1 text-xs text-zinc-400 hover:text-zinc-200"
            >
              New session
            </button>
            <button
              type="button"
              onClick={() => setDrawer((d) => !d)}
              className={`rounded-lg border px-2.5 py-1 text-xs ${
                drawer ? "border-violet-700 bg-violet-950/50 text-violet-200" : "border-zinc-800 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              ◧ Traces
            </button>
          </div>
        </header>

        {/* Messages */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl space-y-5 px-4 py-6">
            {!chat.messages.length && <EmptyState onPick={(s) => sendMessage(s, mode)} />}
            {chat.messages.map((m) => (
              <MessageBubble key={m.id} m={m} onShowTrace={showTrace} />
            ))}
            {voice.interim && (
              <div className="flex justify-end">
                <div className="max-w-[80%] rounded-2xl rounded-br-sm border border-dashed border-sky-700 px-4 py-2.5 text-sm italic text-sky-200/80">
                  🎙 {voice.interim}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Composer / voice dock */}
        <div className="border-t border-zinc-800 bg-zinc-950/80 px-4 py-3">
          <div className="mx-auto max-w-3xl">
            {mode === "voice" && (
              <div className="mb-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-3">
                <Waveform analyserRef={voice.analyserRef} status={voice.status} />
                <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                  <span
                    className={
                      voice.status === "listening"
                        ? "text-emerald-400"
                        : voice.status === "speaking"
                          ? "text-violet-300"
                          : voice.status === "thinking"
                            ? "text-amber-300"
                            : "text-zinc-500"
                    }
                  >
                    {voice.error ?? (voice.supported ? STATUS_TEXT[voice.status] : "Voice needs Chrome, Edge or Safari")}
                  </span>
                  <div className="flex gap-2">
                    {(voice.status === "speaking" || chat.busy) && (
                      <button
                        type="button"
                        onClick={() => {
                          voice.stopSpeaking();
                          if (chat.busy) chat.interrupt();
                          else chat.markInterrupted();
                        }}
                        className="rounded-lg border border-zinc-700 px-2.5 py-1 text-zinc-300 hover:bg-zinc-800"
                      >
                        ✋ Interrupt
                      </button>
                    )}
                    {voice.status === "off" ? (
                      <button type="button" onClick={voice.start} className="rounded-lg bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-500">
                        Start talking
                      </button>
                    ) : (
                      <button type="button" onClick={voice.stop} className="rounded-lg bg-rose-600/90 px-3 py-1 font-medium text-white hover:bg-rose-500">
                        End voice
                      </button>
                    )}
                  </div>
                </div>
                <p className="mt-1.5 text-[11px] text-zinc-600">Tip: use headphones for the cleanest barge-in. Chat history and verification carry over between modes.</p>
              </div>
            )}
            <form onSubmit={submit} className="flex items-end gap-2">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    submit();
                  }
                }}
                rows={1}
                placeholder={mode === "voice" ? "Or type while in voice mode…" : "Ask about billing, refunds, plans, SSO…"}
                className="max-h-40 min-h-[44px] flex-1 resize-none rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
              />
              {chat.busy ? (
                <button
                  type="button"
                  onClick={() => {
                    chat.interrupt();
                    voice.stopSpeaking();
                  }}
                  className="h-11 rounded-xl border border-zinc-700 px-4 text-sm text-zinc-300 hover:bg-zinc-800"
                >
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim()}
                  className="h-11 rounded-xl bg-sky-600 px-4 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-40"
                >
                  Send
                </button>
              )}
            </form>
          </div>
        </div>
      </div>

      <ObservabilityDrawer open={drawer} onClose={() => setDrawer(false)} traces={chat.traces} focusTurnId={focusTurn} />
    </div>
  );
}

function Pill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`rounded-full border px-2 py-0.5 ${ok ? "border-zinc-700 text-zinc-300" : "border-amber-800 text-amber-300"}`}>
      <span className={`mr-1 inline-block size-1.5 rounded-full align-middle ${ok ? "bg-emerald-400" : "bg-amber-400"}`} />
      {label}
    </span>
  );
}

function EmptyState({ onPick }: { onPick: (s: string) => void }) {
  return (
    <div className="space-y-6 py-6">
      <div className="text-center">
        <h2 className="text-xl font-semibold">How can we help today?</h2>
        <p className="mt-1 text-sm text-zinc-500">
          Grounded in Lumen&apos;s support policies. Account actions need identity verification (email or ID + billing ZIP).
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => onPick(s)}
            className="rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-600"
          >
            {s}
          </button>
        ))}
      </div>
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
        <p className="mb-2 text-xs font-medium text-zinc-400">Demo accounts (mock CRM)</p>
        <table className="w-full text-left text-xs">
          <tbody>
            {DEMO_ACCOUNTS.map((a) => (
              <tr key={a.id} className="border-t border-zinc-800/70">
                <td className="py-1.5 font-mono text-zinc-300">{a.id}</td>
                <td className="font-mono text-zinc-400">{a.email}</td>
                <td className="font-mono text-zinc-400">{a.zip}</td>
                <td className="text-zinc-500">{a.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
