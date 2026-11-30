import OpenAI from "openai";
import { config } from "../config";

export interface EmbeddingResult {
  vectors: number[][];
  model: string;
  tokens: number;
}

export interface Embedder {
  provider: "openai" | "local";
  model: string;
  dimensions: number;
  embed(texts: string[]): Promise<EmbeddingResult>;
}

class OpenAIEmbedder implements Embedder {
  provider = "openai" as const;
  model = config.embeddingModel;
  dimensions = config.embeddingModel === "text-embedding-3-large" ? 3072 : 1536;
  private client = new OpenAI({
    apiKey: config.openaiKey,
    baseURL: config.openaiBaseUrl,
    timeout: 10_000,
    maxRetries: 2,
  });

  async embed(texts: string[]): Promise<EmbeddingResult> {
    const res = await this.client.embeddings.create({ model: this.model, input: texts });
    return {
      vectors: res.data.map((d) => d.embedding),
      model: this.model,
      tokens: res.usage?.total_tokens ?? 0,
    };
  }
}

// Offline fallback: signed feature hashing over stemmed unigrams + bigrams.
// It is lexical, not semantic, but it is deterministic, free, and good enough to
// keep the demo working without an API key.
const STOP = new Set(
  "a an and are as at be by can do does for from have how i if in is it my of on or our so that the this to was we what when where which who why will with you your me am im".split(
    " ",
  ),
);

const stem = (w: string) =>
  w
    .replace(/(ies)$/, "y")
    .replace(/(ing|ed|es|s)$/, "")
    .replace(/(.)\1$/, "$1");

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9$%\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);
}

function fnv1a(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

class LocalHashEmbedder implements Embedder {
  provider = "local" as const;
  model = "local-hash-1024";
  dimensions = 1024;

  async embed(texts: string[]): Promise<EmbeddingResult> {
    return { vectors: texts.map((t) => this.vector(t)), model: this.model, tokens: 0 };
  }

  private vector(text: string) {
    const v = new Array(this.dimensions).fill(0);
    const toks = tokenize(text);
    const feats = [...toks, ...toks.slice(1).map((t, i) => `${toks[i]}_${t}`)];
    for (const f of feats) {
      const h = fnv1a(f);
      const weight = f.includes("_") ? 0.5 : 1;
      v[h % this.dimensions] += (h & 0x80000000 ? -1 : 1) * weight;
    }
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  }
}

let embedder: Embedder | null = null;
export function getEmbedder(): Embedder {
  if (!embedder) {
    embedder =
      config.embeddingProvider === "openai" && config.openaiKey
        ? new OpenAIEmbedder()
        : new LocalHashEmbedder();
  }
  return embedder;
}
