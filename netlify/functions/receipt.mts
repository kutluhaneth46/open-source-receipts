import type { Config, Context } from "@netlify/functions";
import { fetchYear, type Fetched } from "../lib/github.mts";
import { cleanLogin, hashIp, json, YEAR } from "../lib/http.mts";
import { isFresh, loadReceipt, overLimit, readCache, saveReceipt, writeCache } from "../lib/store.mts";

const PRINTS_PER_HOUR = 12;

export default async (req: Request, context: Context) => {
  const login = cleanLogin(context.params.login ?? new URL(req.url).pathname.split("/").pop());
  // 200 on purpose: every honest state travels in the body, so the browser logs no failed request.
  if (!login) return json({ state: "invalid", message: "That is not a valid GitHub username." });
  const key = login.toLowerCase();
  const view = new URL(req.url).searchParams.get("view") === "1";

  try {
    const stored = await loadReceipt(key, view);
    if (stored && isFresh(stored.updatedAt)) return json({ state: "ok", source: "database", receipt: stored });

    const cacheKey = `year:${YEAR}:${key}`;
    let fetched = await readCache<Fetched>(cacheKey);
    let source = "cache";

    if (!fetched) {
      const limit = await overLimit(hashIp(context.ip), "print", PRINTS_PER_HOUR, 60);
      if (limit.limited) {
        if (stored) return json({ state: "ok", source: "database", stale: true, receipt: stored });
        return json({ state: "rate_limited", scope: "visitor", retryAfter: limit.retryAfter });
      }
      fetched = await fetchYear(login);
      source = "github";
      if (fetched.state === "ok" || fetched.state === "not_found" || fetched.state === "organization") {
        await writeCache(cacheKey, fetched);
      }
    }

    switch (fetched.state) {
      case "ok": {
        await saveReceipt(fetched);
        const receipt = await loadReceipt(key, view);
        return json({ state: "ok", source, receipt });
      }
      case "not_found":
        // 200 on purpose: a missing GitHub user is a normal answer, not a missing route.
        return json({ state: "not_found", login });
      case "organization":
        return json({ state: "organization", login: fetched.login });
      case "rate_limited":
        if (stored) return json({ state: "ok", source: "database", stale: true, receipt: stored });
        return json({ state: "rate_limited", scope: "github", retryAfter: fetched.retryAfter });
      default:
        if (stored) return json({ state: "ok", source: "database", stale: true, receipt: stored });
        return json({ state: "error", message: fetched.message });
    }
  } catch (err) {
    console.error("receipt failed", err);
    return json({ state: "error", message: "The printer jammed. Try again in a moment." });
  }
};

export const config: Config = { path: "/api/receipt/:login", method: "GET" };
