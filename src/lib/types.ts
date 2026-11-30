// Shared between the API route and the browser. Keep this file free of server-only imports.

export type Channel = "chat" | "voice";
export type Tier = "free" | "pro" | "enterprise";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  channel?: Channel;
}

export type ChaosFlag = "llm_timeout" | "rate_limit" | "tool_failure";

export interface ChatRequestBody {
  message: string;
  channel: Channel;
  history: ChatMessage[];
  sessionToken?: string;
  chaos?: ChaosFlag[];
}

export type StepStatus = "running" | "done" | "error" | "retry" | "skipped";
export type StepKind = "plan" | "tool" | "retrieval" | "guardrail" | "llm" | "respond";

export interface StepEvent {
  id: string;
  label: string;
  kind: StepKind;
  status: StepStatus;
  detail?: string;
  durationMs?: number;
}

export type SpanKind = "llm" | "tool" | "retrieval" | "embedding" | "guardrail";

export interface Span {
  id: string;
  kind: SpanKind;
  name: string;
  startMs: number;
  durationMs: number;
  status: "ok" | "error";
  model?: string;
  input?: unknown;
  output?: unknown;
  error?: string;
  promptTokens?: number;
  completionTokens?: number;
  costUsd?: number;
  attempt?: number;
}

export interface Citation {
  docId: string;
  title: string;
  section: string;
  score: number;
}

export interface TurnTrace {
  turnId: string;
  mode: "llm" | "fallback";
  model: string;
  channel: Channel;
  startedAt: number;
  totalMs: number;
  ttftMs?: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  spans: Span[];
  retrieval?: { topScore: number; confidence: Confidence; threshold: number };
  guardrails: { name: string; passed: boolean; detail: string }[];
  escalated: boolean;
}

export type Confidence = "high" | "low" | "none";

export interface PublicSessionState {
  customerName?: string;
  customerId?: string;
  tier?: Tier;
  verified: boolean;
}

export type ServerEvent =
  | { type: "meta"; turnId: string; mode: "llm" | "fallback"; model: string }
  | { type: "step"; step: StepEvent }
  | { type: "token"; delta: string }
  | { type: "replace"; content: string; reason: string }
  | { type: "citations"; citations: Citation[] }
  | { type: "escalation"; reason: string; ticketId?: string }
  | { type: "notice"; level: "info" | "warn" | "error"; message: string }
  | { type: "span"; span: Span }
  | {
      type: "done";
      content: string;
      sessionToken: string;
      session: PublicSessionState;
      trace: TurnTrace;
    }
  | { type: "error"; message: string };
