// DexScreener client — free, no key required.
// Endpoints used:
//   GET /token-profiles/latest/v1
//       Latest token profiles (mostly fresh launches) — our "new listings" feed,
//       since CoinGecko /coins/list/new is PRO-only.
//   GET /latest/dex/tokens/{tokenAddress}
//       All DEX pairs for a token: best pair by liquidity, volume (5m/1h/6h/24h),
//       price change, FDV, market cap, pairCreatedAt (pool age), socials/links.
//   GET /latest/dex/search?q={symbol}
//       Find a token's pairs by symbol when we only know it from CoinGecko.
import { DEXSCREENER_BASE, DEX_DELAY_MS } from "./config.mjs";
import { fetchJson, sleep } from "./http.mjs";

async function ds(path) {
  const data = await fetchJson(`${DEXSCREENER_BASE}${path}`);
  await sleep(DEX_DELAY_MS);
  return data;
}

export async function latestTokenProfiles() {
  const data = await ds(`/token-profiles/latest/v1`);
  return Array.isArray(data) ? data : [];
}

export async function pairsForToken(mint) {
  const data = await ds(`/latest/dex/tokens/${mint}`);
  return (data && data.pairs) || [];
}

export async function searchPairs(query) {
  const data = await ds(`/latest/dex/search?q=${encodeURIComponent(query)}`);
  return (data && data.pairs) || [];
}

/** Pick the single most liquid Solana pair for a token. */
export function bestSolanaPair(pairs) {
  const sol = (pairs || []).filter((p) => p.chainId === "solana");
  if (!sol.length) return null;
  return sol.sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0];
}
