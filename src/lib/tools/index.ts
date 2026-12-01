import { randomBytes } from "node:crypto";
import { z } from "zod";
import { config } from "../config";
import type { SessionState } from "../agent/session";
import { retrieve, type RetrievalResult } from "../rag/retriever";
import type { ChaosFlag, Tier } from "../types";
import { findCustomer, getCustomer, isoDaysFromNow, type Customer } from "./mockdb";

export class ToolError extends Error {
  constructor(
    message: string,
    public transient: boolean,
  ) {
    super(message);
  }
}

export interface ToolContext {
  session: SessionState;
  chaos: Set<ChaosFlag>;
  attempt: number;
  /** Set by search_knowledge_base so the orchestrator can apply grounding guardrails. */
  onRetrieval?: (r: RetrievalResult, query: string) => void;
}

const ref = (prefix: string) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
const latency = (min: number, max: number) =>
  new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

function requireVerified(ctx: ToolContext): Customer {
  const c = ctx.session.customerId ? getCustomer(ctx.session.customerId) : undefined;
  if (!c) {
    throw new ToolError(
      "Identity not verified. Call verify_identity with the customer's email or account ID and billing ZIP first.",
      false,
    );
  }
  return c;
}

function maybeFail(ctx: ToolContext, service: "subscription" | "contract", c: Customer) {
  if (c.brokenServices?.includes(service)) {
    throw new ToolError(`${service} service unavailable (upstream 503)`, true);
  }
  // Chaos mode: the first attempt of the subscription lookup fails, so the retry path is visible.
  if (ctx.chaos.has("tool_failure") && service === "subscription" && ctx.attempt === 1) {
    throw new ToolError("billing-service timed out (simulated)", true);
  }
  if (config.toolFailureRate > 0 && Math.random() < config.toolFailureRate) {
    throw new ToolError(`${service} service returned 500 (random failure injection)`, true);
  }
}

const schemas = {
  verify_identity: z.object({
    identifier: z.string().describe("Account email address or account ID such as C-1001"),
    zip_code: z.string().describe("Billing ZIP / postal code on file"),
  }),
  get_subscription: z.object({}),
  get_contract_status: z.object({}),
  search_knowledge_base: z.object({
    query: z.string().describe("Self-contained search query describing the policy question"),
    tier_specific: z
      .boolean()
      .optional()
      .describe("Restrict to docs for the verified customer's tier (default true when verified)"),
  }),
  execute_action: z.object({
    action: z.enum([
      "issue_refund",
      "apply_service_credit",
      "cancel_subscription",
      "change_plan",
      "reset_2fa",
      "schedule_callback",
    ]),
    reason: z.string().describe("Short justification in the customer's words"),
    amount: z.number().optional().describe("Refund amount in USD; defaults to the last charge"),
    target_tier: z.enum(["free", "pro", "enterprise"]).optional(),
    confirmed_by_user: z
      .boolean()
      .describe("True only if the customer explicitly confirmed this exact action"),
  }),
  escalate_to_human: z.object({
    reason: z.string(),
    priority: z.enum(["normal", "high", "urgent"]),
  }),
};

export type ToolName = keyof typeof schemas;

const descriptions: Record<ToolName, string> = {
  verify_identity:
    "Verify the customer's identity. Required before any account-specific tool. Needs account email or ID plus billing ZIP.",
  get_subscription:
    "Get the verified customer's subscription: tier, seats, billing cycle, fee and last charge.",
  get_contract_status:
    "Get the verified customer's contract status (active/past_due/expired/suspended), term end, balance and account manager.",
  search_knowledge_base:
    "Search Lumen support policies and tier-specific product guides. Use for every policy or how-to question before answering.",
  execute_action:
    "Execute a simulated account action. Requires verified identity AND that get_subscription and get_contract_status were called this session. Only call after the customer confirmed.",
  escalate_to_human:
    "Hand off to a human support agent by creating a ticket. Use for low-confidence, out-of-policy, or failed requests.",
};

export const TOOL_LABELS: Record<ToolName, string> = {
  verify_identity: "Verifying identity",
  get_subscription: "Checking subscription tier",
  get_contract_status: "Checking contract status",
  search_knowledge_base: "Searching support policies",
  execute_action: "Executing action",
  escalate_to_human: "Escalating to a human agent",
};

export const openAITools = (Object.keys(schemas) as ToolName[]).map((name) => {
  const parameters = z.toJSONSchema(schemas[name]) as Record<string, unknown>;
  delete parameters.$schema;
  return {
    type: "function" as const,
    function: { name, description: descriptions[name], parameters },
  };
});

