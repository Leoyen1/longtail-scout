// LongTail Scout — autonomous scan loop.
// 1. Pull candidates from CoinGecko (Solana volume leaders + 24h gainers + trending)
//    and DexScreener (latest token profiles = fresh launches).
// 2. Enrich the top candidates with DexScreener pair data (liquidity, volume,
//    pool age) and Solana RPC mint/freeze authority (one batched call).
// 3. Score, rank, and write docs/data/latest.json (+ append to history.json).
// Run: `node scout/run.mjs` (hourly via GitHub Actions; see .github/workflows).
// Env: COINGECKO_API_KEY (optional), SOLANA_RPC_URL (optional), OUT_DIR (optional).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TOP_N, ENRICH_N, NEW_PROFILE_N, MIN_VOLUME_24H_USD, MAX_MARKET_CAP_USD } from "./config.mjs";
import * as cg from "./coingecko.mjs";
import * as ds from "./dexscreener.mjs";
import * as sol from "./solana.mjs";
import { scoreToken, fmtUsd, fmtPct } from "./score.mjs";
import { sleep } from "./http.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT_DIR = process.env.OUT_DIR || join(ROOT, "docs", "data");
const DRY = process.argv.includes("--dry");

// Stablecoins / wrapped majors are not long-tail alpha — never rank them.
const STABLE_IDS = new Set([
  "tether", "usd-coin", "wrapped-bitcoin", "wrapped-ethereum", "wrapped-solana",
  "dai", "binance-usd", "true-usd", "frax", "usdd", "first-digital-usd",
  "paypal-usd", "usd1", "ethena-usd", "solv-btc", "coinbase-wrapped-btc",
]);
function isStableLike(c) {
  if (c.id && STABLE_IDS.has(c.id)) return true;
  const p = c.price_usd;
  const chg24 = Math.abs(c.change_24h ?? 99);
  const chg7d = Math.abs(c.change_7d ?? 99);
  return p != null && p >= 0.98 && p <= 1.02 && chg24 < 0.5 && chg7d < 0.5;
}

const log = (...a) => console.log(`[scout ${new Date().toISOString()}]`, ...a);

function pairAgeDays(pair) {
  if (!pair?.pairCreatedAt) return null;
  return (Date.now() - pair.pairCreatedAt) / 86_400_000;
}

