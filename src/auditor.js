import { fetchDexScreenerToken, fetchGeckoTerminalPools } from "./dex-data.js";
import { fetchOnChainMintIntel, isValidSolanaAddress } from "./solana-rpc.js";
import { computeSolanaRiskScore } from "./scorer.js";

export async function auditSingleToken(
  mintOrPool,
  { includeOnChainChecks = true, solanaRpcUrl = "", fetchImpl = fetch } = {},
) {
  const startedAt = Date.now();
  const isPreloadedPool = typeof mintOrPool === "object" && mintOrPool !== null;
  const mintAddress = (isPreloadedPool ? mintOrPool.mintAddress : String(mintOrPool || "")).trim();

  if (!isValidSolanaAddress(mintAddress)) {
    return {
      mintAddress,
      status: "error",
      error: `Invalid Solana Base58 mint address: ${mintAddress}`,
      auditedAt: new Date().toISOString(),
    };
  }

  try {
    const [market, onChain] = await Promise.all([
      isPreloadedPool ? Promise.resolve(mintOrPool) : fetchDexScreenerToken(mintAddress, { fetchImpl }),
      includeOnChainChecks
        ? fetchOnChainMintIntel(mintAddress, { rpcUrl: solanaRpcUrl || undefined, fetchImpl }).catch((err) => ({
            onChainVerified: false,
            rpcError: err.message,
          }))
        : Promise.resolve({ onChainVerified: false }),
    ]);

    if (!market && !onChain.onChainVerified) {
      return {
        mintAddress,
        status: "error",
        error: "Token not found on Solana DEXs or Mainnet RPC",
        durationMs: Date.now() - startedAt,
        auditedAt: new Date().toISOString(),
      };
    }

    const risk = computeSolanaRiskScore(market || {}, onChain || {});

    return {
      mintAddress,
      status: "ok",
      symbol: market?.symbol || "UNKNOWN",
      name: market?.name || mintAddress.slice(0, 8),
      safetyScore: risk.safetyScore,
      riskLevel: risk.riskLevel,
      priceUsd: market?.priceUsd ?? null,
      liquidityUsd: market?.liquidityUsd ?? null,
      fdvUsd: market?.fdvUsd ?? null,
      marketCapUsd: market?.marketCapUsd ?? null,
      volume24hUsd: market?.volume24hUsd ?? null,
      priceChange1hPct: market?.priceChange1hPct ?? null,
      priceChange24hPct: market?.priceChange24hPct ?? null,
      buys24h: market?.buys24h ?? null,
      sells24h: market?.sells24h ?? null,
      buySellRatio: market?.buySellRatio ?? null,
      pairAgeHours: market?.pairAgeHours ?? null,
      fdvToLiquidityRatio: risk.fdvToLiquidityRatio,
      volToLiquidityRatio: risk.volToLiquidityRatio,
      dexId: market?.dexId ?? null,
      poolAddress: market?.poolAddress ?? null,
      poolCount: market?.poolCount ?? 0,
      dexUrl: market?.dexUrl ?? `https://dexscreener.com/solana/${mintAddress}`,
      onChainVerified: Boolean(onChain?.onChainVerified),
      tokenProgram: onChain?.tokenProgram ?? null,
      isToken2022: Boolean(onChain?.isToken2022),
      mintAuthorityRevoked: onChain?.mintAuthorityRevoked ?? null,
      freezeAuthorityRevoked: onChain?.freezeAuthorityRevoked ?? null,
      mintAuthority: onChain?.mintAuthority ?? null,
      freezeAuthority: onChain?.freezeAuthority ?? null,
      decimals: onChain?.decimals ?? null,
      totalSupplyUi: onChain?.totalSupplyUi ?? null,
      token2022Extensions: onChain?.token2022Extensions ?? [],
      top1HolderPct: onChain?.top1HolderPct ?? null,
      top10HolderPct: onChain?.top10HolderPct ?? null,
      redFlags: risk.redFlags,
      greenFlags: risk.greenFlags,
      durationMs: Date.now() - startedAt,
      auditedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      mintAddress,
      status: "error",
      error: err.message || String(err),
      durationMs: Date.now() - startedAt,
      auditedAt: new Date().toISOString(),
    };
  }
}

export async function runSolanaIntelPipeline(options = {}, onItem = null) {
  const {
    mode = "audit_tokens",
    mintAddresses = [],
    maxPools = 10,
    minLiquidityUsd = 0,
    includeOnChainChecks = true,
    solanaRpcUrl = "",
    maxConcurrency = 3,
    fetchImpl = fetch,
  } = options;

  let targets = [];
  if (mode === "trending_pools" || mode === "new_pools") {
    targets = await fetchGeckoTerminalPools(mode, { maxPools, minLiquidityUsd, fetchImpl });
  } else {
    const seen = new Set();
    for (const m of mintAddresses || []) {
      const trimmed = String(m || "").trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        targets.push(trimmed);
      }
    }
  }

  let cursor = 0;
  let stopRequested = false;
  const results = [];

  async function worker() {
    while (!stopRequested) {
      const idx = cursor++;
      if (idx >= targets.length) break;
      const item = await auditSingleToken(targets[idx], { includeOnChainChecks, solanaRpcUrl, fetchImpl });
      results.push(item);
      if (onItem) {
        const cont = await onItem(item);
        if (cont === false) {
          stopRequested = true;
          break;
        }
      }
    }
  }

  const workers = Array.from({ length: Math.min(Math.max(1, maxConcurrency), Math.max(1, targets.length)) }, () => worker());
  await Promise.all(workers);
  return results;
}
