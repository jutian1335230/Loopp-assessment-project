import { createHash } from "node:crypto";
import { QdrantClient } from "@qdrant/js-client-rest";
import { config } from "../config";
import type { Tier } from "../types";
import type { Chunk } from "./chunker";

export interface ScoredChunk {
  chunk: Chunk;
  score: number;
}

export interface VectorStore {
  name: "qdrant" | "memory";
  upsert(chunks: Chunk[], vectors: number[][]): Promise<void>;
  search(vector: number[], opts: { limit: number; tier?: Tier }): Promise<ScoredChunk[]>;
  count(): Promise<number>;
}

const cosine = (a: number[], b: number[]) => {
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
};

const tierMatches = (chunk: Chunk, tier?: Tier) =>
  !tier || chunk.tiers.includes("all") || chunk.tiers.includes(tier);

class MemoryStore implements VectorStore {
  name = "memory" as const;
  private rows: { chunk: Chunk; vector: number[] }[] = [];

  async upsert(chunks: Chunk[], vectors: number[][]) {
    const byId = new Map(this.rows.map((r) => [r.chunk.id, r]));
    chunks.forEach((chunk, i) => byId.set(chunk.id, { chunk, vector: vectors[i] }));
    this.rows = [...byId.values()];
  }

  async search(vector: number[], { limit, tier }: { limit: number; tier?: Tier }) {
    return this.rows
      .filter((r) => tierMatches(r.chunk, tier))
      .map((r) => ({ chunk: r.chunk, score: cosine(vector, r.vector) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  async count() {
    return this.rows.length;
  }
}

// Qdrant point ids must be unsigned ints or UUIDs; derive a stable UUID from the chunk id.
const pointId = (id: string) => {
  const h = createHash("md5").update(id).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

class QdrantStore implements VectorStore {
  name = "qdrant" as const;
  private client = new QdrantClient({ url: config.qdrantUrl, apiKey: config.qdrantApiKey });

  constructor(
    private dimensions: number,
    private collection: string,
  ) {}

  async ensureCollection() {
    const { exists } = await this.client.collectionExists(this.collection);
    if (!exists) {
      await this.client.createCollection(this.collection, {
        vectors: { size: this.dimensions, distance: "Cosine" },
      });
      await this.client.createPayloadIndex(this.collection, {
        field_name: "tiers",
        field_schema: "keyword",
        wait: true,
      });
    }
  }

  async upsert(chunks: Chunk[], vectors: number[][]) {
    await this.ensureCollection();
    await this.client.upsert(this.collection, {
      wait: true,
      points: chunks.map((chunk, i) => ({
        id: pointId(chunk.id),
        vector: vectors[i],
        payload: { ...chunk },
      })),
    });
  }

  async search(vector: number[], { limit, tier }: { limit: number; tier?: Tier }) {
    const res = await this.client.query(this.collection, {
      query: vector,
      limit,
      with_payload: true,
      filter: tier ? { must: [{ key: "tiers", match: { any: ["all", tier] } }] } : undefined,
    });
    return res.points.map((p) => ({ chunk: p.payload as unknown as Chunk, score: p.score }));
  }

  async count() {
    try {
      const res = await this.client.count(this.collection, { exact: true });
      return res.count;
    } catch {
      return 0;
    }
  }
}

export function createVectorStore(
  dimensions: number,
  collection: string,
  forceMemory = false,
): VectorStore {
  return config.qdrantUrl && !forceMemory
    ? new QdrantStore(dimensions, collection)
    : new MemoryStore();
}
