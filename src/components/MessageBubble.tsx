"use client";

import type { UIMessage } from "@/hooks/useAgentChat";
import { Markdown } from "./Markdown";
import { StepTimeline } from "./StepTimeline";

const REPLACE_LABEL: Record<string, string> = {
  failed_grounding: "Draft failed grounding check, replaced",
  out_of_scope: "Out of scope",
  llm_fallback: "Regenerated in fallback mode",
};

export function MessageBubble({ m, onShowTrace }: { m: UIMessage; onShowTrace?: (turnId: string) => void }) {
  if (m.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-2xl rounded-br-sm bg-sky-600/90 px-4 py-2.5 text-sm text-white shadow">
          {m.channel === "voice" && <span className="mr-1.5 opacity-70">🎙</span>}
          {m.content}
        </div>
      </div>
    );
  }

  const live = m.status === "streaming";
  return (
    <div className="flex gap-3">
      <div className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-sky-500 text-xs font-bold text-white">
        L
      </div>
      <div className="min-w-0 max-w-[85%] flex-1">
        <StepTimeline steps={m.steps} live={live} />

        {m.notices.map((n, i) => (
          <div
            key={i}
            className={`mb-2 rounded-md border px-3 py-1.5 text-xs ${
              n.level === "error"
                ? "border-rose-900 bg-rose-950/50 text-rose-300"
                : n.level === "warn"
                  ? "border-amber-900 bg-amber-950/40 text-amber-300"
                  : "border-zinc-800 bg-zinc-900 text-zinc-400"
            }`}
          >
            {n.level === "warn" ? "⚠ " : n.level === "error" ? "✕ " : "ℹ "}
            {n.message}
          </div>
        ))}

        {(m.content || live) && (
          <div className="rounded-2xl rounded-tl-sm border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm text-zinc-200 shadow-sm">
            {m.content ? <Markdown text={m.content} /> : <span className="text-zinc-500">…</span>}
            {live && m.content && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-zinc-400 align-middle" />}
          </div>
        )}

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
          {m.escalation && (
            <span className="rounded-full border border-amber-800 bg-amber-950/50 px-2 py-0.5 text-amber-300">
              ⇪ Escalated{m.escalation.ticketId ? ` · ${m.escalation.ticketId}` : ""}
            </span>
          )}
          {m.replacedReason && (
            <span className="rounded-full border border-rose-900 bg-rose-950/40 px-2 py-0.5 text-rose-300">
              ⛨ {REPLACE_LABEL[m.replacedReason] ?? m.replacedReason}
            </span>
          )}
          {m.status === "interrupted" && (
            <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-zinc-400">✋ Interrupted</span>
          )}
          {m.mode === "fallback" && (
            <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-zinc-400">Rule-based mode</span>
          )}
          {m.citations?.map((c) => (
            <span
              key={c.docId + c.section}
              title={`similarity ${c.score.toFixed(3)}`}
              className="rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-400"
            >
              📄 {c.title} › {c.section}
            </span>
          ))}
          {m.turnId && !live && onShowTrace && (
            <button
              type="button"
              onClick={() => onShowTrace(m.turnId!)}
              className="rounded-full px-2 py-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300"
            >
              Trace ↗
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
