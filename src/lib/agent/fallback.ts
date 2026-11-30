// Deterministic, rule-based agent. Used when no LLM key is configured and as
// the degraded path when the LLM times out / is rate limited past retries.
// It drives the exact same tools, retrieval and guardrails as the LLM agent.

import { splitSentences } from "../rag/chunker";
import { tokenize } from "../rag/embeddings";
import type { TurnContext } from "./turn";

type Intent =
  | "greeting"
  | "human"
  | "refund"
  | "cancel"
  | "credit"
  | "upgrade"
  | "downgrade"
  | "twofa"
  | "callback"
  | "status";

const INTENTS: [Intent, RegExp][] = [
  ["human", /\b(human|real person|representative|live agent|talk to (a|an) (agent|person)|escalate)\b/i],
  ["refund", /\b(refund|money back|reimburse|overcharg|charged twice|double charged)/i],
  ["cancel", /\b(cancel|terminate|close my account|end my (plan|subscription|contract))/i],
  ["credit", /\b(outage|downtime|service credit|sla credit|was down|went down)/i],
  ["upgrade", /\b(upgrade|add (more )?seats|more seats)\b/i],
  ["downgrade", /\b(downgrade|switch to free)\b/i],
  ["twofa", /\b(2fa|two[- ]factor|authenticator|lost my phone|mfa)\b/i],
  ["callback", /\b(call me|callback|call back|account manager|my csm)\b/i],
  ["status", /\b(my (plan|subscription|contract|account|tier|balance)|what (plan|tier)|account status|renewal date|am i on)\b/i],
  ["greeting", /^\s*(hi|hello|hey|good (morning|afternoon|evening))\b[\s!.,]*$/i],
];

const ACCOUNT_INTENTS = new Set<Intent>(["refund", "cancel", "credit", "upgrade", "downgrade", "twofa", "callback", "status"]);

const detectIntents = (text: string) => INTENTS.filter(([, r]) => r.test(text)).map(([i]) => i);

// Voice transcripts spell emails out ("ava at northwind dot io").
export function normalizeSpoken(text: string) {
  return text
    .replace(/\s+at\s+(?=[a-z0-9-]+\s+dot\s+)/gi, "@")
    .replace(/\s+dot\s+/gi, ".")
    .replace(/\b([a-z0-9._-]+)\s*@\s*([a-z0-9.-]+)\b/gi, "$1@$2");
}

export function extractCredentials(text: string) {
  const t = normalizeSpoken(text);
  const email = t.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0]?.replace(/\.$/, "");
  const idMatch = t.match(/\bc[\s-]?(\d{4})\b/i);
  const id = idMatch ? `C-${idMatch[1]}` : undefined;
  const withoutId = idMatch ? t.replace(idMatch[0], " ") : t;
  const zip = withoutId.match(/\b(\d{5})\b/)?.[1] ?? withoutId.replace(/(\d)\s(?=\d)/g, "$1").match(/\b(\d{5})\b/)?.[1];
  return { identifier: email ?? id, zip };
}

function bestSentences(text: string, query: string, n = 2) {
  const q = new Set(tokenize(query));
  const sentences = splitSentences(text);
  return sentences
    .map((s, i) => ({ s, i, score: tokenize(s).filter((w) => q.has(w)).length }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, n)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s)
    .join(" ");
}

