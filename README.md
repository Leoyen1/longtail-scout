# LongTail Scout

**An autonomous AI agent that scans the CoinGecko long tail for Solana tokens and publishes a ranked alpha brief — every hour, with no human in the loop.**

Built for the **Superteam Long Tail Hackathon** (CoinGecko × Superteam), track **AI Agents with CoinGecko Data**. Live dashboard: GitHub Pages serves `docs/` (enable Pages: Settings → Pages → Deploy from branch `main` → `/docs`).

## What it does

Every hour the scout:

1. **Scans** — pulls Solana-ecosystem volume leaders + 24h gainers + trending coins from CoinGecko, and fresh launches from DexScreener's latest token profiles.
2. **Enriches** — for each candidate, fetches DEX pair data (liquidity, volume, pool age) from DexScreener and mint/freeze authority from the Solana RPC (one batched call).
3. **Scores** — ranks every token 0–100 on momentum, volume/liquidity, on-chain safety and discovery, with hard safety caps (active mint authority caps the score at 30).
4. **Briefs** — writes a plain-language alpha brief (top picks + why) and publishes it to the dashboard as `docs/data/latest.json`, keeping history in `docs/data/history.json`.

The dashboard (`docs/index.html`) renders the ranking, lets you filter by score / search / hide flagged tokens, open a token detail view, and browse past briefs. No build step, no framework, no tracking.

## Scoring (transparent, deterministic)

| Bucket | Max | What counts |
|---|---|---|
| Momentum | 30 | 24h / 7d price change, 1h volume vs 24h hourly average |
| Volume & Liquidity | 25 | 24h volume, DEX liquidity depth, volume ÷ market cap |
| Safety | 25 | Mint authority renounced, freeze authority absent, pool age, liquidity depth |
| Discovery | 20 | Trending on CoinGecko, fresh DEX launch, small cap with real volume |

Hard flags: `mint-authority-active` (score capped at 30), `freeze-authority-active` (capped at 45), `thin-liquidity` / `no-dex-liquidity`, `very-new-pool`. Stablecoins, wrapped majors and tokens above $5B market cap are excluded — this is a long-tail scout, not a large-cap tracker.

## Data sources & CoinGecko endpoints used

- **CoinGecko free API** (no key required; optional `COINGECKO_API_KEY` as `x-cg-demo-api-key` raises limits):
  - `GET /coins/markets?vs_currency=usd&category=solana-ecosystem` (volume leaders + 24h gainers)
  - `GET /search/trending` (trending coins; Solana ones confirmed via `/coins/{id}`)
  - Note: `/coins/list/new` is PRO-only, so fresh launches come from DexScreener instead.
- **DexScreener** (free, no key): `/token-profiles/latest/v1`, `/latest/dex/tokens/{mint}`, `/latest/dex/search`
- **Solana public RPC**: `getMultipleAccounts` (mint/freeze authority, batched)

## Run it

```bash
node scout/run.mjs            # full run, writes docs/data/latest.json + history.json
node scout/run.mjs --dry      # print the top 5, write nothing
```

Optional env vars: `COINGECKO_API_KEY`, `SOLANA_RPC_URL`, `OUT_DIR`, `SCOUT_TOP_N`. No dependencies — Node ≥ 18 only.

GitHub Actions (`.github/workflows/scout.yml`) runs the scout hourly and commits the fresh data back to the repo.

## Limitations (honest)

- **Holder concentration is not scored in v1.** The public Solana RPC throttles `getTokenLargestAccounts` (429 on every call, verified Dec 3). Adding it needs a dedicated RPC — e.g. a Helius free-tier key as `SOLANA_RPC_URL`. The dashboard and brief say so explicitly.
- **Free-tier CoinGecko is slow by design.** A keyless run takes ~60s (6s spacing between calls) and degrades gracefully: a failed source is logged and skipped, never fatal.
- **Scores are signals, not investment advice.** Long-tail tokens can lose most of their value in hours; the brief says this on every run.
- A renounced mint authority does not guarantee a token is safe.

## Submission summary (for the hackathon form)

> **LongTail Scout** is an autonomous AI agent that watches the long tail of the crypto market — the 21,000+ coins and 51M+ tokens beyond Bitcoin and the majors — and turns it into a ranked alpha brief for Solana traders. Every hour it scans CoinGecko's Solana ecosystem (volume leaders, 24h gainers, trending coins) and DexScreener's fresh launches, enriches each candidate with DEX liquidity, volume and pool age, and checks mint and freeze authority on-chain via Solana RPC. It scores every token 0–100 on momentum, volume/liquidity, on-chain safety and discovery, with hard safety caps for tokens whose team can still mint or freeze supply, and publishes the ranking plus a plain-language brief to a live dashboard.
>
> **CoinGecko endpoints used:** `/coins/markets?category=solana-ecosystem` (volume + gainers), `/search/trending`, and `/coins/{id}` to confirm trending coins are Solana tokens.
>
> **Why it fits the AI Agents track:** the agent is fully autonomous — it discovers, enriches, scores and publishes on a schedule with no human in the loop; its edge is signal quality (real volume, real liquidity, real on-chain safety checks) and risk control (authority caps and thin-liquidity flags keep dangerous tokens out of the top ranks), not just price display.

## License

MIT.
