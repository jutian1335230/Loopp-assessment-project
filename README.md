# Lumen Support — Customer Support AI Agent

A full-stack support agent for **Lumen**, a fictional project-management SaaS with Free / Pro / Enterprise tiers. It handles real-time **streaming chat** and **live voice** in one shared session, grounds every policy answer in a **vector-searched knowledge base**, and runs an **autonomous tool loop** (verify identity → subscription → contract → tier docs → action) with live progress, guardrails, graceful degradation and a built-in **observability drawer**.

- **Live demo:** https://loopp-assessment-project.vercel.app
- **Loom walkthrough:** _add link here_

---

## Quick start

```bash
npm install
cp .env.example .env.local      # optional — works with zero config
npm run dev                     # http://localhost:3000
```

With **no env vars** the app still runs end-to-end: a deterministic rule-based agent plus local hashed embeddings and an in-memory vector index. Add `OPENAI_API_KEY` for the LLM agent (default model `gpt-6-luna`, `reasoning_effort: none` so tool calling works on Chat Completions) and `text-embedding-3-small`; add `QDRANT_URL` for a real vector DB:

```bash
docker compose up -d qdrant     # QDRANT_URL=http://localhost:6333
npm run ingest                  # chunk + embed + upsert the KB (also happens lazily on first request)
```

Useful scripts:

| Script | What it does |
| --- | --- |
| `npm run smoke` | Runs 11 end-to-end scenarios against the agent (refund chain, past-due rejection, tool failure, injection, out-of-scope, chaos…) and prints steps, latency, tokens and cost |
| `npm run mock:llm` | Scripted OpenAI-compatible server on `:4010` to exercise the LLM loop without a key (`OPENAI_API_KEY=mock OPENAI_BASE_URL=http://localhost:4010/v1 EMBEDDING_PROVIDER=local`) |
| `npm run ingest` | Index the KB into Qdrant |

### Demo accounts (mock CRM)

| ID | Email | ZIP | Scenario |
| --- | --- | --- | --- |
| C-1001 | ava@northwind.io | 94107 | Pro, active, charged 6 days ago → refund succeeds |
| C-1002 | marcus@globex.com | 10001 | Enterprise → SSO guide, cancellation needs Account Manager |
| C-1003 | priya@initech.dev | 60601 | Free → nothing to refund, no SLA credits |
| C-1004 | diego@umbrella.co | 73301 | Pro, **past due** → refund/upgrade blocked by policy |
| C-1005 | sam@flaky.dev | 02139 | Contract API **always fails** → retry, then escalation |

Try: *"I'd like a refund for my last charge"* → *"ava@northwind.io, 94107"* → *"yes"*. Toggle **⚡ Chaos** in the header to inject a 429, LLM timeouts or a tool failure.

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js React UI<br/>chat + voice + drawer]
    STT[Web Speech API<br/>STT + interim transcripts]
    TTS[speechSynthesis<br/>sentence-streamed TTS]
    WF[Web Audio Analyser<br/>waveform]
  end
  UI -- POST /api/chat --> R[Route handler<br/>SSE stream]
  R --> O[Orchestrator<br/>state machine]
  O --> G1[Input guardrails<br/>injection / PII]
  O --> A{LLM available?}
  A -- yes --> L[OpenAI tool-calling loop<br/>retry + backoff + idle timeout]
  A -- no / failed --> F[Rule-based agent]
  L & F --> T[Tool runner<br/>timeout + retry + spans]
  T --> V[verify_identity]
  T --> S[get_subscription]
  T --> C[get_contract_status]
  T --> K[search_knowledge_base]
  T --> X[execute_action]
  T --> E[escalate_to_human]
  K --> Q[(Qdrant / in-memory<br/>vector index)]
  O --> G2[Output guardrails<br/>confidence + grounding verifier]
  R -- step / token / span / done events --> UI
