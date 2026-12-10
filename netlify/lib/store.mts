import { getDatabase } from "@netlify/database";
import type { Line } from "./github.mts";
import { YEAR, sha } from "./http.mts";
import { STORY_VERSION } from "./story.mts";

let cached: ReturnType<typeof getDatabase> | null = null;
export function db() {
  if (!cached) cached = getDatabase();
  return cached;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());

export async function readCache<T>(key: string): Promise<T | null> {
  const rows = await db().sql<{ payload: T; fetched_at: Date }>`
    SELECT payload, fetched_at FROM github_cache
    WHERE cache_key = ${key} AND fetched_at > NOW() - INTERVAL '24 hours'`;
  return rows[0]?.payload ?? null;
}

export async function writeCache(key: string, payload: unknown) {
  await db().sql`
    INSERT INTO github_cache (cache_key, payload, fetched_at)
    VALUES (${key}, ${JSON.stringify(payload)}::jsonb, NOW())
    ON CONFLICT (cache_key) DO UPDATE SET payload = EXCLUDED.payload, fetched_at = NOW()`;
}

/** Records the event and reports whether the visitor is over the limit for this window. */
export async function overLimit(ipHash: string, action: string, max: number, minutes: number) {
  const rows = await db().sql<{ n: number; oldest: Date | null }>`
    SELECT COUNT(*)::int AS n, MIN(created_at) AS oldest FROM rate_events
    WHERE ip_hash = ${ipHash} AND action = ${action}
      AND created_at > NOW() - make_interval(mins => ${minutes})`;
  const { n, oldest } = rows[0];
  if (n >= max) {
    const freeAt = oldest ? new Date(oldest).getTime() + minutes * 60_000 : Date.now() + minutes * 60_000;
    return { limited: true, retryAfter: Math.max(30, Math.ceil((freeAt - Date.now()) / 1000)) };
  }
  await db().sql`INSERT INTO rate_events (ip_hash, action) VALUES (${ipHash}, ${action})`;
  if (Math.random() < 0.02) {
    await db().sql`DELETE FROM rate_events WHERE created_at < NOW() - INTERVAL '2 days'`;
  }
  return { limited: false, retryAfter: 0 };
}

export type Saved = {
  login: string;
  name: string | null;
  avatarUrl: string | null;
  lines: Line[];
  skippedOwn: number;
  skippedSelf: number;
  truncated: boolean;
};

export function prHash(lines: Line[]) {
  return sha(lines.map((l) => `${l.repo}#${l.number}`).sort().join("|"));
}

