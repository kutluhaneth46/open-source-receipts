import type { Line } from "./github.mts";

export const STORY_MODEL = "gemini-3.1-flash-lite";
// Bump when the prompt changes so saved stories are rewritten once.
export const STORY_VERSION = "v4";
const MAX_LINES_IN_PROMPT = 40;
const MAX_SENTENCES = 6;

export type Sentence = { text: string; cites: string[] };
export type Story = { sentences: Sentence[]; struck: number };

export const keyOf = (l: Pick<Line, "repo" | "number">) => `${l.repo}#${l.number}`;

/** Picks a spread of lines for the prompt: every repo at least once, then the rest by date. */
export function pickLines(lines: Line[]): Line[] {
  if (lines.length <= MAX_LINES_IN_PROMPT) return lines;
  const seen = new Set<string>();
  const firsts: Line[] = [];
  const rest: Line[] = [];
  for (const l of lines) {
    if (seen.has(l.repo)) rest.push(l);
    else {
      seen.add(l.repo);
      firsts.push(l);
    }
  }
  // Always keep the newest merges so the closing sentence is about the real end of the year.
  const latest = lines.slice(-4);
  const keep = new Set(latest);
  const pool = rest.filter((l) => !keep.has(l));
  const room = Math.max(0, MAX_LINES_IN_PROMPT - latest.length - firsts.filter((l) => !keep.has(l)).length);
  const step = Math.max(1, Math.ceil(pool.length / Math.max(1, room)));
  const sampled = pool.filter((_, i) => i % step === 0).slice(0, room);
  const out = [...new Set([...firsts.filter((l) => !keep.has(l)).slice(0, MAX_LINES_IN_PROMPT - latest.length), ...sampled, ...latest])];
  return out.sort((a, b) => a.mergedAt.localeCompare(b.mergedAt));
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function buildPrompt(login: string, lines: Line[], totals: { total: number; maintainers: number }) {
  const picked = pickLines(lines);
  const ledger = picked
    .map((l) => {
      const d = new Date(l.mergedAt);
      return `[${keyOf(l)}] ${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}, merged by ${l.mergedBy}: ${l.title}`;
    })
    .join("\n");
  const byMaintainer = new Map<string, number>();
  for (const l of lines) byMaintainer.set(l.mergedBy, (byMaintainer.get(l.mergedBy) ?? 0) + 1);
  const top = [...byMaintainer.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([m, n]) => `${m} merged ${n}`)
    .join(", ");
  const system = [
    "You narrate the short story printed under an open source receipt: a year of pull requests that other projects accepted.",
    "Use only facts from the ledger and the counts given. Never invent projects, people, numbers or outcomes.",
    `Write ${MAX_SENTENCES - 2} to ${MAX_SENTENCES} sentences in plain, warm English, second person, in time order from the earliest month to the latest.`,
    "Open with the month and project where the year upstream began. Then follow the projects and maintainers that took the most work. Close with the latest merge.",
    "Name each month. Name the maintainer simply, for example \"jamshale merged it\" or \"mattsse took it into alloy\". Describe what the change did in everyday words, not by repeating the title.",
    "Every sentence must end with one or more citations copied exactly from the ledger in square brackets, placed before the full stop.",
    "Example: In March you taught the cache to forget deleted keys, and jamshale merged it [owner/repo#123].",
    "No hype, no emojis, no dashes, no lists, no headings, no quotation marks.",
  ].join(" ");
  const user = `GitHub user: ${login}\nPull requests merged into other people's repositories in 2026: ${totals.total}, by ${totals.maintainers} maintainers.\nMost merges: ${top}.\nLedger, oldest first:\n${ledger}`;
  return { system, user };
}

/**
 * Enforces the one rule of the story: a sentence without a valid citation is struck.
 * Citations that do not match a stored line are removed; a sentence survives only
 * if at least one of its citations points at a real line on this receipt.
 */
export function enforceCitations(raw: string, lines: Pick<Line, "repo" | "number">[]): Story {
  const valid = new Map(lines.map((l) => [keyOf(l).toLowerCase(), keyOf(l)]));
  const text = raw
    .replace(/\r/g, "")
    .replace(/^\s*[-*#>]+\s*/gm, "")
    // move citations that follow the full stop to sit before it
    .replace(/([.!?])\s*((?:\[[^\[\]\n]+\]\s*)+)/g, " $2$1 ")
    .replace(/\s+/g, " ")
    .trim();

  const parts = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [];
  const sentences: Sentence[] = [];
  let struck = 0;

  for (const part of parts) {
    const piece = part.trim();
    if (!piece) continue;
    const cites: string[] = [];
    const body = piece.replace(/\[([^\[\]]+)\]/g, (_m, inner: string) => {
      for (const ref of inner.split(/[,;]\s*|\s+and\s+/)) {
        const hit = valid.get(ref.trim().replace(/^@/, "").toLowerCase());
        if (hit && !cites.includes(hit)) cites.push(hit);
      }
      return "";
    });
    const clean = body.replace(/\s+([.!?,])/g, "$1").replace(/\s{2,}/g, " ").trim();
    if (cites.length === 0 || clean.replace(/[.!?]/g, "").trim().length < 8) {
      struck++;
      continue;
    }
    sentences.push({ text: clean, cites });
  }

  return { sentences: sentences.slice(0, MAX_SENTENCES), struck: struck + Math.max(0, sentences.length - MAX_SENTENCES) };
}

export type GatewayResult = { ok: true; text: string; model: string } | { ok: false; reason: string };

/** Calls Gemini through Netlify AI Gateway, which injects GEMINI_API_KEY and GOOGLE_GEMINI_BASE_URL. */
export async function writeStory(system: string, user: string): Promise<GatewayResult> {
  const key = process.env.GEMINI_API_KEY;
  const base = process.env.GOOGLE_GEMINI_BASE_URL;
  if (!key || !base) return { ok: false, reason: "gateway_missing" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/v1beta/models/${STORY_MODEL}:generateContent`, {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { maxOutputTokens: 900, temperature: 0.7 },
      }),
    });
    if (res.status === 429) return { ok: false, reason: "gateway_busy" };
    if (!res.ok) return { ok: false, reason: `gateway_${res.status}` };
    const body: any = await res.json();
    const text = (body.candidates?.[0]?.content?.parts ?? [])
      .filter((p: any) => typeof p.text === "string" && !p.thought)
      .map((p: any) => p.text)
      .join("");
    if (!text.trim()) return { ok: false, reason: "gateway_empty" };
    return { ok: true, text, model: STORY_MODEL };
  } catch (err: any) {
    return { ok: false, reason: err?.name === "AbortError" ? "gateway_timeout" : "gateway_error" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pins the ending: the last sentence must cite the newest merge on the receipt.
 * If the model's last sentence does not, earlier sentences that announce an ending
 * ("Finally, ...") and do not cite the newest merge are removed, and a closing
 * sentence written here from the stored line is appended. No extra model call.
 */
export function pinClosing(story: Story, lines: Line[]): Story {
  if (!lines.length) return story;
  const newest = [...lines].sort((a, b) => a.mergedAt.localeCompare(b.mergedAt)).at(-1)!;
  const key = keyOf(newest);
  const citesNewest = (s: Sentence) => s.cites.some((c) => c.toLowerCase() === key.toLowerCase());
  const last = story.sentences.at(-1);
  if (last && citesNewest(last)) return story;

  const ending = /^(finally|lastly|ultimately|eventually|to close|in the end|by (january|february|march|april|may|june|july|august|september|october|november|december)\b|the year (closed|ended))/i;
  let struck = story.struck;
  const kept = story.sentences.filter((s) => {
    if (ending.test(s.text.trim()) && !citesNewest(s)) {
      struck++;
      return false;
    }
    return true;
  });
  const d = new Date(newest.mergedAt);
  const month = MONTH_NAMES[d.getUTCMonth()];
  const who = newest.mergedByBot ? `the ${newest.mergedBy} bot` : newest.mergedBy;
  const repoName = newest.repo.split("/")[1] ?? newest.repo;
  const closing: Sentence = {
    text: `Finally, on ${month} ${d.getUTCDate()}, ${who} merged ${repoName} #${newest.number}, your latest accepted pull request of ${d.getUTCFullYear()}.`,
    cites: [key],
  };
  const room = Math.max(0, MAX_SENTENCES - 1);
  const trimmed = kept.length > room ? kept.slice(0, room) : kept;
  return { sentences: [...trimmed, closing], struck };
}
