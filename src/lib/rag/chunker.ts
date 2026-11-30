import type { PolicyDoc } from "../kb/policies";
import type { Tier } from "../types";

export interface Chunk {
  id: string;
  docId: string;
  title: string;
  section: string;
  tiers: (Tier | "all")[];
  /** Text that gets embedded: breadcrumb + body, so the vector carries its context. */
  text: string;
  /** Body only, used for display and as LLM context. */
  body: string;
}

// ~180-220 tokens. Policy sections are short and self-contained, so most of them
// become exactly one chunk; only long sections get split.
const MAX_CHARS = 900;
const OVERLAP_SENTENCES = 1;

const TIER_MARKER = /<!--\s*tiers:\s*([a-z,\s]+)-->/i;

export function chunkDoc(doc: PolicyDoc): Chunk[] {
  const chunks: Chunk[] = [];
  const sections = doc.body.split(/^##\s+/m).filter((s) => s.trim());

  for (const raw of sections) {
    const newline = raw.indexOf("\n");
    const section = raw.slice(0, newline).trim();
    let content = raw.slice(newline + 1).trim();

    let tiers = doc.tiers;
    const marker = content.match(TIER_MARKER);
    if (marker) {
      tiers = marker[1].split(",").map((t) => t.trim()) as Tier[];
      content = content.replace(TIER_MARKER, "").trim();
    }

    const pieces = splitBySentences(content);
    pieces.forEach((body, i) => {
      const breadcrumb = `${doc.title} > ${section}`;
      chunks.push({
        id: `${doc.id}#${slug(section)}${pieces.length > 1 ? `-${i}` : ""}`,
        docId: doc.id,
        title: doc.title,
        section,
        tiers,
        text: `${breadcrumb}\n${body}`,
        body,
      });
    });
  }
  return chunks;
}

// Split on terminal punctuation followed by a capital, so "SAML 2.0" or "Settings > Billing." survive.
export const splitSentences = (text: string) =>
  text
    .split(/(?<=[.!?])\s+(?=[A-Z"(])/)
    .map((s) => s.trim())
    .filter(Boolean);

function splitBySentences(text: string): string[] {
  if (text.length <= MAX_CHARS) return [text];
  const sentences = splitSentences(text);
  const out: string[] = [];
  let current: string[] = [];
  for (const s of sentences) {
    if (current.join(" ").length + s.length > MAX_CHARS && current.length) {
      out.push(current.join(" "));
      current = current.slice(-OVERLAP_SENTENCES);
    }
    current.push(s);
  }
  if (current.length) out.push(current.join(" "));
  return out;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
