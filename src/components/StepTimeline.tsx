"use client";

import { useState } from "react";
import type { StepEvent } from "@/lib/types";

const ICON: Record<StepEvent["kind"], string> = {
  plan: "◇",
  llm: "✦",
  tool: "⚙",
  retrieval: "⌕",
  guardrail: "⛨",
  respond: "↳",
};

function StatusDot({ status }: { status: StepEvent["status"] }) {
  if (status === "running")
    return <span className="inline-block size-3 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />;
  if (status === "retry")
    return <span className="inline-block size-3 animate-pulse rounded-full bg-amber-400" />;
  if (status === "error") return <span className="text-xs text-rose-400">✕</span>;
  if (status === "skipped") return <span className="text-xs text-zinc-500">–</span>;
  return <span className="text-xs text-emerald-400">✓</span>;
}

export function StepTimeline({ steps, live }: { steps: StepEvent[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  if (!steps.length) return null;
  const expanded = live || open;
  const failed = steps.filter((s) => s.status === "error").length;
  const tools = steps.filter((s) => s.kind === "tool" || s.kind === "retrieval").length;

  return (
    <div className="mb-2 rounded-lg border border-zinc-800 bg-zinc-900/60 text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={live}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-zinc-400 hover:text-zinc-200 disabled:cursor-default"
      >
        {live ? (
          <span className="inline-block size-3 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
        ) : (
          <span className="text-zinc-500">{expanded ? "▾" : "▸"}</span>
        )}
        <span>
          {live ? steps.at(-1)?.label + "…" : `${steps.length} steps · ${tools} tool calls`}
          {failed > 0 && <span className="ml-1 text-rose-400">· {failed} failed</span>}
        </span>
      </button>
      {expanded && (
        <ol className="space-y-1 border-t border-zinc-800 px-3 py-2">
          {steps.map((s) => (
            <li key={s.id} className="flex items-start gap-2">
              <span className="mt-0.5 flex w-3 justify-center">
                <StatusDot status={s.status} />
              </span>
              <span className="w-4 text-zinc-500">{ICON[s.kind]}</span>
              <span className="flex-1">
                <span className={s.status === "error" ? "text-rose-300" : "text-zinc-200"}>{s.label}</span>
                {s.detail && <span className="ml-1.5 text-zinc-500">{s.detail}</span>}
              </span>
              {s.durationMs !== undefined && s.status !== "running" && (
                <span className="tabular-nums text-zinc-600">{s.durationMs}ms</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
