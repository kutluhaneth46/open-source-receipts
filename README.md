# Open Source Receipts

**Your 2026 open source year, printed as a receipt and signed by the maintainers who merged it.**

Type a GitHub username. The printer reads every pull request that person authored and that was merged in 2026 into a repository they do not own, by someone other than them. Each merge becomes one line on a thermal receipt, stamped `MERGED ✓ @maintainer`, and the receipt closes with `TOTAL ACCEPTED: N PRs · M maintainers`.

Built for Netlify Unwrapped 2026, Week 2 (year in review), on **Netlify Database** and **Netlify AI Gateway**.

Live site: https://open-source-receipts.netlify.app

![Open Source Receipts: the landing page with a printed receipt of upstream pull requests](docs/screenshot.png)

Featured receipt: [`/r/kutluhaneth46`](https://open-source-receipts.netlify.app/r/kutluhaneth46)

## What each Netlify primitive does

| Feature you see | How it works |
|---|---|
| Permanent link `/r/<username>` with a fixed serial number | `receipts` row in Netlify Database, `BIGSERIAL` assigned on first print |
| Every line on the receipt | `receipt_lines` rows: repo, number, title, merge date, `merged_by` |
| Upstream rank ("#3 of 41", "top 7%") | `percent_rank()` and `rank()` window functions over all receipts, on every view |
| Maintainer wall | `GROUP BY merged_by` over every line of every receipt |
| One GitHub fetch per account per day | `github_cache` table, 24 hour reuse |
| Per visitor limits | `rate_events` table keyed by salted SHA-256 hashes, never raw addresses |
| The year in cited sentences | Netlify AI Gateway (`gemini-3.1-flash-lite`, keys injected by Netlify). Every sentence must cite a stored line; the server strikes any sentence without a valid citation before saving it |
| Story reuse | The story is stored next to its receipt and reused until the set of pull requests changes |

Schema: [`netlify/database/migrations`](netlify/database/migrations), applied by Netlify on deploy.
Queries: [`netlify/lib/store.mts`](netlify/lib/store.mts). Citation check: [`netlify/lib/story.mts`](netlify/lib/story.mts).

## Honest states

- Unknown username or an organization: a VOID slip, no receipt.
- No upstream merges yet: a receipt that says `NO ITEMS`.
- Rate limited (by us or by GitHub): a PAUSED slip with the wait time, or the last saved copy.
- Story writer unavailable or out of credits: the receipt still prints and says so.

## Run it locally

```sh
npm install
export GITHUB_READ_TOKEN=<a read only GitHub token>
netlify dev                          # starts the functions and a local Postgres
netlify database migrations apply    # in a second terminal, once
npm test                             # citation rules
```

## Credits

Layout system based on the free [8B Misprint template](https://github.com/8bsite/graphic-design-studio-website-template) (MIT, see `public/LICENSE-template.txt`). Fonts: Schibsted Grotesk and IBM Plex Mono (OFL).
