// Solana RPC client — public endpoint, no key required.
// Used for on-chain safety checks, batched into as few calls as possible:
//   getMultipleAccounts (jsonParsed, up to 100 mints in ONE call)
//     -> mintAuthority / freezeAuthority per mint. Renounced (null) = safer.
// Known limitation (documented, not hidden): the public RPC throttles
// getTokenLargestAccounts with 429, so holder-concentration is NOT scored in v1.
// It can be added later with a dedicated RPC (e.g. Helius free tier) — see README.
import { SOLANA_RPC_URL, RPC_DELAY_MS } from "./config.mjs";
import { postJson, sleep } from "./http.mjs";

async function rpc(method, params) {
  const data = await postJson(SOLANA_RPC_URL, { jsonrpc: "2.0", id: 1, method, params });
  if (data.error) throw new Error(`RPC ${method}: ${data.error.message}`);
  await sleep(RPC_DELAY_MS);
  return data.result;
}

/** Mint + freeze authority for many mints in one call.
 *  Returns { [mint]: { mintAuthority: string|null, freezeAuthority: string|null } | null } */
export async function mintAuthorities(mints) {
  const out = {};
  const CHUNK = 100;
  for (let i = 0; i < mints.length; i += CHUNK) {
    const chunk = mints.slice(i, i + CHUNK);
    try {
      const res = await rpc("getMultipleAccounts", [chunk, { encoding: "jsonParsed" }]);
      (res.value || []).forEach((acct, idx) => {
        const info = acct?.data?.parsed?.info;
        out[chunk[idx]] = info
          ? { mintAuthority: info.mintAuthority ?? null, freezeAuthority: info.freezeAuthority ?? null }
          : null;
      });
    } catch (e) {
      console.warn(`[solana] getMultipleAccounts failed: ${e.message}`);
      chunk.forEach((m) => (out[m] = null)); // unknown, scored neutrally
    }
  }
  return out;
}
