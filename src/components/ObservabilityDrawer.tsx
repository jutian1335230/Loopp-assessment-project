"use client";

import { useEffect, useState } from "react";
import type { LiveTrace } from "@/hooks/useAgentChat";
import type { Span } from "@/lib/types";

const KIND_COLOR: Record<Span["kind"], string> = {
  llm: "bg-violet-500",
  tool: "bg-sky-500",
  retrieval: "bg-emerald-500",
  embedding: "bg-teal-500",
  guardrail: "bg-amber-500",
};

const fmtCost = (c: number) => (c === 0 ? "$0" : c < 0.0001 ? `$${c.toExponential(1)}` : `$${c.toFixed(4)}`);
const fmtMs = (ms?: number) => (ms === undefined ? "–" : ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`);

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="font-mono text-sm text-zinc-100">{value}</div>
    </div>
  );
}

function SpanRow({ span, total }: { span: Span; total: number }) {
  const [open, setOpen] = useState(false);
  const left = (span.startMs / total) * 100;
  const width = Math.max(1.5, (span.durationMs / total) * 100);
  return (
    <li className="text-xs">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full text-left hover:bg-zinc-800/50">
        <div className="flex items-center gap-2 py-1">
          <span className={`size-2 shrink-0 rounded-full ${KIND_COLOR[span.kind]}`} />
          <span className={`w-40 truncate font-mono ${span.status === "error" ? "text-rose-300" : "text-zinc-300"}`}>
            {span.name}
            {span.attempt && span.attempt > 1 ? ` #${span.attempt}` : ""}
          </span>
          <div className="relative h-2 flex-1 rounded bg-zinc-800">
            <div
              className={`absolute h-2 rounded ${span.status === "error" ? "bg-rose-500" : KIND_COLOR[span.kind]}`}
              style={{ left: `${Math.min(left, 98)}%`, width: `${Math.min(width, 100 - Math.min(left, 98))}%` }}
            />
          </div>
          <span className="w-14 text-right font-mono tabular-nums text-zinc-500">{fmtMs(span.durationMs)}</span>
        </div>
      </button>
      {open && (
        <div className="mb-2 ml-4 space-y-1.5 rounded-md border border-zinc-800 bg-zinc-950 p-2">
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-zinc-500">
            <span>kind: {span.kind}</span>
            {span.model && <span>model: {span.model}</span>}
            {span.promptTokens !== undefined && (
              <span>
                tokens: {span.promptTokens} in / {span.completionTokens} out
              </span>
            )}
            {span.costUsd !== undefined && <span>cost: {fmtCost(span.costUsd)}</span>}
            <span>start: +{span.startMs}ms</span>
          </div>
          {span.error && <div className="text-rose-300">error: {span.error}</div>}
          <Detail label={span.kind === "llm" ? "Prompt" : "Input"} value={span.input} />
          {span.output !== undefined && <Detail label="Output" value={span.output} />}
        </div>
      )}
    </li>
  );
}

function Detail({ label, value }: { label: string; value: unknown }) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return (
    <details className="group">
      <summary className="cursor-pointer text-[11px] text-zinc-400 hover:text-zinc-200">{label}</summary>
      <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-zinc-900 p-2 font-mono text-[10.5px] leading-snug text-zinc-300">
        {text}
      </pre>
    </details>
  );
}