async function main() {
  const started = Date.now();
  const candidates = new Map(); // key: lowercased symbol -> candidate

  const addCandidate = (c) => {
    const key = (c.symbol || "").toLowerCase();
    if (!key) return;
    const prev = candidates.get(key);
    if (prev) {
      // Merge: keep the richest market data, OR the source flags together.
      candidates.set(key, {
        ...prev,
        ...Object.fromEntries(Object.entries(c).filter(([, v]) => v != null)),
        trending: prev.trending || c.trending || false,
        is_new_profile: prev.is_new_profile || c.is_new_profile || false,
        sources: [...new Set([...(prev.sources || []), ...(c.sources || [])])],
      });
    } else {
      candidates.set(key, { ...c, sources: c.sources || [] });
    }
  };

  // ---- 1a. CoinGecko: Solana volume leaders ----
  try {
    const rows = await cg.marketsByVolume(100);
    log(`CG volume leaders: ${rows.length}`);
    for (const r of rows) {
      addCandidate({
        id: r.id, symbol: r.symbol, name: r.name, image: r.image,
        price_usd: r.current_price, market_cap: r.market_cap,
        volume_24h: r.total_volume, change_24h: r.price_change_percentage_24h,
        change_7d: r.price_change_percentage_7d_in_currency,
        sources: ["coingecko-markets-volume"],
      });
    }
  } catch (e) {
    log(`WARN CG volume leaders failed: ${e.message}`);
  }

  // ---- 1b. CoinGecko: Solana 24h gainers ----
  try {
    const rows = await cg.marketsByGainers(50);
    log(`CG gainers: ${rows.length}`);
    for (const r of rows) {
      addCandidate({
        id: r.id, symbol: r.symbol, name: r.name, image: r.image,
        price_usd: r.current_price, market_cap: r.market_cap,
        volume_24h: r.total_volume, change_24h: r.price_change_percentage_24h,
        change_7d: r.price_change_percentage_7d_in_currency,
        sources: ["coingecko-markets-gainers"],
      });
    }
  } catch (e) {
    log(`WARN CG gainers failed: ${e.message}`);
  }

  // ---- 1c. CoinGecko: trending (keep only Solana tokens, max 5 detail calls) ----
  try {
    const items = await cg.trending();
    log(`CG trending: ${items.length}`);
    let checked = 0;
    for (const item of items) {
      if (checked >= 3) break;
      const key = (item.symbol || "").toLowerCase();
      if (candidates.has(key)) {
        candidates.get(key).trending = true;
        continue;
      }
      checked++;
      try {
        const d = await cg.coinDetail(item.id);
        const mint = d?.platforms?.solana;
        if (mint) {
          addCandidate({
            id: item.id, symbol: item.symbol, name: item.name, image: item.large,
            mint, trending: true, sources: ["coingecko-trending"],
          });
        }
      } catch (e) {
        log(`WARN trending detail ${item.id}: ${e.message}`);
      }
    }
  } catch (e) {
    log(`WARN CG trending failed: ${e.message}`);
  }

  // ---- 1d. DexScreener: latest token profiles (fresh launches) ----
  // Profiles carry no symbol/name, so resolve each through its pairs (1 call each).
  try {
    const profiles = (await ds.latestTokenProfiles())
      .filter((p) => p.chainId === "solana")
      .slice(0, NEW_PROFILE_N);
    log(`DexScreener new profiles (solana): ${profiles.length}`);
    for (const p of profiles) {
      try {
        const pairs = await ds.pairsForToken(p.tokenAddress);
        const pair = ds.bestSolanaPair(pairs);
        if (!pair) continue;
        addCandidate({
          mint: p.tokenAddress,
          symbol: pair.baseToken.symbol, name: pair.baseToken.name,
          image: p.icon, is_new_profile: true,
          dex_vol_24h: pair.volume?.h24 ?? null,
          dex_vol_1h: pair.volume?.h1 ?? null,
          dex_change_24h: pair.priceChange?.h24 ?? null,
          liquidity_usd: pair.liquidity?.usd ?? null,
          dex_market_cap: pair.marketCap ?? pair.fdv ?? null,
          sources: ["dexscreener-new-profiles"],
        });
      } catch (e) {
        log(`WARN new profile ${p.tokenAddress.slice(0, 8)}: ${e.message}`);
      }
    }
  } catch (e) {
    log(`WARN DexScreener profiles failed: ${e.message}`);
  }

  log(`candidates merged: ${candidates.size}`);

  // ---- 2. Preliminary selection: a MIX, not just mega-caps ----
  // Top 15 by volume + top 10 by 24h change + every fresh launch profile.
  // (Sorting purely by volume would bury the long tail under BTC/ETH wrappers.)
  const byVolume = [...candidates.values()]
    .filter((c) => !isStableLike(c))
    .sort((a, b) => (b.volume_24h || 0) - (a.volume_24h || 0))
    .slice(0, 15);
  const byChange = [...candidates.values()]
    .filter((c) => !isStableLike(c) && c.change_24h != null)
    .sort((a, b) => b.change_24h - a.change_24h)
    .slice(0, 10);
  const fresh = [...candidates.values()].filter((c) => c.is_new_profile);
  const prelimMap = new Map();
  for (const c of [...byVolume, ...byChange, ...fresh]) {
    prelimMap.set((c.symbol || "").toLowerCase() + "|" + (c.mint || c.id || ""), c);
  }
  const prelim = [...prelimMap.values()].slice(0, Math.max(ENRICH_N, 35));
  log(`enrich list: ${prelim.length} (${byVolume.length} by volume, ${byChange.length} by change, ${fresh.length} fresh)`);

  const enriched = [];
  for (const c of prelim) {
    try {
      let pairs = [];
      if (c.mint) pairs = await ds.pairsForToken(c.mint);
      if (!pairs.length && c.symbol) pairs = await ds.searchPairs(c.symbol);
      const pair = ds.bestSolanaPair(pairs);
      if (pair) {
        c.mint = pair.baseToken.address;
        c.dex = pair.dexId;
        c.pair_url = pair.url;
        c.liquidity_usd = pair.liquidity?.usd ?? null;
        c.dex_vol_24h = pair.volume?.h24 ?? null;
        c.dex_vol_6h = pair.volume?.h6 ?? null;
        c.dex_vol_1h = pair.volume?.h1 ?? null;
        c.dex_change_24h = pair.priceChange?.h24 ?? null;
        c.dex_change_6h = pair.priceChange?.h6 ?? null;
        c.dex_market_cap = pair.marketCap ?? pair.fdv ?? null;
        c.pair_age_days = pairAgeDays(pair);
        if (c.price_usd == null && pair.priceUsd) c.price_usd = Number(pair.priceUsd);
        if (c.market_cap == null) c.market_cap = c.dex_market_cap;
        if (c.volume_24h == null) c.volume_24h = c.dex_vol_24h;
      }
      enriched.push(c);
    } catch (e) {
      log(`WARN enrich ${c.symbol}: ${e.message}`);
      enriched.push(c);
    }
  }

  // ---- 3. Solana RPC: mint/freeze authority in one batched call ----
  const mints = [...new Set(enriched.map((c) => c.mint).filter(Boolean))];
  let authorities = {};
  if (mints.length) {
    try {
      authorities = await sol.mintAuthorities(mints);
      log(`RPC authorities for ${mints.length} mints`);
    } catch (e) {
      log(`WARN RPC authorities failed: ${e.message}`);
    }
  }
  for (const c of enriched) {
    if (c.mint) c.authority = authorities[c.mint] ?? null;
  }

  // ---- 4. Score + rank ----
  const scored = enriched
    .map((c) => ({ ...c, ...scoreToken(c) }))
    .filter((c) => !isStableLike(c))
    .filter((c) => (c.market_cap ?? c.dex_market_cap ?? 0) <= MAX_MARKET_CAP_USD)
    .filter((c) => (c.volume_24h ?? c.dex_vol_24h ?? 0) >= MIN_VOLUME_24H_USD || c.is_new_profile)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_N);
  scored.forEach((c, i) => (c.rank = i + 1));

  const generatedAt = new Date().toISOString();
  const top = scored[0];
  const brief = {
    headline:
      top != null
        ? `Scout scanned ${candidates.size} Solana tokens — top signal is ${top.symbol.toUpperCase()} (${top.score}/100): ${top.reasons[0] || "strongest momentum + liquidity mix"}.`
        : "Scout ran but no token passed the volume screen this round.",
    picks: scored.slice(0, 5).map((c) => ({
      rank: c.rank, symbol: c.symbol, name: c.name, score: c.score,
      price_usd: c.price_usd, change_24h: c.change_24h ?? c.dex_change_24h,
      reasons: c.reasons,
    })),
    risks: [
      "Scores are signals, not investment advice. Long-tail tokens can lose most of their value in hours.",
      "Holder concentration is not scored in v1 — the public Solana RPC throttles getTokenLargestAccounts. A dedicated RPC (e.g. Helius free tier) would unlock it.",
      "A renounced mint authority does not guarantee a token is safe; always check the DEX pair and socials before acting.",
    ],
  };

  const out = {
    generated_at: generatedAt,
    run_seconds: Math.round((Date.now() - started) / 1000),
    universe: {
      candidates: candidates.size,
      enriched: enriched.length,
      ranked: scored.length,
      sources: ["coingecko", "dexscreener", "solana-rpc"],
      coingecko_endpoints: [
        "/coins/markets?category=solana-ecosystem",
        "/search/trending",
        "/coins/{id} (trending confirmation only)",
      ],
    },
    brief,
    tokens: scored.map((c) => ({
      rank: c.rank, score: c.score, band: c.band, flags: c.flags, parts: c.parts,
      reasons: c.reasons, id: c.id ?? null, symbol: c.symbol, name: c.name,
      image: c.image ?? null, mint: c.mint ?? null, dex: c.dex ?? null,
      price_usd: c.price_usd ?? null, market_cap: c.market_cap ?? null,
      volume_24h: c.volume_24h ?? null, change_24h: c.change_24h ?? c.dex_change_24h ?? null,
      change_7d: c.change_7d ?? null, liquidity_usd: c.liquidity_usd ?? null,
      dex_vol_1h: c.dex_vol_1h ?? null, dex_vol_6h: c.dex_vol_6h ?? null,
      dex_vol_24h: c.dex_vol_24h ?? null, pair_age_days: c.pair_age_days ?? null,
      authority: c.authority ?? null, trending: !!c.trending, is_new_profile: !!c.is_new_profile,
      links: {
        coingecko: c.id ? `https://www.coingecko.com/en/coins/${c.id}` : null,
        dexscreener: c.mint ? `https://dexscreener.com/solana/${c.mint}` : c.pair_url ?? null,
        solscan: c.mint ? `https://solscan.io/token/${c.mint}` : null,
      },
    })),
  };

  if (DRY) {
    console.log(JSON.stringify({ ...out, tokens: out.tokens.slice(0, 5) }, null, 2));
    log(`dry run done (${out.run_seconds}s)`);
    return;
  }

  // ---- 5. Write outputs ----
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(join(OUT_DIR, "latest.json"), JSON.stringify(out, null, 2));
  // History: keep the last 48 briefs.
  let history = [];
  try {
    history = JSON.parse(await readFile(join(OUT_DIR, "history.json"), "utf8"));
  } catch { /* first run */ }
  history.unshift({
    generated_at: generatedAt,
    headline: brief.headline,
    picks: brief.picks,
    ranked: scored.length,
    top_symbol: top?.symbol ?? null,
    top_score: top?.score ?? null,
  });
  await writeFile(join(OUT_DIR, "history.json"), JSON.stringify(history.slice(0, 48), null, 2));

  log(`done in ${out.run_seconds}s — ranked ${scored.length} tokens, top: ${top?.symbol} ${top?.score}`);
  if (top) log(`top: ${top.symbol} ${top.score}/100 — ${top.reasons.join("; ")}`);
}

main().catch((e) => {
  console.error(`[scout] FATAL: ${e.stack || e.message}`);
  process.exit(1);
});
