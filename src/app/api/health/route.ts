import { connection } from "next/server";
import { config, llmEnabled } from "@/lib/config";
import { describeBackends, getStore } from "@/lib/rag/retriever";

export async function GET() {
  await connection();
  let indexError: string | null = null;
  try {
    await getStore();
  } catch (err) {
    indexError = (err as Error).message;
  }
  return Response.json({
    llm: llmEnabled() ? { enabled: true, model: config.model } : { enabled: false, model: "rule-based" },
    ...describeBackends(),
    indexError,
  });
}
