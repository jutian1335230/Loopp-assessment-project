// Scripted OpenAI-compatible /v1/chat/completions server for exercising the LLM
// agent loop (streamed tool-call deltas, parallel calls, verifier JSON mode)
// without an API key.
// Usage: npm run mock:llm, then OPENAI_API_KEY=mock OPENAI_BASE_URL=http://localhost:4010/v1 EMBEDDING_PROVIDER=local

import { createServer } from "node:http";

type Msg = { role: string; content?: string | null; tool_calls?: { function: { name: string } }[] };

const PORT = Number(process.env.MOCK_PORT ?? 4010);

function plan(messages: Msg[]) {
  const tools = messages.filter((m) => m.role === "assistant" && m.tool_calls).flatMap((m) => m.tool_calls!.map((c) => c.function.name));
  const user = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
  const email = user.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0];
  const zip = user.match(/\b\d{5}\b/)?.[0];
  if (/lasagna|capital of/i.test(user)) return { text: "I can only help with Lumen account and product questions." };
  if (email && zip && !tools.includes("verify_identity"))
    return { calls: [["verify_identity", { identifier: email, zip_code: zip }]] };
  if (tools.includes("verify_identity") && !tools.includes("get_subscription"))
    return { calls: [["get_subscription", {}], ["get_contract_status", {}]] };
  if (!tools.includes("search_knowledge_base"))
    return { calls: [["search_knowledge_base", { query: user, tier_specific: true }]] };
  if (/hallucinate/i.test(user))
    return { text: "Pro customers can get a refund within 90 days, and we'll add a $250 bonus credit." };
  return { text: "Pro customers can request a **full refund** within **14 days** of the charge. Would you like me to issue it?" };
}

const chunk = (delta: object, extra: object = {}) =>
  `data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 0, model: "mock", choices: [{ index: 0, delta, finish_reason: null }], ...extra })}\n\n`;

createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const json = JSON.parse(body || "{}");
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const write = async (s: string) => {
    res.write(s);
    await new Promise((r) => setTimeout(r, 15));
  };

  if (json.response_format?.type === "json_object") {
    const answer = json.messages.at(-1).content as string;
    const ok = !/90 days|bonus/.test(answer);
    await write(chunk({ role: "assistant", content: JSON.stringify({ supported: ok, score: ok ? 0.92 : 0.1, issues: ok ? [] : ["90-day window not in evidence"] }) }));
  } else {
    const p = plan(json.messages);
    if (p.text) {
      for (const piece of p.text.match(/.{1,6}/g)!) await write(chunk({ content: piece }));
    } else {
      for (const [i, [name, args]] of (p.calls as [string, object][]).entries()) {
        const argStr = JSON.stringify(args);
        await write(chunk({ tool_calls: [{ index: i, id: `call_${i}_${name}`, type: "function", function: { name, arguments: "" } }] }));
        for (const piece of argStr.match(/.{1,8}/g) ?? ["{}"]) await write(chunk({ tool_calls: [{ index: i, function: { arguments: piece } }] }));
      }
    }
  }
  await write(`data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 0, model: "mock", choices: [], usage: { prompt_tokens: 812, completion_tokens: 37, total_tokens: 849 } })}\n\n`);
  res.end("data: [DONE]\n\n");
}).listen(PORT, () => console.log(`mock OpenAI listening on http://localhost:${PORT}/v1`));