export async function runFallbackAgent(t: TurnContext): Promise<string> {
  const voice = t.channel === "voice";
  const plan = t.tracer.step("plan", "Planning (rule-based)");
  const creds = extractCredentials(t.message);
  let intents = detectIntents(t.message);
  const lastUserMessages = t.history.filter((m) => m.role === "user").slice(-3).map((m) => m.content);
  // "ava@northwind.io 94107" on its own continues whatever the customer asked before.
  if (!intents.filter((i) => i !== "greeting").length && creds.identifier) {
    intents = [...new Set(lastUserMessages.flatMap(detectIntents))];
  }
  const topicQuery =
    creds.identifier && tokenize(t.message.replace(/[\w.+-]+@[\w.-]+|\b\d{4,5}\b|\bc-?\d{4}\b/gi, "")).length < 3
      ? lastUserMessages.at(-1) ?? t.message
      : t.message;
  plan.done(intents.length ? `Intents: ${intents.join(", ")}` : "No account intent detected");

  const parts: string[] = [];
  const say = (s: string) => parts.push(s);

  if (intents.includes("human")) {
    const ticket = await t.escalate("Customer requested a human agent", "normal");
    return finish(t, [
      ticket
        ? `Of course. I've created ticket ${ticket} and a member of our support team will pick it up shortly.`
        : "I'll connect you with a human agent as soon as our ticketing system is back.",
    ]);
  }

  if (intents.length === 1 && intents[0] === "greeting") {
    return finish(t, [
      `Hi${t.session.customerId ? " again" : ""}! I can help with billing, refunds, plan changes, security and Lumen features. What can I do for you?`,
    ]);
  }

  // 1. Identity
  if (creds.identifier && creds.zip && !t.session.customerId) {
    const r = await t.tool("verify_identity", { identifier: creds.identifier, zip_code: creds.zip });
    const d = r.ok ? (r.data as { verified: boolean; name?: string; attempts_remaining?: number }) : null;
    if (!d?.verified) {
      if (!r.ok) {
        const ticket = await t.escalate("Repeated failed identity verification", "high");
        return finish(t, [`I couldn't verify that account, and we've hit the attempt limit. I've escalated to our Trust & Safety team${ticket ? ` (ticket ${ticket})` : ""}.`]);
      }
      return finish(t, [`I couldn't find an account matching those details. Please double-check the account email or ID and billing ZIP code. You have ${d?.attempts_remaining} attempt(s) left.`]);
    }
    say(`Thanks ${d.name?.split(" ")[0]}, you're verified.`);
  } else if (creds.identifier && !creds.zip && !t.session.customerId) {
    return finish(t, ["Thanks. To finish verifying, what is the billing ZIP code on the account?"]);
  }

  const accountIntents = intents.filter((i) => ACCOUNT_INTENTS.has(i));
  const verified = !!t.session.customerId;

  // 2. Account checks (the mandatory three-tool chain before any action)
  let sub: Record<string, unknown> | null = null;
  let contract: Record<string, unknown> | null = null;
  let accountError = false;
  if (verified && accountIntents.length) {
    const s = await t.tool("get_subscription", {});
    sub = s.ok ? (s.data as Record<string, unknown>) : null;
    const c = await t.tool("get_contract_status", {});
    contract = c.ok ? (c.data as Record<string, unknown>) : null;
    accountError = !s.ok || !c.ok;
  }

  // 3. Policy retrieval (tier-filtered when verified)
  const kb = await t.tool("search_knowledge_base", { query: topicQuery, tier_specific: verified });
  const kbData = kb.ok
    ? (kb.data as { confidence: string; results: { source: string; text: string }[] })
    : { confidence: "none", results: [] };

  if (!accountIntents.length && !parts.length && kbData.confidence === "none") {
    return finish(t, [
      "That's outside what I can help with here. I can answer questions about Lumen billing, refunds, subscriptions, account security and product features.",
    ]);
  }

  if (accountIntents.length && !verified) {
    if (kbData.results[0]) say(`Here's our general policy: ${bestSentences(kbData.results[0].text, topicQuery)}`);
    say(
      voice
        ? "To look at your account, please tell me your account email or ID, and your billing ZIP code."
        : "To look at your specific account, please share your **account email or ID** and your **billing ZIP code**.",
    );
    return finish(t, parts);
  }

  if (accountError) {
    const ticket = await t.escalate("Account system unavailable during request", "high");
    say(
      `I'm having trouble reaching our account systems right now, so I can't safely complete this. I've escalated it${ticket ? ` (ticket ${ticket})` : ""} and someone will follow up.`,
    );
    return finish(t, parts);
  }

  if (sub && intents.includes("status")) {
    const bal = Number(contract?.outstanding_balance_usd ?? 0);
    say(
      `You're on the ${String(sub.tier).toUpperCase()} plan with ${sub.seats} seats (${sub.billing_cycle}), and your contract is ${String(contract?.status).replace("_", " ")}${bal ? ` with $${bal} outstanding` : ""}.`,
    );
  }

  // 4. Action
  const actionFor: Partial<Record<Intent, { action: string; target_tier?: string }>> = {
    refund: { action: "issue_refund" },
    cancel: { action: "cancel_subscription" },
    credit: { action: "apply_service_credit" },
    twofa: { action: "reset_2fa" },
    callback: { action: "schedule_callback" },
    upgrade: { action: "change_plan", target_tier: sub?.tier === "free" ? "pro" : "enterprise" },
    downgrade: { action: "change_plan", target_tier: "free" },
  };
  const intent = accountIntents.find((i) => actionFor[i]);
  if (intent && sub && contract) {
    const spec = actionFor[intent]!;
    const r = await t.tool("execute_action", { ...spec, reason: t.message.slice(0, 200), confirmed_by_user: true });
    const d = r.ok ? (r.data as { status: string; message: string; policy?: string; reference?: string }) : null;
    if (!d) {
      const ticket = await t.escalate(`Action ${spec.action} failed`, "high");
      say(`I wasn't able to complete that${ticket ? `, so I've opened ticket ${ticket}` : ""}.`);
    } else if (d.status === "completed") {
      say(`Done: ${d.message} Your reference is ${d.reference}.`);
    } else if (d.status === "needs_escalation") {
      const ticket = await t.escalate(d.message, "high");
      say(`${d.message} I've escalated this to the right team${ticket ? ` (ticket ${ticket})` : ""}.`);
    } else {
      say(`I can't do that: ${d.message}`);
    }
  }

  // 5. Grounded policy context
  const top = kbData.results[0];
  const statusOnly = accountIntents.length === 1 && accountIntents[0] === "status";
  if (top && kbData.confidence !== "none" && !statusOnly && (!intent || parts.length < 3)) {
    const policy = bestSentences(top.text, topicQuery);
    say(voice ? policy : `**Policy (${top.source}):** ${policy}`);
  }
  if (kbData.confidence === "low" && !t.escalation && !statusOnly) {
    say(voice ? "If that doesn't fully answer it, I can bring in a human specialist." : "_I'm not fully certain this covers your case. Ask for a human and I'll escalate._");
  }
  if (!parts.length) say("Could you tell me a bit more about what you need help with?");
  return finish(t, parts);
}

async function finish(t: TurnContext, parts: string[]) {
  const text = parts.join(t.channel === "voice" ? " " : "\n\n");
  await t.streamText(text);
  return text;
}
