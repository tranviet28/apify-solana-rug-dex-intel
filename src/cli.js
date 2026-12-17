import { runSolanaIntelPipeline } from "./auditor.js";

function parseArgs(argv) {
  const out = { mode: "audit_tokens", mintAddresses: [], maxPools: 5, includeOnChainChecks: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--mode" && argv[i + 1]) out.mode = argv[++i];
    else if (a === "--mints" && argv[i + 1]) out.mintAddresses.push(...argv[++i].split(",").map((s) => s.trim()).filter(Boolean));
    else if (a === "--max-pools" && argv[i + 1]) out.maxPools = Number(argv[++i]);
    else if (a === "--no-rpc") out.includeOnChainChecks = false;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const rows = await runSolanaIntelPipeline(args);

for (const r of rows) {
  if (r.status === "ok") {
    console.log(
      `[OK] ${r.symbol} (${r.mintAddress}) | Safety=${r.safetyScore}/100 [${r.riskLevel}] | Price=$${r.priceUsd} | Liq=$${r.liquidityUsd} | Vol24h=$${r.volume24hUsd} | MintRevoked=${r.mintAuthorityRevoked} | FreezeRevoked=${r.freezeAuthorityRevoked} | Top10=${r.top10HolderPct}% | Flags=${r.redFlags.length}`,
    );
  } else {
    console.log(`[ERR] ${r.mintAddress}: ${r.error}`);
  }
}
