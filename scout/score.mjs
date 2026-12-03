// Scoring engine — transparent, deterministic, explainable.
// Every token gets a 0-100 score from four buckets (weights in config.mjs):
//   Momentum (30)         — 24h / 7d price change + short-term volume acceleration.
//   Volume & Liquidity (25) — 24h volume, DEX liquidity depth, volume/market-cap ratio.
//   Safety (25)           — mint/freeze authority renounced, pool age, liquidity depth.
//   Discovery (20)        — trending now, freshly profiled launch, small-cap with real volume.
//
// Hard safety flags can cap the score regardless of momentum:
//   mint-authority-active  -> capped at 30 (team can still mint more tokens)
//   freeze-authority-active -> capped at 45 (holders' tokens can be frozen)
//   thin-liquidity         -> flagged (liquidity < $10k: easy to move, hard to exit)
//
// The "AI agent" here is the pipeline itself: it scans, enriches, scores and
// writes a plain-language brief on a schedule, with no human in the loop.
// Reasons are generated from the strongest contributing factors so every
// ranking can be audited back to the underlying data.
import { WEIGHTS, MIN_LIQUIDITY_USD } from "./config.mjs";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const log10 = (v) => (v > 0 ? Math.log10(v) : 0);

function fmtUsd(v) {
  if (v == null) return "n/a";
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}
function fmtPct(v) {
  if (v == null) return "n/a";
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

export function scoreToken(t) {
  const parts = { momentum: 0, volumeLiquidity: 0, safety: 0, discovery: 0 };
  const flags = [];
  const factors = []; // { text, weight } — for the human-readable reason

  // ---- Momentum (30) ----
  const chg24 = t.change_24h ?? t.dex_change_24h ?? null;
  const chg7d = t.change_7d ?? null;
  if (chg24 != null) {
    const s = clamp((chg24 + 10) / 40, 0, 1) * 15;
    parts.momentum += s;
    if (chg24 >= 15) factors.push({ text: `up ${fmtPct(chg24)} in 24h`, w: s });
  }
  if (chg7d != null) {
    const s = clamp((chg7d + 20) / 80, 0, 1) * 10;
    parts.momentum += s;
    if (chg7d >= 30) factors.push({ text: `up ${fmtPct(chg7d)} in 7 days`, w: s });
  }
  // Volume acceleration: 1h volume vs the 24h average hourly rate.
  if (t.dex_vol_1h != null && t.dex_vol_24h != null && t.dex_vol_24h > 0) {
    const ratio = t.dex_vol_1h / (t.dex_vol_24h / 24);
    const s = clamp((ratio - 1) / 2, 0, 1) * 5;
    parts.momentum += s;
    if (ratio >= 2) factors.push({ text: `trading ${ratio.toFixed(1)}× its hourly average right now`, w: s });
  }

  // ---- Volume & Liquidity (25) ----
  const vol24 = t.volume_24h ?? t.dex_vol_24h ?? 0;
  const liq = t.liquidity_usd ?? 0;
  const mcap = t.market_cap ?? t.dex_market_cap ?? 0;
  const volScore = clamp((log10(vol24) - 4) / 3, 0, 1) * 10; // $10K..$10M
  const liqScore = clamp((log10(liq) - 4) / 3, 0, 1) * 10; // $10K..$10M
  parts.volumeLiquidity += volScore + liqScore;
  if (vol24 >= 1e6) factors.push({ text: `${fmtUsd(vol24)} traded in 24h`, w: volScore });
  if (liq >= 500_000) factors.push({ text: `${fmtUsd(liq)} DEX liquidity`, w: liqScore });
  if (mcap > 0 && vol24 > 0) {
    const ratio = vol24 / mcap;
    const s = clamp(ratio / 0.5, 0, 1) * 5;
    parts.volumeLiquidity += s;
    if (ratio >= 0.3) factors.push({ text: `volume is ${(ratio * 100).toFixed(0)}% of market cap — unusually active`, w: s });
  }
  if (liq > 0 && liq < MIN_LIQUIDITY_USD) flags.push("thin-liquidity");
  if (liq === 0) flags.push("no-dex-liquidity");

  // ---- Safety (25) ----
  const auth = t.authority; // { mintAuthority, freezeAuthority } | null (unknown)
  if (auth) {
    if (auth.mintAuthority === null) {
      parts.safety += 8;
      factors.push({ text: `mint authority renounced`, w: 8 });
    } else {
      flags.push("mint-authority-active");
    }
    if (auth.freezeAuthority === null) {
      parts.safety += 7;
      factors.push({ text: `no freeze authority`, w: 7 });
    } else {
      flags.push("freeze-authority-active");
    }
  } else {
    parts.safety += 12; // unknown: neutral, flagged in the UI
    flags.push("authority-unknown");
  }
  const ageDays = t.pair_age_days;
  if (ageDays != null) {
    const s = ageDays >= 30 ? 5 : ageDays >= 7 ? 3 : ageDays >= 1 ? 1 : 0;
    parts.safety += s;
    if (ageDays < 1) flags.push("very-new-pool");
  } else {
    parts.safety += 2;
  }
  const liqSafe = liq >= 500_000 ? 5 : liq >= 100_000 ? 3 : liq >= 20_000 ? 1 : 0;
  parts.safety += liqSafe;

  // ---- Discovery (20) ----
  if (t.trending) {
    parts.discovery += 6;
    factors.push({ text: `trending on CoinGecko right now`, w: 6 });
  }
  if (t.is_new_profile) {
    parts.discovery += 8;
    factors.push({ text: `fresh launch surfacing on DEX trackers`, w: 8 });
  }
  if (mcap > 0 && mcap < 100_000_000 && vol24 > 500_000) {
    parts.discovery += 6;
    factors.push({ text: `small cap (${fmtUsd(mcap)}) with real volume`, w: 6 });
  }

  // ---- Total + hard caps ----
  let total =
    parts.momentum + parts.volumeLiquidity + parts.safety + parts.discovery;
  if (flags.includes("mint-authority-active")) total = Math.min(total, 30);
  if (flags.includes("freeze-authority-active")) total = Math.min(total, 45);
  if (flags.includes("no-dex-liquidity")) total = Math.min(total, 20);
  total = Math.round(clamp(total, 0, 100));

  const band =
    total >= 75 ? "strong" : total >= 55 ? "watch" : total >= 35 ? "weak" : "avoid";

  // Top 3 contributing factors -> plain-language reason.
  factors.sort((a, b) => b.w - a.w);
  const reasons = factors.slice(0, 3).map((f) => f.text);

  return { score: total, band, flags, parts: roundParts(parts), reasons };
}

function roundParts(p) {
  return {
    momentum: Math.round(p.momentum * 10) / 10,
    volumeLiquidity: Math.round(p.volumeLiquidity * 10) / 10,
    safety: Math.round(p.safety * 10) / 10,
    discovery: Math.round(p.discovery * 10) / 10,
  };
}

export { fmtUsd, fmtPct };
