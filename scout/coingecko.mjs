// CoinGecko client — free tier, works with or without a Demo API key.
// Endpoints used (all free-tier, no PRO plan needed):
//   GET /coins/markets?vs_currency=usd&category=solana-ecosystem
//       (volume leaders + 24h gainers; includes price, market cap, 24h/7d change, volume)
//   GET /search/trending
//       (currently trending coins; we keep the ones that are Solana tokens)
// NOTE: /coins/list/new is PRO-only, so "new listings" come from DexScreener's
// latest token profiles instead (see dexscreener.mjs).
import { COINGECKO_BASE, CG_KEY, CG_DELAY_MS } from "./config.mjs";
import { fetchJson, sleep } from "./http.mjs";

const headers = CG_KEY ? { "x-cg-demo-api-key": CG_KEY } : {};

async function cg(path) {
  const url = `${COINGECKO_BASE}${path}`;
  const data = await fetchJson(url, { headers });
  await sleep(CG_DELAY_MS); // stay polite on the free tier
  return data;
}

/** Top Solana-ecosystem tokens by 24h volume. */
export async function marketsByVolume(perPage = 100) {
  return cg(
    `/coins/markets?vs_currency=usd&category=solana-ecosystem&order=volume_desc` +
      `&per_page=${perPage}&page=1&sparkline=false&price_change_percentage=24h%2C7d`
  );
}

/** Top Solana-ecosystem gainers over 24h. */
export async function marketsByGainers(perPage = 50) {
  return cg(
    `/coins/markets?vs_currency=usd&category=solana-ecosystem` +
      `&order=price_change_percentage_24h_desc&per_page=${perPage}&page=1` +
      `&sparkline=false&price_change_percentage=24h%2C7d`
  );
}

/** Currently trending coins (all chains; caller filters to Solana). */
export async function trending() {
  const data = await cg(`/search/trending`);
  return (data.coins || []).map((c) => c.item);
}

/** Full detail for one coin — only used to confirm a trending coin is on Solana
 *  (platforms.solana gives the mint address) and to grab its image/links. */
export async function coinDetail(id) {
  return cg(
    `/coins/${encodeURIComponent(id)}?localization=false&tickers=false` +
      `&market_data=false&community_data=false&developer_data=false&sparkline=false`
  );
}
