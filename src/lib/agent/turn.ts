import type { RetrievalResult } from "../rag/retriever";
import type { Channel, ChaosFlag, ChatMessage, Citation, ServerEvent } from "../types";
import type { SessionState } from "./session";
import { runToolStep, type ToolOutcome } from "./toolRunner";
import type { Tracer } from "./trace";

/** Everything one agent turn needs; shared by the LLM agent and the rule-based fallback. */
export class TurnContext {
  streamed = "";
  /** When true, text is buffered instead of streamed (used when replacing a failed partial answer). */
  silent = false;
  retrievals: { query: string; result: RetrievalResult }[] = [];
  evidence: string[] = [];
  escalation?: { reason: string; ticketId?: string };
  usedAccountTools = false;
  embeddingTokens = 0;

  constructor(
    public message: string,
    public channel: Channel,
    public history: ChatMessage[],
    public session: SessionState,
    public chaos: Set<ChaosFlag>,
    public tracer: Tracer,
    public signal: AbortSignal,
    private emit: (e: ServerEvent) => void,
  ) {}

  emitText(delta: string) {
    if (!delta) return;
    this.streamed += delta;
    if (this.silent) return;
    this.tracer.markFirstToken();
    this.emit({ type: "token", delta });
  }

  /** Streams pre-composed text in small pieces so the fallback feels like the LLM path. */
  async streamText(text: string) {
    const pieces = text.match(/\S+\s*/g) ?? [];
    for (let i = 0; i < pieces.length; i += 3) {
      if (this.signal.aborted) return;
      this.emitText(pieces.slice(i, i + 3).join(""));
      if (!this.silent) await new Promise((r) => setTimeout(r, 18));
    }
  }

  notice(level: "info" | "warn" | "error", message: string) {
    this.emit({ type: "notice", level, message });
  }

  async tool(name: string, args: unknown): Promise<ToolOutcome> {
    if (["get_subscription", "get_contract_status", "execute_action"].includes(name)) {
      this.usedAccountTools = true;
    }
    const outcome = await runToolStep(
      name,
      args,
      {
        session: this.session,
        chaos: this.chaos,
        onRetrieval: (result, query) => {
          this.retrievals.push({ query, result });
          this.embeddingTokens += result.embeddingTokens;
          this.evidence.push(...result.results.map((r) => `[${r.chunk.title} > ${r.chunk.section}] ${r.chunk.body}`));
        },
      },
      this.tracer,
    );
    if (outcome.ok && name !== "search_knowledge_base") {
      this.evidence.push(`[tool ${name}] ${JSON.stringify(outcome.data)}`);
    }
    if (outcome.ok && name === "escalate_to_human") {
      const d = outcome.data as { ticket_id: string; reason: string };
      this.escalation = { reason: d.reason, ticketId: d.ticket_id };
      this.emit({ type: "escalation", reason: d.reason, ticketId: d.ticket_id });
    }
    return outcome;
  }

  async escalate(reason: string, priority: "normal" | "high" | "urgent") {
    if (this.escalation) return this.escalation.ticketId;
    const r = await this.tool("escalate_to_human", { reason, priority });
    if (!r.ok) {
      this.escalation = { reason };
      this.emit({ type: "escalation", reason });
    }
    return this.escalation?.ticketId;
  }

  citations(): Citation[] {
    const seen = new Map<string, Citation>();
    for (const { result } of this.retrievals) {
      for (const r of result.results) {
        const key = `${r.chunk.docId}/${r.chunk.section}`;
        if (!seen.has(key) || seen.get(key)!.score < r.score) {
          seen.set(key, { docId: r.chunk.docId, title: r.chunk.title, section: r.chunk.section, score: r.score });
        }
      }
    }
    const sorted = [...seen.values()].sort((a, b) => b.score - a.score);
    const top = sorted[0]?.score ?? 0;
    return sorted.filter((c) => c.score >= top * 0.85).slice(0, 3);
  }

  bestConfidence() {
    const order = { none: 0, low: 1, high: 2 } as const;
    return this.retrievals.reduce<"none" | "low" | "high" | null>((best, { result }) => {
      if (best === null || order[result.confidence] > order[best]) return result.confidence;
      return best;
    }, null);
  }
}