export async function saveReceipt(r: Saved) {
  const key = r.login.toLowerCase();
  const humans = new Set(r.lines.filter((l) => !l.mergedByBot && l.mergedBy !== "ghost").map((l) => l.mergedBy.toLowerCase()));
  const repos = new Set(r.lines.map((l) => l.repo.toLowerCase()));
  const owners = new Set(r.lines.map((l) => l.repo.split("/")[0].toLowerCase()));
  const first = r.lines[0]?.mergedAt ?? null;
  const last = r.lines[r.lines.length - 1]?.mergedAt ?? null;
  const hash = prHash(r.lines);

  const client = await db().pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO receipts (login_key, login, name, avatar_url, year, total_prs, maintainers, repos, owners,
         skipped_own, skipped_self, truncated, first_merged, last_merged, pr_hash, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW())
       ON CONFLICT (login_key) DO UPDATE SET
         login = EXCLUDED.login, name = EXCLUDED.name, avatar_url = EXCLUDED.avatar_url,
         total_prs = EXCLUDED.total_prs, maintainers = EXCLUDED.maintainers, repos = EXCLUDED.repos,
         owners = EXCLUDED.owners, skipped_own = EXCLUDED.skipped_own, skipped_self = EXCLUDED.skipped_self,
         truncated = EXCLUDED.truncated, first_merged = EXCLUDED.first_merged, last_merged = EXCLUDED.last_merged,
         pr_hash = EXCLUDED.pr_hash, updated_at = NOW()
       RETURNING serial`,
      [key, r.login, r.name, r.avatarUrl, YEAR, r.lines.length, humans.size, repos.size, owners.size,
       r.skippedOwn, r.skippedSelf, r.truncated, first, last, hash],
    );
    const serial = rows[0].serial;
    await client.query("DELETE FROM receipt_lines WHERE serial = $1", [serial]);
    for (let i = 0; i < r.lines.length; i += 100) {
      const chunk = r.lines.slice(i, i + 100);
      const values: unknown[] = [];
      const marks = chunk.map((l, j) => {
        const b = j * 10;
        values.push(serial, l.repo, l.number, l.title, l.url, l.mergedAt, l.mergedBy, l.mergedByBot, l.additions, l.deletions);
        return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10})`;
      });
      await client.query(
        `INSERT INTO receipt_lines (serial, repo, number, title, url, merged_at, merged_by, merged_by_bot, additions, deletions)
         VALUES ${marks.join(",")} ON CONFLICT DO NOTHING`,
        values,
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function loadReceipt(loginKey: string, countView = false) {
  const sql = db().sql;
  const rows = countView
    ? await sql<any>`UPDATE receipts SET views = views + 1 WHERE login_key = ${loginKey} RETURNING *`
    : await sql<any>`SELECT * FROM receipts WHERE login_key = ${loginKey}`;
  const r = rows[0];
  if (!r) return null;

  const lines = await sql<any>`
    SELECT repo, number, title, url, merged_at, merged_by, merged_by_bot, additions, deletions
    FROM receipt_lines WHERE serial = ${r.serial} ORDER BY merged_at ASC, repo, number`;

  // Upstream rank: where this receipt sits among every receipt with at least one accepted pull request.
  const ranks = await sql<any>`
    SELECT pr_rank, place, cohort FROM (
      SELECT serial,
             percent_rank() OVER (ORDER BY total_prs) AS pr_rank,
             rank() OVER (ORDER BY total_prs DESC) AS place,
             COUNT(*) OVER () AS cohort
      FROM receipts WHERE total_prs > 0
    ) ranked WHERE serial = ${r.serial}`;
  const rk = ranks[0];

  return {
    serial: Number(r.serial),
    login: r.login,
    name: r.name,
    avatarUrl: r.avatar_url,
    year: r.year,
    totalPrs: r.total_prs,
    maintainers: r.maintainers,
    repos: r.repos,
    owners: r.owners,
    skippedOwn: r.skipped_own,
    skippedSelf: r.skipped_self,
    truncated: r.truncated,
    firstMerged: iso(r.first_merged),
    lastMerged: iso(r.last_merged),
    printedAt: iso(r.printed_at),
    updatedAt: iso(r.updated_at),
    views: r.views,
    prHash: r.pr_hash,
    story: r.story && r.story_hash === `${r.pr_hash}:${STORY_VERSION}` ? { ...r.story, model: r.story_model, at: iso(r.story_at) } : null,
    rank: rk
      ? {
          // percent_rank() is 1 for the busiest receipt, so the share of receipts at or above this one is 1 - rank.
          topPercent: Math.max(1, Math.ceil((1 - Number(rk.pr_rank)) * 100)),
          place: Number(rk.place),
          cohort: Number(rk.cohort),
        }
      : null,
    lines: lines.map((l: any) => ({
      repo: l.repo,
      number: l.number,
      title: l.title,
      url: l.url,
      mergedAt: iso(l.merged_at),
      mergedBy: l.merged_by,
      mergedByBot: l.merged_by_bot,
      additions: l.additions,
      deletions: l.deletions,
    })),
  };
}

export function isFresh(updatedAt: string | Date) {
  return Date.now() - new Date(updatedAt).getTime() < DAY_MS;
}

export async function saveStory(loginKey: string, story: unknown, hash: string, model: string) {
  await db().sql`
    UPDATE receipts SET story = ${JSON.stringify(story)}::jsonb, story_hash = ${hash},
      story_model = ${model}, story_at = NOW()
    WHERE login_key = ${loginKey}`;
}

export async function storiesToday() {
  const rows = await db().sql<{ n: number }>`
    SELECT COUNT(*)::int AS n FROM receipts WHERE story_at > NOW() - INTERVAL '24 hours'`;
  return rows[0].n;
}

export async function wall() {
  const sql = db().sql;
  const maintainers = await sql<any>`
    SELECT l.merged_by AS login,
           COUNT(DISTINCT l.serial)::int AS contributors,
           COUNT(*)::int AS prs,
           COUNT(DISTINCT l.repo)::int AS repos,
           (ARRAY_AGG(l.repo ORDER BY l.merged_at DESC))[1] AS latest_repo
    FROM receipt_lines l
    WHERE l.merged_by_bot = FALSE AND l.merged_by <> 'ghost'
    GROUP BY l.merged_by
    ORDER BY contributors DESC, prs DESC, login ASC
    LIMIT 12`;
  const recent = await sql<any>`
    SELECT serial, login, total_prs, maintainers, updated_at
    FROM receipts WHERE total_prs > 0
    ORDER BY updated_at DESC LIMIT 8`;
  const totals = await sql<any>`
    SELECT (SELECT COUNT(*)::int FROM receipts) AS receipts,
           (SELECT COUNT(*)::int FROM receipt_lines) AS lines,
           (SELECT COUNT(DISTINCT merged_by)::int FROM receipt_lines WHERE merged_by_bot = FALSE) AS maintainers,
           (SELECT COUNT(DISTINCT repo)::int FROM receipt_lines) AS repos`;
  return {
    maintainers: maintainers.map((m: any) => ({
      login: m.login,
      contributors: m.contributors,
      prs: m.prs,
      repos: m.repos,
      latestRepo: m.latest_repo,
    })),
    recent: recent.map((r: any) => ({
      serial: Number(r.serial),
      login: r.login,
      totalPrs: r.total_prs,
      maintainers: r.maintainers,
      updatedAt: iso(r.updated_at),
    })),
    totals: totals[0],
  };
}
