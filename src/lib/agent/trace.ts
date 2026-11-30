import { randomUUID } from "node:crypto";
import type { ServerEvent, Span, SpanKind, StepEvent, StepKind, TurnTrace } from "../types";

const truncate = (v: unknown, max = 4000): unknown => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  if (s === undefined) return v;
  return s.length > max ? `${s.slice(0, max)}… [${s.length - max} chars truncated]` : v;
};

/** Collects spans + steps for one turn and forwards them to the SSE stream as they happen. */
export class Tracer {
  readonly turnId = randomUUID().slice(0, 8);
  readonly startedAt = Date.now();
  spans: Span[] = [];
  guardrails: TurnTrace["guardrails"] = [];
  ttftMs?: number;
  private stepSeq = 0;

  constructor(private emit: (e: ServerEvent) => void) {}

  elapsed() {
    return Date.now() - this.startedAt;
  }

  markFirstToken() {
    this.ttftMs ??= this.elapsed();
  }

  step(kind: StepKind, label: string, detail?: string) {
    const step: StepEvent = { id: `s${++this.stepSeq}`, kind, label, status: "running", detail };
    const started = Date.now();
    this.emit({ type: "step", step });
    const update = (status: StepEvent["status"], d?: string) =>
      this.emit({
        type: "step",
        step: { ...step, status, detail: d ?? step.detail, durationMs: Date.now() - started },
      });
    return {
      done: (d?: string) => update("done", d),
      error: (d?: string) => update("error", d),
      retry: (d?: string) => update("retry", d),
      skip: (d?: string) => update("skipped", d),
    };
  }

  async span<T>(
    kind: SpanKind,
    name: string,
    input: unknown,
    fn: () => Promise<T>,
    annotate?: (result: T) => Partial<Span>,
  ): Promise<T> {
    const startMs = this.elapsed();
    const t0 = Date.now();
    try {
      const result = await fn();
      this.record({
        id: randomUUID().slice(0, 8),
        kind,
        name,
        startMs,
        durationMs: Date.now() - t0,
        status: "ok",
        input: truncate(input),
        output: truncate(result),
        ...annotate?.(result),
      });
      return result;
    } catch (err) {
      this.record({
        id: randomUUID().slice(0, 8),
        kind,
        name,
        startMs,
        durationMs: Date.now() - t0,
        status: "error",
        input: truncate(input),
        error: (err as Error).message,
      });
      throw err;
    }
  }

  record(span: Span) {
    this.spans.push(span);
    this.emit({ type: "span", span });
  }

  guardrail(name: string, passed: boolean, detail: string) {
    this.guardrails.push({ name, passed, detail });
  }
}
