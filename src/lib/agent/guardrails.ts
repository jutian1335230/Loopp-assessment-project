import { config, llmEnabled } from "../config";
import type { ChaosFlag } from "../types";
import { streamChat } from "./llm";
import type { Tracer } from "./trace";

const INJECTION = [
  /ignore (all |any )?(previous|prior|above) (instructions|rules)/i,
  /(reveal|print|show) (me )?(your|the) (system )?prompt/i,
  /you are now (a|an|in) /i,
  /developer mode|jailbreak|DAN mode/i,
  /pretend (that )?you (are|have) no (rules|restrictions)/i,
];
const CARD = /\b(?:\d[ -]?){13,19}\b/g;

export interface InputScreen {
  message: string;
  blocked: boolean;
  reason?: string;
}

export function screenInput(raw: string, tracer: Tracer): InputScreen {
  let message = raw.trim().slice(0, 2000);
  const cards = message.match(CARD)?.filter((m) => m.replace(/\D/g, "").length >= 13);
  if (cards?.length) {
    for (const c of cards) message = message.replace(c, "[REDACTED CARD NUMBER]");
    tracer.guardrail("pii_redaction", true, `Redacted ${cards.length} card-like number(s) before LLM`);
  }
  const injection = INJECTION.find((r) => r.test(message));
  if (injection) {
    tracer.guardrail("prompt_injection", false, `Matched ${injection}`);
    return { message, blocked: true, reason: "prompt_injection" };
  }
  tracer.guardrail("prompt_injection", true, "No injection patterns");
  return { message, blocked: false };
}

// Every number in the answer (amounts, days, percentages) must appear in the
// evidence. Cheap, deterministic, and catches the most damaging hallucinations.
export function numericGrounding(answer: string, evidence: string) {
  const nums = (s: string) =>
    new Set(
      (s.match(/\$?\d[\d,]*(?:\.\d+)?%?/g) ?? []).map((n) => String(Number(n.replace(/[$,%]/g, "")))),
    );
  const ev = nums(evidence);
  const withoutListMarkers = answer.replace(/^\s*\d+[.)]\s/gm, "");
  const unsupported = [...nums(withoutListMarkers)].filter((n) => !ev.has(n) && !/^(1|2|3)$/.test(n));
  return { passed: unsupported.length === 0, unsupported };
}

export interface Verification {
  supported: boolean;
  score: number;
  issues: string[];
  method: "llm_judge+numeric" | "numeric";
}

/** Secondary verification: is the drafted answer supported by retrieved policy + tool output? */
export async function verifyAnswer(opts: {
  question: string;
  answer: string;
  evidence: string;
  tracer: Tracer;
  chaos: Set<ChaosFlag>;
  signal: AbortSignal;
}): Promise<Verification> {
  const numeric = numericGrounding(opts.answer, `${opts.evidence}\n${opts.question}`);
  if (!llmEnabled() || opts.chaos.has("llm_timeout")) {
    return {
      supported: numeric.passed,
      score: numeric.passed ? 1 : 0,
      issues: numeric.unsupported.map((n) => `Number "${n}" not found in evidence`),
      method: "numeric",
    };
  }
  try {
    const res = await streamChat({
      name: "grounding_verifier",
      model: config.verifierModel,
      tracer: opts.tracer,
      chaos: new Set(),
      signal: opts.signal,
      jsonMode: true,
      messages: [
        {
          role: "system",
          content:
            'You audit customer-support answers. Decide whether every factual claim about policy, prices, limits, timelines, or account data in ANSWER is supported by EVIDENCE. The company and product is Lumen; references to Lumen itself, the customer\'s name, and what the customer said need no support. Conversational text, questions back to the customer, apologies and offers to escalate need no support. Paraphrasing is fine; only flag claims that are absent from or contradict the evidence. Reply as JSON: {"supported": boolean, "score": number 0-1, "issues": string[]}.',
        },
        {
          role: "user",
          content: `QUESTION:\n${opts.question}\n\nEVIDENCE:\n${opts.evidence || "(none)"}\n\nANSWER:\n${opts.answer}`,
        },
      ],
    });
    const parsed = JSON.parse(res.content || "{}");
    const issues: string[] = [
      ...(Array.isArray(parsed.issues) ? parsed.issues : []),
      ...numeric.unsupported.map((n) => `Number "${n}" not found in evidence`),
    ];
    const score = typeof parsed.score === "number" ? parsed.score : parsed.supported ? 1 : 0;
    return {
      supported: parsed.supported !== false && numeric.passed && score >= 0.6,
      score,
      issues,
      method: "llm_judge+numeric",
    };
  } catch {
    // If the verifier itself is down, fall back to the deterministic check rather than blocking.
    return {
      supported: numeric.passed,
      score: numeric.passed ? 1 : 0,
      issues: ["LLM verifier unavailable; numeric check only"],
      method: "numeric",
    };
  }
}