```

**One Next.js 16 app** (App Router, TypeScript, Tailwind v4). The backend is Node route handlers, so the whole thing deploys as one unit to Vercel (or any Node host).

```
src/
  app/api/chat/route.ts      SSE endpoint (POST, abortable)
  app/api/health/route.ts    which LLM / vector store / embedder is active
  lib/agent/orchestrator.ts  turn state machine, system prompt, LLM loop, output guardrails
  lib/agent/fallback.ts      deterministic agent (no key / LLM outage)
  lib/agent/llm.ts           streaming chat w/ tool-call accumulation, retries, idle timeout, chaos
  lib/agent/guardrails.ts    injection + PII screen, numeric grounding, LLM-judge verifier
  lib/agent/toolRunner.ts    per-tool timeout + retry, live step events, trace spans
  lib/agent/session.ts       HMAC-signed stateless session token
  lib/agent/trace.ts         spans / steps / guardrail records → SSE
  lib/rag/*                  chunker, embeddings (OpenAI | local), vector store (Qdrant | memory), retriever
  lib/tools/*                tool schemas (zod → JSON Schema), mock CRM, policy-checked actions
  lib/kb/policies.ts         11 support policy docs with tier metadata
  hooks/useAgentChat.ts      SSE client, session memory, interruption
  hooks/useVoice.ts          STT, streaming TTS, barge-in, echo filter
  components/*               chat, step timeline, waveform, observability drawer
```

### Streaming protocol (SSE)

`POST /api/chat` returns `text/event-stream` with typed events (`src/lib/types.ts`):

| Event | Purpose |
| --- | --- |
| `meta` | turn id, mode (`llm` / `fallback`), model |
| `step` | live step status: `running → retry → done / error` with detail + duration |
| `token` | answer deltas |
| `span` | trace span (LLM call with prompt + tokens + cost, tool call with I/O, retrieval, guardrail) |
| `notice` | degraded-mode / retry banners |
| `escalation` | ticket created |
| `replace` | guardrail swapped the streamed draft (failed grounding, out of scope, fallback regeneration) |
| `citations` | policy chunks used |
| `done` | final content, new signed session token, public session state, full `TurnTrace` |

I picked SSE over WebSockets because the traffic is request/response with server push. SSE works over plain HTTP on serverless, and cancelling is just aborting the `fetch`. That abort is what voice barge-in uses to stop the agent loop on the server (`req.signal` → `AbortController` passed through the LLM and tool calls).

### Multi-step orchestration

A **custom state machine** instead of LangGraph/Mastra: the graph is small, and owning it keeps every transition traceable and testable.

1. **Screen input** (guardrail step).
2. **Agent loop** (max `MAX_AGENT_ITERATIONS`): the LLM streams tokens and/or tool calls, and tool calls run **sequentially**, because later tools depend on state that earlier ones set.
3. **Output guardrails** (below), then citations, trace, and a signed session token.

The tool chain is **enforced in code, not just in the prompt**:

- `get_subscription`, `get_contract_status` and `execute_action` throw unless `verify_identity` succeeded in this session.
- `execute_action` refuses unless subscription **and** contract were checked this session, and returns `awaiting_confirmation` unless `confirmed_by_user=true`.
- Actions are evaluated against the **same policy rules as the KB**: Pro refunds ≤ $500 and ≤ 14 days, past-due accounts blocked, Enterprise > $2,000 needs the Account Manager, and so on. They return `completed | rejected | needs_escalation`, and the model must escalate on `needs_escalation`.
- `search_knowledge_base` automatically filters to the verified customer's tier ("pull tier-specific docs").
- 3 failed verifications lock the session and route to Trust & Safety.

### RAG and grounding

**Knowledge base:** 11 policy docs (refunds, billing, cancellation, plan changes, SLA/support, security, data retention, Free/Pro/Enterprise guides, support scope).

**Chunking choices**

- **Split on `##` sections first.** Support policies are written as self-contained sections ("Pro plan refunds"), so the section is the natural retrieval unit. Fixed-size windows would cut rules like "within 14 days… up to $500" in half.
- **Size cap ~900 chars (~200 tokens)** with **one-sentence overlap**, only for long sections. Most sections become exactly one chunk (42 chunks total). Small chunks keep the prompt tight and the citations precise.
- **Breadcrumb prefix in the embedded text** (`Refund Policy > Pro plan refunds\n…`) so the vector carries the doc and section context. The prompt and the UI get the clean body.
- **Tier metadata per chunk.** Docs declare tiers, and a section can narrow them with `<!-- tiers: pro -->`. The metadata is stored as a Qdrant keyword payload index and filtered at query time (`tiers ∈ {all, customerTier}`), so an Enterprise customer never gets the Pro refund rule.
- Sentence splitting only breaks on punctuation followed by a capital letter, so "SAML 2.0" survives.

**Vector store:** Qdrant via `@qdrant/js-client-rest` (cosine distance, payload index on `tiers`). The collection name includes the embedding model, so switching providers never mixes vector spaces. If Qdrant is unreachable, the retriever logs it and **falls back to an in-memory index**. `/api/health` reports which one is active.

**Embeddings:** `text-embedding-3-small` when a key is set. Otherwise a deterministic **local hashed bag-of-words** embedder (stemmed unigrams + bigrams, 1024 dims), so the demo works offline. Each provider has its **own calibrated thresholds**, because cosine scales differ a lot between the two.

**Confidence and escalation (layered)**

1. **Retrieval confidence:** the top cosine score is compared with thresholds and labelled `high` (≥ answer threshold), `low` (≥ floor) or `none`. The label goes back to the model inside the tool result, with instructions: `none` → don't answer, escalate; `low` → only state what the snippets say and offer a human.
2. **Hard out-of-scope gate (code):** if the best confidence is `none` and no account tools ran, a long answer is replaced with a polite decline.
3. **Secondary verification:** whenever evidence exists or the answer is long, it's checked by
   - a **deterministic numeric check**: every number, dollar amount and percentage in the answer must appear in the retrieved chunks, tool outputs, or the conversation. This catches the most damaging hallucinations at zero cost.
   - an **LLM-as-judge** (`OPENAI_VERIFIER_MODEL`, JSON mode) scoring support 0–1. The answer must pass both (score ≥ 0.6). If the verifier itself fails, it degrades to the numeric check only.
   - On failure: a ticket is created and the streamed draft is **replaced** (`replace` event, with a badge in the UI).
4. **Input guardrails:** prompt-injection patterns are blocked before any LLM call, and card-like numbers are redacted before they reach the model.

### Voice

- **STT:** Web Speech API, continuous with interim results. Interim text renders as a live dashed transcript bubble, and final utterances go through the **same `/api/chat` pipeline** with `channel: "voice"`. Voice changes the system prompt to 1–3 spoken sentences with no markdown.
- **TTS:** tokens are buffered and **spoken sentence by sentence as they stream**, so audio starts before the reply finishes. This also avoids Chrome's long-utterance cutoff.
- **Waveform:** a `getUserMedia` stream (echo cancellation on) → `AnalyserNode` → canvas bars while listening. Browser TTS output can't be tapped, so speaking shows a synthetic violet wave and thinking shows an amber shimmer.
- **Interruption (barge-in):** while the agent is thinking or speaking, user speech of ≥ 2 words immediately cancels TTS, **aborts the in-flight fetch** (which cancels the server-side loop), and marks the reply "Interrupted". The new utterance is sent with history that includes the partial reply tagged `[interrupted by customer]`, so the model knows what was heard. An **echo filter** ignores interim transcripts that mostly repeat what the agent is currently saying (speaker bleed). There's also a manual ✋ Interrupt button.
- **Shared memory:** chat and voice use one message list and one signed session token. You can verify by voice and then continue in chat, or the other way round.

### Resilience

| Failure | Behaviour |
| --- | --- |
| LLM 429 / 5xx / connection error | Exponential backoff with jitter (`LLM_MAX_RETRIES`). Each retry shows as a ↻ step and a warning banner |
| LLM silent for `LLM_TIMEOUT_MS` | **Idle** timeout (not just connect), then retry |
| LLM still down after retries | Turn re-runs in the **rule-based agent** with the same tools and session. If tokens were already streamed, the draft is replaced rather than duplicated |
| Tool timeout / transient error | `TOOL_TIMEOUT_MS` per call, 1 automatic retry. The model gets a structured error and is told to explain and offer escalation |
| Persistent tool failure | Agent says it can't complete the request safely and opens a high-priority ticket |
| Qdrant down | In-memory index fallback |
| Client disconnect / barge-in | Server loop aborted through `AbortSignal` |
| Loop runaway | Iteration cap, then escalation |

The **⚡ Chaos** menu injects `rate_limit` (first call 429s, then recovers), `llm_timeout` (all calls time out, forcing fallback) and `tool_failure` (subscription API fails once, then the retry succeeds). `TOOL_FAILURE_RATE` adds random failures.

### Session and state

The server is **stateless**. Session state (verified customer, which checks ran, actions taken, failed attempts) travels as an **HMAC-SHA256-signed token** that the client stores in `localStorage` with the transcript. This survives serverless cold starts and multiple instances, and the client can't forge "verified". The conversation history (last 12 messages) is sent with each turn.

### Observability drawer

Per turn: total latency, **TTFT**, prompt/completion tokens, **estimated cost** (per-model price table, overridable via env, embedding cost included), retrieval top score vs threshold and confidence, a **span waterfall** (LLM / tool / retrieval / guardrail, retries marked `#2`), and expandable **prompt traces**, i.e. the exact messages sent to the model plus tool inputs and outputs. Session totals sit at the top. Spans stream in live during the turn.

---

## Key trade-offs

- **Browser speech APIs vs OpenAI Realtime / Deepgram + ElevenLabs.** They're free, need no keys, add no audio-streaming infra, and voice reuses the exact text pipeline, guardrails and tools. The costs: robotic voices, STT only in Chromium and Safari, and barge-in relies on echo cancellation plus the echo filter (headphones work best). For production I'd swap in a realtime speech API behind the same `useVoice` interface.
- **Streaming first, verifying after.** Tokens stream immediately for low TTFT, and grounding verification runs once the draft is complete. If it fails, the UI replaces the text. In voice, the wrong sentence may already have been spoken before the correction plays. The alternatives are buffering (hurts latency) or verifying per sentence (more cost).
- **Custom state machine vs LangGraph.** Less framework, explicit gating, easy tracing. It doesn't provide durable checkpoints or human-in-the-loop resume; at a larger scale LangGraph's persistence would be worth it.
- **Stateless signed session vs Redis.** No infra, horizontally scalable. The downsides: the token grows with state, history is client-supplied (fine for context, but authorization decisions only use the signed state), and there's no server-side revocation.
- **Section-level chunking.** Ideal for short, structured policy docs. Long unstructured manuals would need recursive splitting and probably hybrid BM25 + vector search with a reranker.
- **Numeric check + LLM judge.** The numeric check is cheap and catches invented amounts and timelines, but it can't catch a wrong *qualitative* claim; that's the judge's job, at the cost of one extra small LLM call per grounded turn.
- **Rule-based fallback.** Keeps the product usable during an LLM outage, and lets reviewers run the app with no key. In fallback mode an explicit request ("refund my last charge") counts as confirmation, whereas the LLM agent asks first.

## Deployment

**Vercel** (recommended): import the repo and set `OPENAI_API_KEY`, `SESSION_SECRET`, and optionally `QDRANT_URL` / `QDRANT_API_KEY` (Qdrant Cloud free tier). Run `npm run ingest` once locally against the cloud cluster, or let the first request index lazily. `/api/chat` sets `maxDuration = 60` for long tool chains.

Any Node host also works: `npm run build && npm start`.