function TraceCard({ t, defaultOpen }: { t: LiveTrace; defaultOpen: boolean }) {
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? defaultOpen;
  const setOpen = (fn: (o: boolean) => boolean) => setToggled(fn(open));
  const f = t.final;
  const total = f?.totalMs ?? Math.max(1, ...t.spans.map((s) => s.startMs + s.durationMs));
  const conf = f?.retrieval;

  return (
    <div id={`trace-${t.turnId}`} className="rounded-xl border border-zinc-800 bg-zinc-900/50">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-2 text-left">
        <span className="text-zinc-500">{open ? "▾" : "▸"}</span>
        <span className="font-mono text-xs text-zinc-300">#{t.turnId}</span>
        <span
          className={`rounded px-1.5 py-0.5 text-[10px] ${
            t.mode === "llm" ? "bg-violet-950 text-violet-300" : "bg-zinc-800 text-zinc-300"
          }`}
        >
          {t.mode === "llm" ? t.model : "rule-based"}
        </span>
        <span className="text-[10px] text-zinc-500">{t.channel}</span>
        {f?.escalated && <span className="text-[10px] text-amber-400">escalated</span>}
        <span className="ml-auto font-mono text-[11px] text-zinc-400">
          {f ? `${fmtMs(f.totalMs)} · ${fmtCost(f.costUsd)}` : "live…"}
        </span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-zinc-800 px-3 py-3">
          {f && (
            <div className="grid grid-cols-4 gap-2">
              <Stat label="Total" value={fmtMs(f.totalMs)} />
              <Stat label="TTFT" value={fmtMs(f.ttftMs)} />
              <Stat label="Tokens" value={`${f.promptTokens}/${f.completionTokens}`} />
              <Stat label="Cost" value={fmtCost(f.costUsd)} />
            </div>
          )}
          {conf && (
            <div className="text-xs text-zinc-400">
              Retrieval: top score <span className="font-mono text-zinc-200">{conf.topScore.toFixed(3)}</span> vs threshold{" "}
              <span className="font-mono text-zinc-200">{conf.threshold}</span> →{" "}
              <span
                className={
                  conf.confidence === "high" ? "text-emerald-400" : conf.confidence === "low" ? "text-amber-400" : "text-rose-400"
                }
              >
                {conf.confidence} confidence
              </span>
            </div>
          )}
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wide text-zinc-500">Spans (click for prompt / payload)</div>
            <ul>
              {t.spans.map((s) => (
                <SpanRow key={s.id} span={s} total={total} />
              ))}
              {!t.spans.length && <li className="text-xs text-zinc-600">No spans yet</li>}
            </ul>
          </div>
          {f && f.guardrails.length > 0 && (
            <div>
              <div className="mb-1 text-[10px] uppercase tracking-wide text-zinc-500">Guardrails</div>
              <ul className="space-y-0.5 text-xs">
                {f.guardrails.map((g, i) => (
                  <li key={i} className="flex gap-2">
                    <span className={g.passed ? "text-emerald-400" : "text-rose-400"}>{g.passed ? "✓" : "✕"}</span>
                    <span className="font-mono text-zinc-300">{g.name}</span>
                    <span className="truncate text-zinc-500" title={g.detail}>
                      {g.detail}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ObservabilityDrawer({
  open,
  onClose,
  traces,
  focusTurnId,
}: {
  open: boolean;
  onClose: () => void;
  traces: LiveTrace[];
  focusTurnId?: string;
}) {
  const finals = traces.map((t) => t.final).filter((f) => !!f);
  const totalCost = finals.reduce((a, f) => a + f.costUsd, 0);
  const totalTokens = finals.reduce((a, f) => a + f.promptTokens + f.completionTokens, 0);
  const avgMs = finals.length ? Math.round(finals.reduce((a, f) => a + f.totalMs, 0) / finals.length) : undefined;
  const ttfts = finals.map((f) => f.ttftMs).filter((x): x is number => x !== undefined);
  const avgTtft = ttfts.length ? Math.round(ttfts.reduce((a, b) => a + b, 0) / ttfts.length) : undefined;
  const escalations = finals.filter((f) => f.escalated).length;

  useEffect(() => {
    if (open && focusTurnId) document.getElementById(`trace-${focusTurnId}`)?.scrollIntoView({ block: "start" });
  }, [open, focusTurnId]);

  return (
    <aside
      className={`flex h-full shrink-0 flex-col border-l border-zinc-800 bg-zinc-950 transition-[width] duration-300 ${
        open ? "w-full sm:w-[440px]" : "w-0 overflow-hidden border-l-0"
      }`}
    >
      <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Observability</h2>
          <p className="text-[11px] text-zinc-500">Prompt traces, latency, tokens and cost per turn</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-md px-2 py-1 text-zinc-400 hover:bg-zinc-800" aria-label="Close drawer">
          ✕
        </button>
      </div>
      <div className="grid grid-cols-3 gap-2 border-b border-zinc-800 p-3">
        <Stat label="Turns" value={String(finals.length)} />
        <Stat label="Avg latency" value={fmtMs(avgMs)} />
        <Stat label="Avg TTFT" value={fmtMs(avgTtft)} />
        <Stat label="Tokens" value={totalTokens.toLocaleString()} />
        <Stat label="Est. cost" value={fmtCost(totalCost)} />
        <Stat label="Escalations" value={String(escalations)} />
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {[...traces].reverse().map((t, i) => (
          <TraceCard key={t.turnId} t={t} defaultOpen={t.turnId === focusTurnId || (i === 0 && !focusTurnId)} />
        ))}
        {!traces.length && <p className="p-4 text-center text-xs text-zinc-600">Send a message to see traces.</p>}
      </div>
    </aside>
  );
}
