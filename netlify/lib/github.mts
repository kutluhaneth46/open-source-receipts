import { YEAR } from "./http.mts";

export type Line = {
  repo: string;
  number: number;
  title: string;
  url: string;
  mergedAt: string;
  mergedBy: string;
  mergedByBot: boolean;
  additions: number;
  deletions: number;
};

export type Fetched =
  | { state: "ok"; login: string; name: string | null; avatarUrl: string | null; lines: Line[]; skippedOwn: number; skippedSelf: number; truncated: boolean }
  | { state: "not_found" }
  | { state: "organization"; login: string }
  | { state: "rate_limited"; retryAfter: number }
  | { state: "error"; message: string };

const MAX_PAGES = 10;

const QUERY = `
query Receipt($login: String!, $q: String!, $own: String!, $after: String, $first: Boolean!) {
  repositoryOwner(login: $login) @include(if: $first) {
    __typename
    login
    avatarUrl(size: 160)
    ... on User { name }
    ... on Organization { name }
  }
  own: search(query: $own, type: ISSUE, first: 1) @include(if: $first) { issueCount }
  search(query: $q, type: ISSUE, first: 50, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        number
        title
        url
        mergedAt
        mergedBy { __typename login }
        repository { nameWithOwner owner { login } }
      }
    }
  }
}`;

async function call(token: string, variables: Record<string, unknown>) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      authorization: `bearer ${token}`,
      "content-type": "application/json",
      "user-agent": "open-source-receipts",
    },
    body: JSON.stringify({ query: QUERY, variables }),
  });
  const retryAfter = Number(res.headers.get("retry-after")) || 0;
  const reset = Number(res.headers.get("x-ratelimit-reset")) || 0;
  const remaining = res.headers.get("x-ratelimit-remaining");
  const wait = retryAfter || (reset ? Math.max(60, reset - Math.floor(Date.now() / 1000)) : 300);
  if (res.status === 429 || (res.status === 403 && (remaining === "0" || retryAfter))) {
    return { limited: wait } as const;
  }
  if (!res.ok) return { error: `GitHub answered ${res.status}` } as const;
  const body: any = await res.json();
  if (body.errors?.some((e: any) => e.type === "RATE_LIMITED")) return { limited: wait } as const;
  if (body.errors && !body.data) return { error: body.errors[0]?.message || "GitHub query failed" } as const;
  return { data: body.data } as const;
}

export async function fetchYear(login: string): Promise<Fetched> {
  const token = process.env.GITHUB_READ_TOKEN;
  if (!token) return { state: "error", message: "The GitHub reader is not configured." };

  const range = `merged:${YEAR}-01-01..${YEAR}-12-31`;
  const q = `author:${login} is:pr is:merged ${range} -user:${login}`;
  const own = `author:${login} is:pr is:merged ${range} user:${login}`;

  const lines: Line[] = [];
  let after: string | null = null;
  let owner: any = null;
  let skippedOwn = 0;
  let skippedSelf = 0;
  let truncated = false;

  for (let page = 0; page < MAX_PAGES; page++) {
    const first = page === 0;
    let out = await call(token, { login, q, own, after, first });
    // GitHub search occasionally times out on busy accounts; one retry usually clears it.
    if ("error" in out && /50[234]/.test(out.error!)) out = await call(token, { login, q, own, after, first });
    if ("limited" in out) return { state: "rate_limited", retryAfter: out.limited! };
    if ("error" in out) return { state: "error", message: out.error! };
    const data = out.data;

    if (first) {
      owner = data.repositoryOwner;
      if (!owner) return { state: "not_found" };
      if (owner.__typename === "Organization") return { state: "organization", login: owner.login };
      skippedOwn = data.own?.issueCount ?? 0;
    }

    for (const pr of data.search.nodes ?? []) {
      if (!pr || !pr.mergedAt || !pr.repository) continue;
      if (pr.repository.owner.login.toLowerCase() === owner.login.toLowerCase()) {
        skippedOwn++;
        continue;
      }
      const mergedBy = pr.mergedBy?.login ?? "ghost";
      if (mergedBy.toLowerCase() === owner.login.toLowerCase()) {
        skippedSelf++;
        continue;
      }
      lines.push({
        repo: pr.repository.nameWithOwner,
        number: pr.number,
        title: String(pr.title).slice(0, 240),
        url: pr.url,
        mergedAt: pr.mergedAt,
        mergedBy,
        mergedByBot: pr.mergedBy?.__typename === "Bot",
        additions: 0,
        deletions: 0,
      });
    }

    if (!data.search.pageInfo.hasNextPage) break;
    after = data.search.pageInfo.endCursor;
    if (page === MAX_PAGES - 1) truncated = true;
  }

  lines.sort((a, b) => a.mergedAt.localeCompare(b.mergedAt));
  return {
    state: "ok",
    login: owner.login,
    name: owner.name ?? null,
    avatarUrl: owner.avatarUrl ?? null,
    lines,
    skippedOwn,
    skippedSelf,
    truncated,
  };
}
