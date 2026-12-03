// LongTail Scout dashboard — vanilla JS, no dependencies.
// Loads data/latest.json (current ranking) and data/history.json (past briefs).
let DATA = null;

const $ = (id) => document.getElementById(id);
const fmtUsd = (v) => {
  if (v == null) return "—";
  if (v >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
  if (v >= 1e6) return "$" + (v / 1e6).toFixed(2) + "M";
  if (v >= 1e3) return "$" + (v / 1e3).toFixed(1) + "K";
  return "$" + v.toFixed(0);
};
const fmtPct = (v) => (v == null ? "—" : (v >= 0 ? "+" : "") + v.toFixed(1) + "%");
const fmtPrice = (v) => {
  if (v == null) return "—";
  if (v >= 1) return "$" + v.toFixed(2);
  if (v >= 0.01) return "$" + v.toFixed(4);
  return "$" + v.toPrecision(2);
};
const bandLabel = { strong: "Strong", watch: "Watch", weak: "Weak", avoid: "Avoid" };
const bandColor = { strong: "#34d399", watch: "#22d3ee", weak: "#fbbf24", avoid: "#f87171" };
const flagLabel = {
  "thin-liquidity": ["Thin liquidity", "warn"],
  "no-dex-liquidity": ["No DEX liquidity", "risk"],
  "mint-authority-active": ["Mint authority active", "risk"],
  "freeze-authority-active": ["Freeze authority active", "risk"],
  "authority-unknown": ["Authority unverified", "warn"],
  "very-new-pool": ["Pool < 1 day old", "warn"],
};

function safetyBadges(t) {
  const out = [];
  if (t.authority) {
    if (t.authority.mintAuthority === null) out.push(["Mint renounced", "safe"]);
    if (t.authority.freezeAuthority === null) out.push(["No freeze", "safe"]);
  }
  for (const f of t.flags || []) {
    if (flagLabel[f]) out.push(flagLabel[f]);
  }
  if (!out.length) out.push(["—", ""]);
  return out.map(([txt, cls]) => `<span class="badge ${cls}">${txt}</span>`).join("");
}

function rowHtml(t) {
  const chg = t.change_24h;
  const color = bandColor[t.band] || "#8b98a9";
  return `<tr data-symbol="${t.symbol}">
    <td>${t.rank}</td>
    <td><span class="tok">${t.image ? `<img src="${t.image}" alt="" loading="lazy">` : ""}
      <span><span class="sym">${t.symbol.toUpperCase()}</span><br><span class="nm">${t.name}</span></span></span></td>
    <td><span class="scorebar"><span class="bar"><i style="width:${t.score}%;background:${color}"></i></span><b>${t.score}</b></span></td>
    <td>${fmtPrice(t.price_usd)}</td>
    <td class="${chg == null ? "" : chg >= 0 ? "pos" : "neg"}">${fmtPct(chg)}</td>
    <td>${fmtUsd(t.volume_24h)}</td>
    <td>${fmtUsd(t.liquidity_usd)}</td>
    <td>${safetyBadges(t)}</td>
    <td><span class="badge" style="color:${color}">${bandLabel[t.band] || t.band}</span></td>
  </tr>`;
}

function renderTable() {
  const q = ($("q").value || "").toLowerCase();
  const minScore = Number($("min-score").value);
  const hideFlagged = $("hide-flagged").checked;
  const sort = $("sort").value;
  let rows = (DATA.tokens || []).filter((t) => {
    if (t.score < minScore) return false;
    if (hideFlagged && (t.flags || []).length) return false;
    if (q && !(t.symbol + " " + t.name).toLowerCase().includes(q)) return false;
    return true;
  });
  const key = { score: (t) => t.score, volume: (t) => t.volume_24h || 0,
    change: (t) => t.change_24h ?? -999, liquidity: (t) => t.liquidity_usd || 0 }[sort];
  rows = rows.sort((a, b) => key(b) - key(a));
  $("rank-body").innerHTML = rows.length
    ? rows.map(rowHtml).join("")
    : `<tr><td colspan="9" class="muted center">No tokens match the current filters.</td></tr>`;
  document.querySelectorAll("#rank-body tr[data-symbol]").forEach((tr) => {
    tr.addEventListener("click", () => showDetail(tr.dataset.symbol));
  });
}

function showDetail(symbol) {
  const t = (DATA.tokens || []).find((x) => x.symbol === symbol);
  if (!t) return;
  const p = t.parts || {};
  $("detail-body").innerHTML = `
    <h3>${t.name} (${t.symbol.toUpperCase()})</h3>
    <p class="muted">Score ${t.score}/100 · ${bandLabel[t.band] || t.band} · Rank #${t.rank}</p>
    <div class="kv">
      <div><div class="k">Price</div><div class="v">${fmtPrice(t.price_usd)}</div></div>
      <div><div class="k">Market cap</div><div class="v">${fmtUsd(t.market_cap)}</div></div>
      <div><div class="k">24h volume</div><div class="v">${fmtUsd(t.volume_24h)}</div></div>
      <div><div class="k">DEX liquidity</div><div class="v">${fmtUsd(t.liquidity_usd)}</div></div>
      <div><div class="k">24h change</div><div class="v ${t.change_24h >= 0 ? "pos" : "neg"}">${fmtPct(t.change_24h)}</div></div>
      <div><div class="k">7d change</div><div class="v ${t.change_7d >= 0 ? "pos" : "neg"}">${fmtPct(t.change_7d)}</div></div>
      <div><div class="k">Pool age</div><div class="v">${t.pair_age_days == null ? "—" : t.pair_age_days < 1 ? (t.pair_age_days * 24).toFixed(1) + "h" : t.pair_age_days.toFixed(1) + "d"}</div></div>
      <div><div class="k">DEX</div><div class="v">${t.dex || "—"}</div></div>
    </div>
    <div class="parts">
      <span>Momentum ${p.momentum ?? "—"}/30</span><span>Volume &amp; Liquidity ${p.volumeLiquidity ?? "—"}/25</span>
      <span>Safety ${p.safety ?? "—"}/25</span><span>Discovery ${p.discovery ?? "—"}/20</span>
    </div>
    <p><strong>Why it ranks here:</strong> ${(t.reasons || []).join("; ") || "—"}</p>
    <p>${safetyBadges(t)}</p>
    <p class="links">
      ${t.links?.coingecko ? `<a href="${t.links.coingecko}" target="_blank" rel="noopener">CoinGecko ↗</a>` : ""}
      ${t.links?.dexscreener ? `<a href="${t.links.dexscreener}" target="_blank" rel="noopener">DexScreener ↗</a>` : ""}
      ${t.links?.solscan ? `<a href="${t.links.solscan}" target="_blank" rel="noopener">Solscan ↗</a>` : ""}
    </p>
    <p class="muted" style="font-size:13px">Mint: <code>${t.mint || "unknown"}</code></p>`;
  $("detail").hidden = false;
  $("detail").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function load() {
  try {
    const res = await fetch("data/latest.json", { cache: "no-store" });
    DATA = await res.json();
  } catch (e) {
    $("run-time").textContent = "No data yet — the scout runs hourly; the first brief appears after the first run.";
    $("rank-body").innerHTML = `<tr><td colspan="9" class="muted center">No data yet. The scout runs hourly via GitHub Actions.</td></tr>`;
    return;
  }
  const when = new Date(DATA.generated_at);
  $("run-time").textContent = "Last scan: " + when.toLocaleString();
  $("run-stats").textContent = `${DATA.universe.ranked} tokens ranked · ${DATA.universe.candidates} scanned · ${DATA.run_seconds}s run`;
  if (DATA.brief) {
    $("brief").hidden = false;
    $("brief-headline").textContent = DATA.brief.headline;
    $("brief-picks").innerHTML = DATA.brief.picks.map((p) =>
      `<li><b>${p.symbol.toUpperCase()}</b> <span class="sc">${p.score}/100</span> — ${(p.reasons || []).join("; ")}</li>`).join("");
    $("brief-risks").innerHTML = (DATA.brief.risks || []).map((r) => `<li>${r}</li>`).join("");
  }
  $("universe-line").textContent =
    `Universe: ${DATA.universe.candidates} candidates from CoinGecko Solana markets + trending + DexScreener new profiles; ` +
    `${DATA.universe.enriched} enriched with DEX + on-chain data; ${DATA.universe.ranked} ranked. ` +
    `CoinGecko endpoints: ${DATA.universe.coingecko_endpoints.join(" · ")}.`;
  renderTable();

  try {
    const hres = await fetch("data/history.json", { cache: "no-store" });
    const hist = await hres.json();
    $("history").innerHTML = hist.slice(0, 12).map((h) =>
      `<li><time>${new Date(h.generated_at).toLocaleString()}</time>${h.headline}</li>`).join("") ||
      `<li class="muted">No history yet.</li>`;
  } catch { /* history optional */ }
}

["q", "min-score", "hide-flagged", "sort"].forEach((id) =>
  $(id).addEventListener("input", renderTable));
$("detail-close").addEventListener("click", () => ($("detail").hidden = true));
load();
