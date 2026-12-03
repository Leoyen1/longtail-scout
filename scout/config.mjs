// Central configuration for LongTail Scout.
// No secrets here. Optional env vars (never commit them):
//   COINGECKO_API_KEY   — free Demo API key, sent as x-cg-demo-api-key (raises rate limits).
//                         Without it the public no-key endpoints are used (slower, still works).
//   SOLANA_RPC_URL      — Solana JSON-RPC endpoint (default: public mainnet-beta).
//   OUT_DIR             — where to write latest.json / history.json (default: docs/data).
//   SCOUT_TOP_N         — how many ranked tokens to publish (default 30).

export const COINGECKO_BASE = "https://api.coingecko.com/api/v3";
export const DEXSCREENER_BASE = "https://api.dexscreener.com";
export const SOLANA_RPC_URL =
  process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";

export const CG_KEY = process.env.COINGECKO_API_KEY || "";
export const TOP_N = Number(process.env.SCOUT_TOP_N || 30);

// How many candidates to enrich with DexScreener + Solana RPC data.
export const ENRICH_N = 25;
// DexScreener "latest token profiles" to pull as the "new launches" feed.
export const NEW_PROFILE_N = 12;

// CoinGecko free-tier etiquette: space requests out so a keyless run stays
// well under the public rate limit (~10 calls/min without a key).
export const CG_DELAY_MS = 6000;
export const DEX_DELAY_MS = 300;
export const RPC_DELAY_MS = 800;

export const FETCH_TIMEOUT_MS = 25000;
export const FETCH_RETRIES = 2;

// Scoring weights (0-100 total). See scout/score.mjs for the exact formula.
export const WEIGHTS = { momentum: 30, volumeLiquidity: 25, safety: 25, discovery: 20 };

// Safety thresholds.
export const MIN_LIQUIDITY_USD = 10_000; // below this a token is flagged thin-liquidity
export const MIN_VOLUME_24H_USD = 50_000; // below this a token is not ranked
export const MAX_MARKET_CAP_USD = 5_000_000_000; // the long tail stops here: majors excluded
