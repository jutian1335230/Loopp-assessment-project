import type { Tier } from "../types";

export type ContractStatus = "active" | "past_due" | "expired" | "suspended";

export interface Customer {
  id: string;
  name: string;
  email: string;
  zip: string;
  company: string;
  tier: Tier;
  seats: number;
  billingCycle: "monthly" | "annual" | "none";
  monthlyFee: number;
  lastCharge?: { amount: number; daysAgo: number; invoiceId: string };
  refundsLast12Months: number;
  contract: {
    status: ContractStatus;
    termEndsInDays: number;
    autoRenew: boolean;
    outstandingBalance: number;
    accountManager?: string;
  };
  /** Demo hook: these backends always fail for this customer. */
  brokenServices?: ("subscription" | "contract")[];
}

const DAY = 86_400_000;
export const isoDaysFromNow = (d: number) => new Date(Date.now() + d * DAY).toISOString().slice(0, 10);

export const CUSTOMERS: Customer[] = [
  {
    id: "C-1001",
    name: "Ava Chen",
    email: "ava@northwind.io",
    zip: "94107",
    company: "Northwind Labs",
    tier: "pro",
    seats: 8,
    billingCycle: "monthly",
    monthlyFee: 96,
    lastCharge: { amount: 96, daysAgo: 6, invoiceId: "INV-88213" },
    refundsLast12Months: 0,
    contract: { status: "active", termEndsInDays: 24, autoRenew: true, outstandingBalance: 0 },
  },
  {
    id: "C-1002",
    name: "Marcus Reid",
    email: "marcus@globex.com",
    zip: "10001",
    company: "Globex Corp",
    tier: "enterprise",
    seats: 240,
    billingCycle: "annual",
    monthlyFee: 4800,
    lastCharge: { amount: 57600, daysAgo: 70, invoiceId: "INV-77120" },
    refundsLast12Months: 0,
    contract: {
      status: "active",
      termEndsInDays: 295,
      autoRenew: true,
      outstandingBalance: 0,
      accountManager: "Dana Whitfield",
    },
  },
  {
    id: "C-1003",
    name: "Priya Patel",
    email: "priya@initech.dev",
    zip: "60601",
    company: "Initech",
    tier: "free",
    seats: 4,
    billingCycle: "none",
    monthlyFee: 0,
    refundsLast12Months: 0,
    contract: { status: "active", termEndsInDays: 0, autoRenew: false, outstandingBalance: 0 },
  },
  {
    id: "C-1004",
    name: "Diego Alvarez",
    email: "diego@umbrella.co",
    zip: "73301",
    company: "Umbrella Studio",
    tier: "pro",
    seats: 3,
    billingCycle: "monthly",
    monthlyFee: 36,
    lastCharge: { amount: 36, daysAgo: 21, invoiceId: "INV-86001" },
    refundsLast12Months: 1,
    contract: { status: "past_due", termEndsInDays: 9, autoRenew: true, outstandingBalance: 72 },
  },
  {
    id: "C-1005",
    name: "Sam Rivera",
    email: "sam@flaky.dev",
    zip: "02139",
    company: "Flaky Systems",
    tier: "pro",
    seats: 5,
    billingCycle: "monthly",
    monthlyFee: 60,
    lastCharge: { amount: 60, daysAgo: 3, invoiceId: "INV-89999" },
    refundsLast12Months: 0,
    contract: { status: "active", termEndsInDays: 27, autoRenew: true, outstandingBalance: 0 },
    brokenServices: ["contract"],
  },
];

export function findCustomer(identifier: string): Customer | undefined {
  const id = identifier.trim().toLowerCase();
  return CUSTOMERS.find((c) => c.email === id || c.id.toLowerCase() === id);
}

export const getCustomer = (id: string) => CUSTOMERS.find((c) => c.id === id);
