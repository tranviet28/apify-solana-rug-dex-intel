/**
 * Deterministic Solana Rug-Pull & Liquidity Risk Engine (0-100 Safety Score).
 * Combines live on-chain SPL/Token-2022 authority checks with DEX market microstructure.
 */
export function computeSolanaRiskScore(market = {}, onChain = {}) {
  let score = 100;
  const redFlags = [];
  const greenFlags = [];

  // 1. On-Chain Mint & Freeze Authority Checks
  if (onChain.onChainVerified) {
    if (onChain.mintAuthorityRevoked === false) {
      score -= 30;
      redFlags.push("ACTIVE_MINT_AUTHORITY: Deployer can mint unlimited supply");
    } else if (onChain.mintAuthorityRevoked === true) {
      greenFlags.push("Mint authority revoked (immutable supply)");
    }

    if (onChain.freezeAuthorityRevoked === false) {
      score -= 25;
      redFlags.push("ACTIVE_FREEZE_AUTHORITY: Holder accounts can be frozen (honeypot risk)");
    } else if (onChain.freezeAuthorityRevoked === true) {
      greenFlags.push("Freeze authority revoked");
    }

    // Token-2022 dangerous extensions
    const exts = onChain.token2022Extensions || [];
    if (exts.some((e) => /permanentDelegate/i.test(e))) {
      score -= 35;
      redFlags.push("TOKEN_2022_PERMANENT_DELEGATE: Delegate can burn/transfer tokens from any wallet");
    }
    if (exts.some((e) => /transferHook/i.test(e))) {
      score -= 15;
      redFlags.push("TOKEN_2022_TRANSFER_HOOK: Custom program executes on every transfer");
    }

    // Whale concentration checks (note: LP/treasury pools may hold significant balances, so tier gracefully)
    if (typeof onChain.top1HolderPct === "number" && onChain.top1HolderPct > 40) {
      score -= 15;
      redFlags.push(`HIGH_TOP1_CONCENTRATION: Largest single account holds ${onChain.top1HolderPct}% of supply`);
    }
    if (typeof onChain.top10HolderPct === "number") {
      if (onChain.top10HolderPct > 80) {
        score -= 20;
        redFlags.push(`EXTREME_TOP10_CONCENTRATION: Top 10 accounts hold ${onChain.top10HolderPct}%`);
      } else if (onChain.top10HolderPct > 55) {
        score -= 10;
        redFlags.push(`ELEVATED_TOP10_CONCENTRATION: Top 10 accounts hold ${onChain.top10HolderPct}%`);
      } else {
        greenFlags.push(`Healthy holder distribution (Top 10 = ${onChain.top10HolderPct}%)`);
      }
    }
  }

  // 2. DEX Liquidity & Valuation Ratio Checks
  const liq = Number(market.liquidityUsd || 0);
  const fdv = Number(market.fdvUsd || 0);
  const vol24h = Number(market.volume24hUsd || 0);

  if (liq < 5000) {
    score -= 30;
    redFlags.push(`CRITICAL_LOW_LIQUIDITY: Only $${liq.toLocaleString("en-US")} total DEX liquidity`);
  } else if (liq < 25000) {
    score -= 15;
    redFlags.push(`LOW_LIQUIDITY: $${liq.toLocaleString("en-US")} DEX liquidity (high slippage risk)`);
  } else if (liq >= 250000) {
    greenFlags.push(`Deep DEX liquidity ($${Math.round(liq).toLocaleString("en-US")})`);
  }

  const fdvToLiquidityRatio = liq > 0 && fdv > 0 ? Number((fdv / liq).toFixed(2)) : null;
  if (fdvToLiquidityRatio !== null && fdvToLiquidityRatio > 100 && liq < 500000) {
    score -= 12;
    redFlags.push(`THIN_LIQUIDITY_VS_FDV: FDV/Liquidity ratio is ${fdvToLiquidityRatio}x`);
  }

  const volToLiquidityRatio = liq > 0 ? Number((vol24h / liq).toFixed(2)) : null;
  if (volToLiquidityRatio !== null && volToLiquidityRatio > 30 && liq < 50000) {
    score -= 10;
    redFlags.push(`WASH_VOLUME_ANOMALY: 24h volume is ${volToLiquidityRatio}x thin liquidity`);
  }

  if (typeof market.pairAgeHours === "number" && market.pairAgeHours < 24) {
    score -= 10;
    redFlags.push(`NEW_POOL_WARNING: Primary pool is only ${market.pairAgeHours}h old`);
  }

  if ((market.sells24h || 0) >= 20 && (market.buys24h || 0) > 0 && market.sells24h > market.buys24h * 2.5) {
    score -= 10;
    redFlags.push(`HEAVY_SELL_PRESSURE: ${market.sells24h} sells vs ${market.buys24h} buys (24h)`);
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const riskLevel = score >= 80 ? "SAFE" : score >= 60 ? "CAUTION" : score >= 35 ? "HIGH_RISK" : "CRITICAL";

  return {
    safetyScore: score,
    riskLevel,
    fdvToLiquidityRatio,
    volToLiquidityRatio,
    redFlags,
    greenFlags,
  };
}
