const DEXSCREENER_TOKEN_URL = "https://api.dexscreener.com/latest/dex/tokens/";
const GECKOTERMINAL_SOL_URL = "https://api.geckoterminal.com/api/v2/networks/solana/";

// Canonical Solana quote mints (WSOL, USDC, USDT, PYUSD, USDS, jitoSOL, mSOL)
// Used to filter out spoofed/exotic-quote pools with artificially inflated USD liquidity & broken prices.
const TRUSTED_SOLANA_QUOTE_MINTS = new Set([
  "So11111111111111111111111111111111111111112", // WSOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
  "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA", // USDS
  "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", // jitoSOL
  "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", // mSOL
]);

async function getJson(url, { fetchImpl = fetch, timeoutMs = 12000 } = {}) {
  const res = await fetchImpl(url, {
    headers: { Accept: "application/json", "User-Agent": "ApifySolanaRugIntel/1.0" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return await res.json();
}

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Fetches live Solana DEX market metrics for a specific SPL/Token-2022 mint from DexScreener.
 */
export async function fetchDexScreenerToken(mintAddress, opts = {}) {
  const data = await getJson(`${DEXSCREENER_TOKEN_URL}${encodeURIComponent(mintAddress)}`, opts);
  const allSolPairs = Array.isArray(data.pairs)
    ? data.pairs.filter((p) => p && String(p.chainId || "").toLowerCase() === "solana")
    : [];

  if (allSolPairs.length === 0) {
    return null;
  }

  // Strictly prefer pools where the queried mint is the baseToken so priceUsd/FDV/symbol belong to this exact mint
  const baseMatches = allSolPairs.filter((p) => p.baseToken?.address === mintAddress);
  const candidatePairs = baseMatches.length > 0 ? baseMatches : allSolPairs;

  // Prefer canonical quote-asset pools (WSOL/USDC/USDT/etc.) to neutralize exotic-quote fake liquidity poisoning
  const trustedQuotePairs = candidatePairs.filter((p) => TRUSTED_SOLANA_QUOTE_MINTS.has(p.quoteToken?.address));
  const pairs = trustedQuotePairs.length > 0 ? trustedQuotePairs : candidatePairs;

  // Pick primary pricing venue: prefer active pools (24h volume > 0) sorted by highest liquidity, fallback to volume
  pairs.sort((a, b) => {
    const volA = toNum(a.volume?.h24) || 0;
    const volB = toNum(b.volume?.h24) || 0;
    const activeA = volA > 0 ? 1 : 0;
    const activeB = volB > 0 ? 1 : 0;
    if (activeB !== activeA) return activeB - activeA;
    const liqDiff = (toNum(b.liquidity?.usd) || 0) - (toNum(a.liquidity?.usd) || 0);
    if (liqDiff !== 0) return liqDiff;
    return volB - volA;
  });
  const best = pairs[0];
  const totalLiquidityUsd = pairs.reduce((acc, p) => acc + (toNum(p.liquidity?.usd) || 0), 0);
  const totalVolume24hUsd = pairs.reduce((acc, p) => acc + (toNum(p.volume?.h24) || 0), 0);
  const buys24h = toNum(best.txns?.h24?.buys) || 0;
  const sells24h = toNum(best.txns?.h24?.sells) || 0;
  const pairCreatedAt = toNum(best.pairCreatedAt);
  const pairAgeHours = pairCreatedAt ? Number(((Date.now() - pairCreatedAt) / 3600000).toFixed(1)) : null;

  return {
    mintAddress,
    symbol: best.baseToken?.symbol || "UNKNOWN",
    name: best.baseToken?.name || best.baseToken?.symbol || mintAddress.slice(0, 8),
    dexId: best.dexId || null,
    poolAddress: best.pairAddress || null,
    dexUrl: best.url || `https://dexscreener.com/solana/${mintAddress}`,
    poolCount: pairs.length,
    priceUsd: toNum(best.priceUsd),
    liquidityUsd: Number(totalLiquidityUsd.toFixed(2)),
    primaryPoolLiquidityUsd: toNum(best.liquidity?.usd),
    fdvUsd: toNum(best.fdv),
    marketCapUsd: toNum(best.marketCap),
    volume24hUsd: Number(totalVolume24hUsd.toFixed(2)),
    priceChange1hPct: toNum(best.priceChange?.h1),
    priceChange24hPct: toNum(best.priceChange?.h24),
    buys24h,
    sells24h,
    buySellRatio: sells24h > 0 ? Number((buys24h / sells24h).toFixed(2)) : buys24h > 0 ? 99 : null,
    pairAgeHours,
  };
}

/**
 * Fetches live trending or newly created Solana DEX pools from GeckoTerminal API.
 */
export async function fetchGeckoTerminalPools(kind = "trending_pools", { maxPools = 10, minLiquidityUsd = 0, fetchImpl = fetch } = {}) {
  const endpoint = kind === "new_pools" ? "new_pools" : "trending_pools";
  const data = await getJson(`${GECKOTERMINAL_SOL_URL}${endpoint}?page=1`, { fetchImpl });
  const rows = Array.isArray(data.data) ? data.data : [];

  const pools = [];
  for (const row of rows) {
    const attr = row.attributes || {};
    const rel = row.relationships || {};
    const baseId = rel.base_token?.data?.id || "";
    const mintAddress = baseId.replace(/^solana_/, "");
    if (!mintAddress) continue;

    const liquidityUsd = toNum(attr.reserve_in_usd) || 0;
    if (liquidityUsd < minLiquidityUsd) continue;

    const createdMs = Date.parse(attr.pool_created_at || "");
    const pairAgeHours = Number.isFinite(createdMs) ? Number(((Date.now() - createdMs) / 3600000).toFixed(1)) : null;
    const buys24h = toNum(attr.transactions?.h24?.buys) || 0;
    const sells24h = toNum(attr.transactions?.h24?.sells) || 0;
    const nameParts = String(attr.name || "").split("/");

    pools.push({
      mintAddress,
      symbol: (nameParts[0] || "UNKNOWN").trim(),
      name: attr.name || mintAddress.slice(0, 8),
      dexId: rel.dex?.data?.id || null,
      poolAddress: attr.address || null,
      dexUrl: `https://dexscreener.com/solana/${attr.address || mintAddress}`,
      poolCount: 1,
      priceUsd: toNum(attr.base_token_price_usd),
      liquidityUsd: Number(liquidityUsd.toFixed(2)),
      primaryPoolLiquidityUsd: Number(liquidityUsd.toFixed(2)),
      fdvUsd: toNum(attr.fdv_usd),
      marketCapUsd: toNum(attr.market_cap_usd),
      volume24hUsd: toNum(attr.volume_usd?.h24) || 0,
      priceChange1hPct: toNum(attr.price_change_percentage?.h1),
      priceChange24hPct: toNum(attr.price_change_percentage?.h24),
      buys24h,
      sells24h,
      buySellRatio: sells24h > 0 ? Number((buys24h / sells24h).toFixed(2)) : buys24h > 0 ? 99 : null,
      pairAgeHours,
    });

    if (pools.length >= maxPools) break;
  }

  return pools;
}
