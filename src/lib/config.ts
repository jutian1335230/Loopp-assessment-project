const num = (v: string | undefined, d: number) => {
  const n = v === undefined || v === "" ? NaN : Number(v);
  return Number.isFinite(n) ? n : d;
};

export const config = {
  openaiKey: process.env.OPENAI_API_KEY || "",
  openaiBaseUrl: process.env.OPENAI_BASE_URL || undefined,
  model: process.env.OPENAI_MODEL || "gpt-6-luna",
  verifierModel: process.env.OPENAI_VERIFIER_MODEL || process.env.OPENAI_MODEL || "gpt-6-luna",
  // Reasoning models (gpt-5+, gpt-6, o-series) only support function calling on
  // Chat Completions with reasoning_effort "none".
  reasoningEffort: (process.env.OPENAI_REASONING_EFFORT || "none") as
    | "none"
    | "minimal"
    | "low"
    | "medium"
    | "high",
  embeddingModel: process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small",
  embeddingProvider: (process.env.EMBEDDING_PROVIDER ||
    (process.env.OPENAI_API_KEY ? "openai" : "local")) as "openai" | "local",

  qdrantUrl: process.env.QDRANT_URL || "",
  qdrantApiKey: process.env.QDRANT_API_KEY || undefined,
  qdrantCollection: process.env.QDRANT_COLLECTION || "support_policies",

  llmTimeoutMs: num(process.env.LLM_TIMEOUT_MS, 20_000),
  llmMaxRetries: num(process.env.LLM_MAX_RETRIES, 2),
  toolTimeoutMs: num(process.env.TOOL_TIMEOUT_MS, 4_000),
  maxAgentIterations: num(process.env.MAX_AGENT_ITERATIONS, 8),
  toolFailureRate: num(process.env.TOOL_FAILURE_RATE, 0),

  sessionSecret: process.env.SESSION_SECRET || "dev-only-insecure-secret-change-me",

  // USD per 1M tokens. Override for models not in the table.
  priceInputPerM: process.env.LLM_PRICE_INPUT_PER_M,
  priceOutputPerM: process.env.LLM_PRICE_OUTPUT_PER_M,
};

export const llmEnabled = () => config.openaiKey.length > 0;

// Cosine-similarity thresholds differ a lot between a dense model and the local
// hashed bag-of-words fallback, so each provider gets its own calibration.
export const retrievalThresholds = {
  openai: {
    answer: num(process.env.RAG_THRESHOLD_OPENAI, 0.4),
    floor: 0.25,
  },
  local: {
    answer: num(process.env.RAG_THRESHOLD_LOCAL, 0.2),
    floor: 0.1,
  },
};

export const isReasoningModel = (model: string) => /^(gpt-5|gpt-6|o\d)/.test(model);

const PRICES: Record<string, [number, number]> = {
  "gpt-6-luna": [0.1, 0.5],
  "gpt-6.1-terra": [1, 5],
  "gpt-6-sol": [2, 10],
  "gpt-6.1-sol": [2, 10],
  "gpt-6.2-sol": [2, 10],
  "gpt-4o-mini": [0.15, 0.6],
  "gpt-4o": [2.5, 10],
  "gpt-4.1": [2, 8],
  "gpt-4.1-mini": [0.4, 1.6],
  "gpt-4.1-nano": [0.1, 0.4],
  "gpt-5": [1.25, 10],
  "gpt-5-mini": [0.25, 2],
  "gpt-5-nano": [0.05, 0.4],
  "text-embedding-3-small": [0.02, 0],
  "text-embedding-3-large": [0.13, 0],
};

export function estimateCost(model: string, promptTokens: number, completionTokens: number) {
  let [inP, outP] = PRICES[model] ?? PRICES[model.replace(/-\d{4}-\d{2}-\d{2}$/, "")] ?? [0.1, 0.5];
  if (config.priceInputPerM && !model.startsWith("text-embedding")) inP = Number(config.priceInputPerM);
  if (config.priceOutputPerM && !model.startsWith("text-embedding")) outP = Number(config.priceOutputPerM);
  return (promptTokens * inP + completionTokens * outP) / 1_000_000;
}
