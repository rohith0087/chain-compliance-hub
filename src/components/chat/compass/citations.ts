import type { ChatSource } from "./types";

// "[3]" markers the model writes become markdown links to "#cite-3", which
// CitedMarkdown renders as citation chips. A marker whose number is not a
// known source is dropped, so a hallucinated citation never shows. A real
// markdown link ("[3](https://…)") is left alone.
const MARKER = /\[(\d{1,2})\](?!\()/g;

// The chip sits right against the word it supports, like a footnote mark.
const MARKER_WITH_SPACE = /[ \t]?\[(\d{1,2})\](?!\()/g;

export function linkifyCitations(text: string, sources: ChatSource[] | undefined): string {
  if (!text) return text;
  const known = new Set((sources ?? []).map((s) => s.n));
  return text
    .replace(MARKER_WITH_SPACE, (_m, num: string) => (known.has(Number(num)) ? `[${num}](#cite-${num})` : ""))
    // Tidy a space left before punctuation by a dropped marker.
    .replace(/ +([.,;:!?])/g, "$1");
}

/** Sources the text actually cites, in the order they first appear. */
export function citedSources(text: string, sources: ChatSource[] | undefined): ChatSource[] {
  if (!text || !sources?.length) return [];
  const byN = new Map(sources.map((s) => [s.n, s]));
  const seen = new Set<number>();
  const out: ChatSource[] = [];
  for (const m of text.matchAll(MARKER)) {
    const n = Number(m[1]);
    const src = byN.get(n);
    if (src && !seen.has(n)) {
      seen.add(n);
      out.push(src);
    }
  }
  return out;
}

/** Strip citation markers, e.g. for text-to-speech or a plain copy. */
export function stripCitations(text: string): string {
  return text.replace(MARKER, "").replace(/ +([.,;:!?])/g, "$1");
}

/** "Acme Mills" -> "Acme Mills'", "Kerry" -> "Kerry's". */
export function possessive(name: string): string {
  return /s$/i.test(name.trim()) ? `${name}'` : `${name}'s`;
}
