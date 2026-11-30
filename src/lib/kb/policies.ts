// Support knowledge base for "Lumen", a fictional project-management SaaS.
// Each doc declares the tiers it applies to; a section can narrow that with a
// `<!-- tiers: pro,enterprise -->` marker directly under its heading.

import type { Tier } from "../types";

export interface PolicyDoc {
  id: string;
  title: string;
  tiers: (Tier | "all")[];
  body: string;
}

export const POLICY_DOCS: PolicyDoc[] = [
  {
    id: "refund-policy",
    title: "Refund Policy",
    tiers: ["all"],
    body: `
## Overview
Lumen charges subscriptions in advance, monthly or annually. Refund eligibility depends on the customer's plan tier and how long ago the charge was made. A support agent must verify the customer's identity before discussing or issuing any refund.

## Free plan refunds
<!-- tiers: free -->
The Free plan has no charges, so there is nothing to refund. If a Free customer sees a charge from Lumen, it usually means a paid trial converted automatically; treat it as a Pro charge and apply the Pro refund rules.

## Pro plan refunds
<!-- tiers: pro -->
Pro customers are eligible for a full refund of their most recent charge if they request it within 14 days of the charge date. Support agents may issue refunds of up to $500 directly. Refunds above $500, refunds older than 14 days, or a second refund within 12 months must be escalated to the Billing team. Refunds are returned to the original payment method within 5 to 10 business days. Partial-month refunds are not offered outside the 14-day window; the customer keeps access until the end of the paid period instead.

## Enterprise refunds
<!-- tiers: enterprise -->
Enterprise refunds are governed by the signed Master Subscription Agreement. Support agents may issue prorated refunds or account credits of up to $2,000 per request when the contract is active. Anything larger, or any refund on a contract that is expired or suspended, requires approval from the customer's Account Manager and must be escalated. Enterprise refunds are processed by invoice credit memo within 15 business days.

## Past-due accounts
Accounts with an outstanding past-due balance cannot receive a refund until the balance is settled. The agent should explain the balance and offer to create a billing ticket instead.
`,
  },
  {
    id: "billing-invoices",
    title: "Billing and Invoices",
    tiers: ["all"],
    body: `
## Billing cycles
Pro subscriptions are billed per seat, monthly ($12 per seat) or annually ($120 per seat, a 17% discount). Enterprise is billed annually by invoice with Net-30 payment terms. Free accounts are never billed.

## Invoices and receipts
Workspace owners can download invoices and receipts from Settings > Billing > Invoice history. Invoices can be re-issued with an updated company name, address, or VAT ID within the same calendar year by contacting support.

## Failed payments
If a card payment fails, Lumen retries the charge 3 times over 7 days and emails the workspace owner each time. After the final failed retry the account becomes past due. Past-due Pro workspaces become read-only after 14 days. Past-due Enterprise contracts follow the dunning schedule in the contract and may be suspended after 30 days.

## Taxes
Lumen collects sales tax or VAT where required by law based on the billing address. Support cannot provide tax advice; customers should consult their own tax advisor.
`,
  },
  {
    id: "cancellation",
    title: "Cancellation and Downgrades",
    tiers: ["all"],
    body: `
## Cancelling a Pro subscription
<!-- tiers: pro -->
Pro customers can cancel at any time from Settings > Billing or by asking a verified support agent. Cancellation takes effect at the end of the current billing period, and the workspace automatically moves to the Free plan. Cancelling does not trigger a refund unless the request also falls within the 14-day refund window.

## Cancelling an Enterprise contract
<!-- tiers: enterprise -->
Enterprise contracts run for a fixed term (usually 12 months) and auto-renew unless written notice is given at least 30 days before the renewal date. Early termination before the end of the term incurs a fee equal to 50% of the remaining contract value. Support agents cannot terminate Enterprise contracts directly; they must schedule a call with the Account Manager.

## Downgrading plans
Downgrades take effect at the end of the current billing period. Before a downgrade to Free, workspaces exceeding Free limits (3 projects, 5 members, 1 GB storage) must archive projects or remove members, otherwise extra projects become read-only.

## Data after cancellation
After cancellation or downgrade, data stays available. See the Data Retention policy for deletion timelines.
`,
  },
  {
    id: "plan-changes",
    title: "Upgrades and Plan Changes",
    tiers: ["all"],
    body: `
## Upgrading
Upgrades from Free to Pro, or adding seats on Pro, take effect immediately. The customer is charged a prorated amount for the rest of the current billing period. Upgrading to Enterprise requires a sales conversation; support can create a sales handoff ticket.

## Seat changes
Pro workspace owners can add or remove seats at any time. Removed seats are credited to the next invoice; they are not refunded to the card.

## Past-due restrictions
Plan upgrades and seat additions are blocked while an account has a past-due balance. The customer must update their payment method and settle the balance first.

## Trials
New workspaces get a 14-day Pro trial. Trials convert to paid Pro automatically if a card is on file; otherwise they fall back to Free.
`,
  },
  {
    id: "sla-support",
    title: "Support Hours and Service Levels",
    tiers: ["all"],
    body: `
## Free support
<!-- tiers: free -->
Free customers get community forum access and email support with a target first response within 3 business days. Free plans have no uptime SLA and are not eligible for service credits.

## Pro support
<!-- tiers: pro -->
Pro customers get email and live chat support Monday to Friday, 9am to 6pm in their region, with a target first response within 24 hours. Pro has a 99.5% monthly uptime commitment. If uptime falls below 99.5%, the customer may request a service credit of 10% of that month's fee.

## Enterprise support
<!-- tiers: enterprise -->
Enterprise customers get 24/7 support, a named Customer Success Manager, and phone escalation. Response targets: P1 (production down) within 1 hour, P2 within 4 hours, P3 within 1 business day. The Enterprise SLA guarantees 99.95% monthly uptime. Service credits are 10% of the monthly fee below 99.95%, 25% below 99.5%, and 50% below 99.0%.

## Requesting service credits
Service credits must be requested within 30 days of the incident. Support agents may apply credits that match the published SLA table after verifying the customer's identity and confirming the incident on the status page. Credits are applied to the next invoice and are never paid out in cash.
`,
  },
  {
    id: "account-security",
    title: "Account Security and Identity Verification",
    tiers: ["all"],
    body: `
## Verifying identity
Before discussing account details, billing, or making any change, support must verify the customer. Verification requires the account email or account ID together with the billing ZIP or postal code on file. After 3 failed verification attempts in a session, the agent must stop and escalate to the Trust & Safety team.

## Passwords
Lumen support will never ask for a customer's password. Customers reset passwords themselves from the sign-in page using "Forgot password"; the reset link is valid for 1 hour.

## Two-factor authentication reset
If a customer loses access to their 2FA device, a verified support agent can start a 2FA reset. For Pro accounts, the reset completes after a 24-hour security hold and an email confirmation. Enterprise users must ask their workspace administrator, who can reset 2FA from the admin console; support cannot bypass SSO-enforced policies.

## Suspicious activity
If a customer reports unauthorized access, the agent should recommend an immediate password reset, revoke active sessions from Settings > Security, and escalate to Trust & Safety as high priority.
`,
  },
  {
    id: "data-retention",
    title: "Data Export and Retention",
    tiers: ["all"],
    body: `
## Exporting data
Any workspace owner can export projects, tasks, and comments as CSV or JSON from Settings > Data > Export. Attachments are included as a ZIP archive. Exports are emailed as a download link valid for 7 days.

## Retention after cancellation
After a paid plan is cancelled, data is retained so the customer can return: 30 days for Pro and 90 days for Enterprise (or as specified in the contract). Free workspaces inactive for 12 months may be deleted after a 30-day email warning.

## Deletion requests
Customers may request permanent deletion of their workspace. Deletion is completed within 30 days and is irreversible. Backups are purged within a further 35 days. GDPR and CCPA data subject requests are handled by the Privacy team; support creates a privacy ticket.
`,
  },
  {
    id: "free-guide",
    title: "Free Plan Guide",
    tiers: ["free"],
    body: `
## Free plan limits
The Free plan includes up to 3 active projects, 5 workspace members, 1 GB of file storage, and 100 automation runs per month. Integrations are limited to Slack notifications.

## Getting more capacity
When a Free workspace reaches a limit, the owner can archive old projects or upgrade to Pro. Pro removes the project limit and raises storage to 100 GB per workspace.

## Common Free plan questions
Free workspaces cannot use guest access, custom fields, or timeline views. These features are available on Pro and Enterprise.
`,
  },
  {
    id: "pro-guide",
    title: "Pro Plan Guide",
    tiers: ["pro"],
    body: `
## Pro features
Pro includes unlimited projects, 100 GB storage, custom fields, timeline and workload views, guest access, and 5,000 automation runs per month.

## Integrations on Pro
Pro workspaces can connect Slack, GitHub, GitLab, Google Drive, and Zapier from Settings > Integrations. Each integration is authorized by a workspace admin. If GitHub sync stops working, reconnecting the integration and re-granting repository access resolves most cases.

## Managing seats on Pro
Workspace owners manage seats from Settings > Members. Guests are free and do not consume seats, but guests cannot create projects.

## Automation limits
If a Pro workspace exceeds 5,000 automation runs in a month, automations pause until the next cycle. Owners can buy an automation pack of 5,000 extra runs for $20 per month.
`,
  },
  {
    id: "enterprise-guide",
    title: "Enterprise Plan Guide",
    tiers: ["enterprise"],
    body: `
## SSO and SAML setup
Enterprise workspaces support SAML 2.0 single sign-on with Okta, Azure AD (Entra ID), Google Workspace, and OneLogin. To set it up, an admin opens Admin Console > Security > SSO, downloads the Lumen SP metadata, creates an app in the identity provider, uploads the IdP metadata XML back into Lumen, and tests with a single user before enforcing SSO for everyone.

## SCIM provisioning
Enterprise supports SCIM 2.0 for automatic user provisioning and deprovisioning. Generate a SCIM token from Admin Console > Security > Provisioning. Tokens expire after 12 months.

## Audit logs and data residency
Enterprise admins can stream audit logs to a SIEM through the Audit API, with 1-year retention. Data residency in the EU or US is chosen at contract signing and cannot be changed without a migration project.

## Dedicated success team
Each Enterprise account has a named Customer Success Manager and an Account Manager. Contract, pricing, and renewal questions go to the Account Manager. Support can schedule a callback with either.
`,
  },
  {
    id: "support-scope",
    title: "Support Scope and Escalation",
    tiers: ["all"],
    body: `
## What support covers
Lumen support covers account access, billing, subscriptions, plan changes, refunds, service credits, Lumen product features, integrations with Lumen, and data export.

## Out of scope
Support does not provide legal, tax, or financial advice, does not troubleshoot third-party products beyond their Lumen integration, does not write custom code, and does not share information about other customers.

## When to escalate to a human
Escalate when the customer explicitly asks for a human, when policy does not clearly cover the request, when a request exceeds the agent's approval limits, after repeated failed verification, or when a system error prevents completing the request. Escalations create a ticket with a priority: urgent for security incidents or production outages, high for billing disputes, and normal otherwise.
`,
  },
];
