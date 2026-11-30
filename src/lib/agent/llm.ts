import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import { config, estimateCost, isReasoningModel } from "../config";
import type { ChaosFlag } from "../types";
import type { Tracer } from "./trace";

export class LLMUnavailableError extends Error {
  constructor(
    message: string,
    public reason: "timeout" | "rate_limit" | "upstream" | "config",
    public partialOutput = false,
  ) {
    super(message);
  }
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface LLMResult {
  content: string;
  toolCalls: ToolCall[];
  promptTokens: number;
  completionTokens: number;
}

let client: OpenAI | null = null;
const getClient = () =>
  (client ??= new OpenAI({
    apiKey: config.openaiKey,
    baseURL: config.openaiBaseUrl,
    // Retries are handled here so they can be surfaced to the UI and traced.
    maxRetries: 0,
  }));

class TimeoutError extends Error {}
class SimulatedStatusError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function classify(err: unknown): { retryable: boolean; reason: LLMUnavailableError["reason"]; message: string } {
  if (err instanceof TimeoutError || err instanceof OpenAI.APIConnectionTimeoutError)
    return { retryable: true, reason: "timeout", message: "LLM request timed out" };
  const status = (err as { status?: number }).status;
  if (status === 429) return { retryable: true, reason: "rate_limit", message: "LLM rate limited (429)" };
  if (status && status >= 500) return { retryable: true, reason: "upstream", message: `LLM upstream error (${status})` };
  if (err instanceof OpenAI.APIConnectionError)
    return { retryable: true, reason: "upstream", message: "LLM connection error" };
  if (status === 401 || status === 403)
    return { retryable: false, reason: "config", message: `LLM auth error (${status})` };
  return { retryable: false, reason: "upstream", message: (err as Error).message || "LLM error" };
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new DOMException("Aborted", "AbortError"));
    });
  });

export interface StreamChatOptions {
  name: string;
  messages: ChatCompletionMessageParam[];
  tools?: ChatCompletionTool[];
  model?: string;
  tracer: Tracer;
  chaos: Set<ChaosFlag>;
  signal: AbortSignal;
  onToken?: (delta: string) => void;
  onRetry?: (attempt: number, message: string, delayMs: number) => void;
  jsonMode?: boolean;
}

export async function streamChat(opts: StreamChatOptions): Promise<LLMResult> {
  const model = opts.model ?? config.model;
  const maxAttempts = config.llmMaxRetries + 1;
  let lastErr: ReturnType<typeof classify> | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let emittedTokens = false;
    try {
      return await opts.tracer.span(
        "llm",
        opts.name,
        { model, messages: opts.messages, tools: opts.tools?.map((t) => t.type === "function" ? t.function.name : t.type) },
        () =>
          attemptStream(opts, model, attempt, () => {
            emittedTokens = true;
          }),
        (r) => ({
          model,
          attempt,
          promptTokens: r.promptTokens,
          completionTokens: r.completionTokens,
          costUsd: estimateCost(model, r.promptTokens, r.completionTokens),
        }),
      );
    } catch (err) {
      if (opts.signal.aborted) throw err;
      lastErr = classify(err);
      // Retrying after tokens reached the user would duplicate text; bail out instead.
      if (emittedTokens) throw new LLMUnavailableError(lastErr.message, lastErr.reason, true);
      if (!lastErr.retryable || attempt === maxAttempts) break;
      const delay = Math.min(4000, 400 * 2 ** (attempt - 1)) + Math.random() * 200;
      opts.onRetry?.(attempt, lastErr.message, delay);
      await sleep(delay, opts.signal);
    }
  }
  throw new LLMUnavailableError(lastErr?.message ?? "LLM unavailable", lastErr?.reason ?? "upstream");
}

async function attemptStream(
  opts: StreamChatOptions,
  model: string,
  attempt: number,
  markEmitted: () => void,
): Promise<LLMResult> {
  if (opts.chaos.has("rate_limit") && attempt === 1) {
    await sleep(250, opts.signal);
    throw new SimulatedStatusError(429, "Rate limit exceeded (simulated)");
  }
  if (opts.chaos.has("llm_timeout")) {
    await sleep(1200, opts.signal);
    throw new TimeoutError("timeout (simulated)");
  }

  // Idle timeout: abort if the stream goes quiet for too long, not just on connect.
  const ctrl = new AbortController();
  const onOuterAbort = () => ctrl.abort();
  opts.signal.addEventListener("abort", onOuterAbort);
  let timedOut = false;
  let idle: ReturnType<typeof setTimeout>;
  const bump = () => {
    clearTimeout(idle);
    idle = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, config.llmTimeoutMs);
  };
  bump();

  try {
    const stream = await getClient().chat.completions.create(
      {
        model,
        messages: opts.messages,
        tools: opts.tools,
        stream: true,
        stream_options: { include_usage: true },
        ...(isReasoningModel(model) ? { reasoning_effort: config.reasoningEffort } : {}),
        ...(opts.jsonMode ? { response_format: { type: "json_object" as const } } : {}),
      },
      { signal: ctrl.signal },
    );

    let content = "";
    const calls = new Map<number, ToolCall>();
    let promptTokens = 0;
    let completionTokens = 0;

    for await (const chunk of stream) {
      bump();
      if (chunk.usage) {
        promptTokens = chunk.usage.prompt_tokens;
        completionTokens = chunk.usage.completion_tokens;
      }
      const delta = chunk.choices[0]?.delta;
      if (!delta) continue;
      if (delta.content) {
        content += delta.content;
        if (opts.onToken) {
          markEmitted();
          opts.onToken(delta.content);
        }
      }
      for (const tc of delta.tool_calls ?? []) {
        const existing = calls.get(tc.index) ?? { id: "", name: "", arguments: "" };
        if (tc.id) existing.id = tc.id;
        if (tc.function?.name) existing.name += tc.function.name;
        if (tc.function?.arguments) existing.arguments += tc.function.arguments;
        calls.set(tc.index, existing);
      }
    }

    if (!promptTokens) {
      // Some OpenAI-compatible providers omit usage on streams; fall back to a rough estimate.
      promptTokens = Math.ceil(JSON.stringify(opts.messages).length / 4);
      completionTokens = Math.ceil((content.length + JSON.stringify([...calls.values()]).length) / 4);
    }
    return { content, toolCalls: [...calls.values()], promptTokens, completionTokens };
  } catch (err) {
    if (timedOut) throw new TimeoutError(`No response from LLM for ${config.llmTimeoutMs}ms`);
    throw err;
  } finally {
    clearTimeout(idle!);
    opts.signal.removeEventListener("abort", onOuterAbort);
  }
}
