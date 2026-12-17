# Solana On-Chain Rug-Pull, Whale & DEX Liquidity Intelligence (MCP Ready)

Audit any **Solana SPL / Token-2022 mint address** or scan live **trending & newly launched Solana DEX pools** (Raydium, Meteora, Orca, PumpSwap) with direct **Solana Mainnet JSON-RPC verification** (`mintAuthority`, `freezeAuthority`, Token-2022 dangerous extensions like `PermanentDelegate` / `TransferHook`, and Top-10 holder whale concentration) combined with live DexScreener & GeckoTerminal market microstructure.

Designed for **AI Crypto Trading Agents (Apify MCP Server, ElizaOS, n8n, Make)**, **Telegram Alert Bots**, and **DeFi Risk Pipelines**—running in lightweight `256–512 MB` memory with **zero paid third-party API keys** and **fair Pay-Per-Event billing** (`token-audited` charged only on successful audits).

---

## Modes Supported

1. **`audit_tokens`**: Pass any array of Solana Base58 mint addresses (e.g., `JUP`, `BONK`, or freshly launched memecoins) to retrieve full DEX liquidity + direct Solana Mainnet RPC safety scoring.
2. **`trending_pools`**: Fetch live trending Solana DEX pools from GeckoTerminal and enrich each pool's base token with on-chain authority & Top-10 whale checks.
3. **`new_pools`**: Screen newly created Solana DEX pools in real time to flag active mint/freeze honeypots, thin liquidity, or wash volume before execution.

---

## Example Input JSON

```json
{
  "mode": "audit_tokens",
  "mintAddresses": [
    "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"
  ],
  "includeOnChainChecks": true,
  "maxConcurrency": 3
}
```

## Example Output Item

```json
{
  "mintAddress": "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  "status": "ok",
  "symbol": "JUP",
  "name": "Jupiter",
  "safetyScore": 100,
  "riskLevel": "SAFE",
  "priceUsd": 0.85,
  "liquidityUsd": 4200000,
  "volume24hUsd": 18500000,
  "onChainVerified": true,
  "tokenProgram": "SPL-Token",
  "mintAuthorityRevoked": true,
  "freezeAuthorityRevoked": true,
  "top10HolderPct": 34.2,
  "redFlags": [],
  "greenFlags": [
    "Mint authority revoked (immutable supply)",
    "Freeze authority revoked",
    "Deep DEX liquidity ($4,200,000)"
  ]
}
```

## Pay-Per-Event Monetization (`token-audited`)
- Charged **only** when a Solana token/pool is successfully audited (`status === "ok"`). Invalid mints or failed lookups incur **$0.00**.
- Recommended Apify Store PPE price: **`$0.008` per audited token** (`$8 / 1,000` on-chain + DEX audits).

## Local Development & Tests

```bash
npm install
npm test
npm run demo:local
```