type Handlers = { [K in ToolName]: (args: z.infer<(typeof schemas)[K]>, ctx: ToolContext) => Promise<unknown> };

const handlers: Handlers = {
  async verify_identity({ identifier, zip_code }, ctx) {
    await latency(150, 350);
    if (ctx.session.failedVerifications >= 3) {
      throw new ToolError("Too many failed verification attempts. Escalate to Trust & Safety.", false);
    }
    if (!identifier.trim() || !zip_code.trim()) {
      throw new ToolError(
        "Missing identifier or ZIP. Ask the customer for both before calling verify_identity; this did not count as an attempt.",
        false,
      );
    }
    const c = findCustomer(identifier);
    if (!c || c.zip !== zip_code.trim()) {
      ctx.session.failedVerifications++;
      return {
        verified: false,
        attempts_remaining: Math.max(0, 3 - ctx.session.failedVerifications),
        message: "No account matches that identifier and ZIP combination.",
      };
    }
    ctx.session.customerId = c.id;
    ctx.session.tier = c.tier;
    ctx.session.failedVerifications = 0;
    ctx.session.checked = { subscription: false, contract: false };
    return { verified: true, customer_id: c.id, name: c.name, company: c.company };
  },

  async get_subscription(_args, ctx) {
    const c = requireVerified(ctx);
    await latency(200, 500);
    maybeFail(ctx, "subscription", c);
    ctx.session.checked.subscription = true;
    return {
      tier: c.tier,
      seats: c.seats,
      billing_cycle: c.billingCycle,
      monthly_fee_usd: c.monthlyFee,
      last_charge: c.lastCharge
        ? {
            amount_usd: c.lastCharge.amount,
            date: isoDaysFromNow(-c.lastCharge.daysAgo),
            days_ago: c.lastCharge.daysAgo,
            invoice_id: c.lastCharge.invoiceId,
          }
        : null,
      refunds_last_12_months: c.refundsLast12Months,
    };
  },

  async get_contract_status(_args, ctx) {
    const c = requireVerified(ctx);
    await latency(200, 450);
    maybeFail(ctx, "contract", c);
    ctx.session.checked.contract = true;
    return {
      status: c.contract.status,
      term_end: c.contract.termEndsInDays ? isoDaysFromNow(c.contract.termEndsInDays) : null,
      auto_renew: c.contract.autoRenew,
      outstanding_balance_usd: c.contract.outstandingBalance,
      account_manager: c.contract.accountManager ?? null,
    };
  },

  async search_knowledge_base({ query, tier_specific }, ctx) {
    const tier: Tier | undefined = tier_specific === false ? undefined : ctx.session.tier;
    const r = await retrieve(query, { tier });
    ctx.onRetrieval?.(r, query);
    return {
      confidence: r.confidence,
      top_score: Number(r.topScore.toFixed(3)),
      filtered_to_tier: tier ?? "none",
      results: r.results.map((x) => ({
        source: `${x.chunk.title} > ${x.chunk.section}`,
        score: Number(x.score.toFixed(3)),
        text: x.chunk.body,
      })),
    };
  },

  async execute_action(args, ctx) {
    const c = requireVerified(ctx);
    if (!ctx.session.checked.subscription || !ctx.session.checked.contract) {
      throw new ToolError(
        "Precondition failed: call get_subscription and get_contract_status before executing an action.",
        false,
      );
    }
    if (!args.confirmed_by_user) {
      return {
        status: "awaiting_confirmation",
        message: "Summarize the action and ask the customer to confirm before executing.",
      };
    }
    await latency(300, 700);
    const result = evaluateAction(c, args);
    if (result.status === "completed") ctx.session.actionsTaken.push(`${args.action}:${result.reference}`);
    return result;
  },

  async escalate_to_human({ reason, priority }) {
    await latency(100, 250);
    return {
      ticket_id: ref("TCK"),
      priority,
      reason,
      expected_response:
        priority === "urgent" ? "within 1 hour" : priority === "high" ? "within 4 hours" : "within 1 business day",
    };
  },
};

