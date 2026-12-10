import type { Config, Context } from "@netlify/functions";
import { cleanLogin, hashIp, json } from "../lib/http.mts";
import { loadReceipt, overLimit, saveStory, storiesToday } from "../lib/store.mts";
import { buildPrompt, enforceCitations, pinClosing, STORY_VERSION, writeStory } from "../lib/story.mts";

const STORIES_PER_HOUR = 6;
// Hard cap on model calls per day across all visitors, to keep the free credit budget safe.
const STORIES_PER_DAY = Number(process.env.RECEIPTS_DAILY_STORIES || 60);

export default async (req: Request, context: Context) => {
  const login = cleanLogin(context.params.login ?? new URL(req.url).pathname.split("/").pop());
  if (!login) return json({ state: "invalid" });
  const key = login.toLowerCase();

  try {
    const receipt = await loadReceipt(key);
    if (!receipt) return json({ state: "missing" });
    if (receipt.totalPrs === 0) return json({ state: "empty" });
    if (receipt.story) return json({ state: "ok", cached: true, story: receipt.story });

    if ((await storiesToday()) >= STORIES_PER_DAY) return json({ state: "unavailable", reason: "daily_limit" });
    const limit = await overLimit(hashIp(context.ip), "story", STORIES_PER_HOUR, 60);
    if (limit.limited) return json({ state: "rate_limited", retryAfter: limit.retryAfter });

    const { system, user } = buildPrompt(receipt.login, receipt.lines, {
      total: receipt.totalPrs,
      maintainers: receipt.maintainers,
    });
    const out = await writeStory(system, user);
    if (!out.ok) return json({ state: "unavailable", reason: out.reason });

    const story = pinClosing(enforceCitations(out.text, receipt.lines), receipt.lines);
    if (story.sentences.length === 0) return json({ state: "unavailable", reason: "no_cited_sentences", struck: story.struck });

    await saveStory(key, story, `${receipt.prHash}:${STORY_VERSION}`, out.model);
    return json({ state: "ok", cached: false, story: { ...story, model: out.model, at: new Date().toISOString() } });
  } catch (err) {
    console.error("story failed", err);
    return json({ state: "unavailable", reason: "server_error" });
  }
};

export const config: Config = { path: "/api/story/:login", method: "POST" };
