import { config } from "../config";
import { runTool, TOOL_LABELS, ToolError, type ToolContext, type ToolName } from "../tools";
import type { Tracer } from "./trace";

export type ToolOutcome =
  | { ok: true; data: unknown }
  | { ok: false; error: string; transient: boolean };

const MAX_ATTEMPTS = 2;

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new ToolError(`${label} timed out after ${ms}ms`, true)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

function summarize(name: string, data: unknown): string | undefined {
  const d = data as Record<string, unknown>;
  switch (name) {
    case "verify_identity":
      return d.verified ? `Verified ${d.name} (${d.customer_id})` : "Verification failed";
    case "get_subscription":
      return `${String(d.tier).toUpperCase()} · ${d.seats} seats · $${d.monthly_fee_usd}/mo`;
    case "get_contract_status":
      return `Contract ${d.status}${d.outstanding_balance_usd ? ` · $${d.outstanding_balance_usd} due` : ""}`;
    case "search_knowledge_base":
      return `${(d.results as unknown[]).length} chunks · top ${d.top_score} · ${d.confidence} confidence`;
    case "execute_action":
      return `${d.status}${d.reference ? ` · ${d.reference}` : ""}`;
    case "escalate_to_human":
      return `Ticket ${d.ticket_id} (${d.priority})`;
  }
}

/** Runs one tool with timeout + a single retry for transient failures, emitting live step updates. */
export async function runToolStep(
  name: string,
  args: unknown,
  ctx: Omit<ToolContext, "attempt">,
  tracer: Tracer,
): Promise<ToolOutcome> {
  const label = TOOL_LABELS[name as ToolName] ?? name;
  const step = tracer.step(name === "search_knowledge_base" ? "retrieval" : "tool", label);

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const data = await tracer.span(
        name === "search_knowledge_base" ? "retrieval" : "tool",
        name,
        args,
        () => withTimeout(runTool(name, args, { ...ctx, attempt }), config.toolTimeoutMs, name),
        () => ({ attempt }),
      );
      step.done(summarize(name, data));
      return { ok: true, data };
    } catch (err) {
      const transient = err instanceof ToolError ? err.transient : true;
      const message = (err as Error).message;
      if (transient && attempt < MAX_ATTEMPTS) {
        step.retry(`${message} — retrying`);
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      step.error(message);
      return { ok: false, error: message, transient };
    }
  }
  return { ok: false, error: "unreachable", transient: false };
}
