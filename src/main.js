import { Actor, log } from "apify";
import { runSolanaIntelPipeline } from "./auditor.js";

await Actor.init();

try {
  const input = (await Actor.getInput()) || {};
  const {
    mode = "audit_tokens",
    mintAddresses = [],
    maxPools = 10,
    minLiquidityUsd = 0,
    includeOnChainChecks = true,
    solanaRpcUrl = "",
    maxConcurrency = 3,
  } = input;

  let auditedCount = 0;
  let failedCount = 0;
  let budgetReached = false;

  log.info(`Starting Solana On-Chain Rug-Pull & DEX Intelligence Actor (mode=${mode})...`);

  await runSolanaIntelPipeline(
    {
      mode,
      mintAddresses: Array.isArray(mintAddresses) ? mintAddresses : [],
      maxPools: Math.min(50, Math.max(1, Number(maxPools) || 10)),
      minLiquidityUsd: Math.max(0, Number(minLiquidityUsd) || 0),
      includeOnChainChecks: Boolean(includeOnChainChecks),
      solanaRpcUrl: String(solanaRpcUrl || "").trim(),
      maxConcurrency: Math.min(10, Math.max(1, Number(maxConcurrency) || 3)),
    },
    async (record) => {
      if (record.status === "ok") {
        // Fair Pay-Per-Event billing: charge `token-audited` ONLY for valid audited tokens
        const chargeRes = await Actor.pushData(record, "token-audited");
        auditedCount += 1;
        log.info(
          `[OK] ${record.symbol} (${record.mintAddress.slice(0, 6)}...) | Safety=${record.safetyScore}/100 (${record.riskLevel}) | Liq=$${record.liquidityUsd ?? 0} | MintRevoked=${record.mintAuthorityRevoked}`,
        );
        if (chargeRes && chargeRes.eventChargeLimitReached) {
          budgetReached = true;
          log.warning("User maxTotalChargeUsd budget limit reached. Stopping gracefully.");
          return false;
        }
      } else {
        failedCount += 1;
        log.warning(`[SKIP/NO-CHARGE] ${record.mintAddress}: ${record.error}`);
      }
      return true;
    },
  );

  const summary = {
    mode,
    auditedCount,
    failedCount,
    budgetReached,
    finishedAt: new Date().toISOString(),
  };

  await Actor.setValue("SUMMARY", summary);
  log.info(`Finished Solana intelligence run: ${JSON.stringify(summary)}`);
} finally {
  await Actor.exit();
}
