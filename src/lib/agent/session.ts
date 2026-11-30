import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { config } from "../config";
import { getCustomer } from "../tools/mockdb";
import type { PublicSessionState, Tier } from "../types";

// The server is stateless: session state travels with the client as an
// HMAC-signed token. That survives serverless cold starts and lets chat and
// voice share one session, while the client can't forge "verified" status.
export interface SessionState {
  sid: string;
  customerId?: string;
  tier?: Tier;
  failedVerifications: number;
  /** Tools that must run before an action is allowed in this session. */
  checked: { subscription: boolean; contract: boolean };
  actionsTaken: string[];
  turns: number;
}

const fresh = (): SessionState => ({
  sid: randomUUID(),
  failedVerifications: 0,
  checked: { subscription: false, contract: false },
  actionsTaken: [],
  turns: 0,
});

const sign = (payload: string) =>
  createHmac("sha256", config.sessionSecret).update(payload).digest("base64url");

export function encodeSession(state: SessionState): string {
  const payload = Buffer.from(JSON.stringify(state)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function decodeSession(token?: string): SessionState {
  if (!token) return fresh();
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return fresh();
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return fresh();
  try {
    return { ...fresh(), ...JSON.parse(Buffer.from(payload, "base64url").toString()) };
  } catch {
    return fresh();
  }
}

export function publicSession(state: SessionState): PublicSessionState {
  const c = state.customerId ? getCustomer(state.customerId) : undefined;
  return {
    verified: !!c,
    customerId: c?.id,
    customerName: c?.name,
    tier: c?.tier,
  };
}