function evaluateAction(c: Customer, a: z.infer<typeof schemas.execute_action>) {
  const reject = (message: string, policy: string) => ({ status: "rejected" as const, message, policy });
  const escalate = (message: string, policy: string) => ({
    status: "needs_escalation" as const,
    message,
    policy,
  });
  const done = (message: string, extra: Record<string, unknown> = {}) => ({
    status: "completed" as const,
    reference: ref(a.action === "issue_refund" ? "RF" : "ACT"),
    message,
    ...extra,
  });
  const pastDue = c.contract.status === "past_due";

  switch (a.action) {
    case "issue_refund": {
      if (c.tier === "free" || !c.lastCharge) return reject("Free plans have no charges to refund.", "Refund Policy > Free plan refunds");
      if (pastDue) return reject(`Account has a past-due balance of $${c.contract.outstandingBalance}; refunds are blocked until it is settled.`, "Refund Policy > Past-due accounts");
      const amount = a.amount ?? c.lastCharge.amount;
      if (c.tier === "pro") {
        if (c.lastCharge.daysAgo > 14) return escalate(`Last charge was ${c.lastCharge.daysAgo} days ago, outside the 14-day window.`, "Refund Policy > Pro plan refunds");
        if (amount > 500) return escalate("Refunds above $500 require the Billing team.", "Refund Policy > Pro plan refunds");
        if (c.refundsLast12Months > 0) return escalate("A second refund within 12 months requires the Billing team.", "Refund Policy > Pro plan refunds");
        return done(`Refund of $${amount} for ${c.lastCharge.invoiceId} issued to the original payment method (5-10 business days).`, { amount_usd: amount });
      }
      if (c.contract.status !== "active") return escalate("Enterprise refunds on inactive contracts need Account Manager approval.", "Refund Policy > Enterprise refunds");
      if (amount > 2000) return escalate(`$${amount} exceeds the $2,000 support approval limit; routing to ${c.contract.accountManager}.`, "Refund Policy > Enterprise refunds");
      return done(`Prorated credit memo of $${amount} created (processed within 15 business days).`, { amount_usd: amount });
    }
    case "apply_service_credit": {
      if (c.tier === "free") return reject("Free plans have no SLA and are not eligible for service credits.", "Support Hours and Service Levels > Free support");
      const credit = Math.round(c.monthlyFee * 0.1 * 100) / 100;
      return done(`Service credit of $${credit} (10% of monthly fee) applied to the next invoice.`, { amount_usd: credit });
    }
    case "cancel_subscription": {
      if (c.tier === "free") return reject("Free plans have no subscription to cancel.", "Cancellation and Downgrades");
      if (c.tier === "enterprise") return escalate(`Enterprise contracts can't be cancelled by support. Schedule a call with ${c.contract.accountManager}; 30 days notice before renewal is required.`, "Cancellation and Downgrades > Cancelling an Enterprise contract");
      return done(`Subscription set to cancel on ${isoDaysFromNow(c.contract.termEndsInDays)}; workspace moves to Free after that.`, { effective_date: isoDaysFromNow(c.contract.termEndsInDays) });
    }
    case "change_plan": {
      const target = a.target_tier;
      if (!target || target === c.tier) return reject("Specify a different target tier.", "Upgrades and Plan Changes");
      if (target === "enterprise") return escalate("Enterprise upgrades go through Sales; a sales handoff ticket is needed.", "Upgrades and Plan Changes > Upgrading");
      const upgrading = (["free", "pro", "enterprise"] as const).indexOf(target) > (["free", "pro", "enterprise"] as const).indexOf(c.tier);
      if (upgrading && pastDue) return reject("Upgrades are blocked while the account is past due.", "Upgrades and Plan Changes > Past-due restrictions");
      return done(upgrading ? `Upgraded to ${target} immediately with a prorated charge.` : `Downgrade to ${target} scheduled for the end of the billing period.`);
    }
    case "reset_2fa": {
      if (c.tier === "enterprise") return reject("Enterprise 2FA is managed by the workspace administrator from the admin console.", "Account Security > Two-factor authentication reset");
      return done("2FA reset started. It completes after a 24-hour security hold and email confirmation.");
    }
    case "schedule_callback": {
      return done(
        c.tier === "enterprise"
          ? `Callback with ${c.contract.accountManager} requested; expect contact within 1 business day.`
          : "Callback requested with the support team; expect contact within 1 business day.",
      );
    }
  }
}

export async function runTool(name: string, rawArgs: unknown, ctx: ToolContext) {
  if (!(name in schemas)) throw new ToolError(`Unknown tool ${name}`, false);
  const tool = name as ToolName;
  const parsed = schemas[tool].safeParse(rawArgs ?? {});
  if (!parsed.success) throw new ToolError(`Invalid arguments: ${parsed.error.message}`, false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (handlers[tool] as (a: any, c: ToolContext) => Promise<unknown>)(parsed.data, ctx);
}
