import assert from "node:assert/strict";
import test from "node:test";
import { fetchOnChainMintIntel, isValidSolanaAddress, validateRpcUrl } from "../src/solana-rpc.js";
import { computeSolanaRiskScore } from "../src/scorer.js";
import { runSolanaIntelPipeline } from "../src/auditor.js";

test("Solana address and custom RPC SSRF validation", () => {
  assert.equal(isValidSolanaAddress("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"), true);
  assert.equal(isValidSolanaAddress("not-a-mint!"), false);
  assert.throws(() => validateRpcUrl("http://api.mainnet-beta.solana.com"), /https/);
  assert.throws(() => validateRpcUrl("https://127.0.0.1:8899"), /Blocked/);
  assert.throws(() => validateRpcUrl("https://169.254.169.254/rpc"), /Blocked/);
  assert.equal(validateRpcUrl(""), "https://api.mainnet-beta.solana.com");
});

test("computeSolanaRiskScore distinguishes safe bluechip tokens from honeypot/rug tokens", () => {
  const safe = computeSolanaRiskScore(
    { liquidityUsd: 5000000, fdvUsd: 50000000, volume24hUsd: 8000000, pairAgeHours: 4000, buys24h: 1200, sells24h: 1100 },
    { onChainVerified: true, mintAuthorityRevoked: true, freezeAuthorityRevoked: true, top1HolderPct: 12, top10HolderPct: 34, token2022Extensions: [] },
  );
  assert.equal(safe.riskLevel, "SAFE");
  assert.equal(safe.safetyScore, 100);
  assert.equal(safe.redFlags.length, 0);

  const rug = computeSolanaRiskScore(
    { liquidityUsd: 2500, fdvUsd: 1000000, volume24hUsd: 120000, pairAgeHours: 2, buys24h: 10, sells24h: 40 },
    {
      onChainVerified: true,
      mintAuthorityRevoked: false,
      freezeAuthorityRevoked: false,
      top1HolderPct: 55,
      top10HolderPct: 92,
      token2022Extensions: ["permanentDelegate"],
    },
  );
  assert.equal(rug.riskLevel, "CRITICAL");
  assert.equal(rug.safetyScore, 0);
  assert.ok(rug.redFlags.some((f) => f.includes("ACTIVE_MINT_AUTHORITY")));
  assert.ok(rug.redFlags.some((f) => f.includes("ACTIVE_FREEZE_AUTHORITY")));
  assert.ok(rug.redFlags.some((f) => f.includes("TOKEN_2022_PERMANENT_DELEGATE")));
});

test("fetchOnChainMintIntel parses SPL & Token-2022 RPC responses and computes Top-10 concentration", async () => {
  const mockFetch = async (_url, opts) => {
    const req = JSON.parse(opts.body);
    if (req.method === "getAccountInfo") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            value: {
              owner: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
              data: {
                parsed: {
                  type: "mint",
                  info: {
                    decimals: 6,
                    supply: "1000000000000",
                    mintAuthority: null,
                    freezeAuthority: "EvilFreezeAuth11111111111111111111111111111",
                    extensions: [{ extension: "transferHook" }],
                  },
                },
              },
            },
          },
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          value: [
            { address: "A", amount: "300000000000" },
            { address: "B", amount: "150000000000" },
          ],
        },
      }),
      { status: 200 },
    );
  };

  const intel = await fetchOnChainMintIntel("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", { fetchImpl: mockFetch });
  assert.equal(intel.onChainVerified, true);
  assert.equal(intel.isToken2022, true);
  assert.equal(intel.mintAuthorityRevoked, true);
  assert.equal(intel.freezeAuthorityRevoked, false);
  assert.equal(intel.top1HolderPct, 30);
  assert.equal(intel.top10HolderPct, 45);
  assert.deepEqual(intel.token2022Extensions, ["transferHook"]);
});

test("runSolanaIntelPipeline audits valid mints, deduplicates, and isolates invalid addresses", async () => {
  const mockFetch = async (url, opts) => {
    if (String(url).includes("dexscreener.com")) {
      return new Response(
        JSON.stringify({
          pairs: [
            {
              chainId: "solana",
              dexId: "orca",
              pairAddress: "QuoteTrapPool",
              baseToken: { address: "OtherToken11111111111111111111111111111111", symbol: "OTHER", name: "Other" },
              quoteToken: { address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP" },
              priceUsd: "999.99",
              liquidity: { usd: 90000000 },
              volume: { h24: 5000000 },
            },
            {
              chainId: "solana",
              dexId: "meteora",
              pairAddress: "ExoticFakeLiqPool",
              baseToken: { address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP", name: "Jupiter" },
              quoteToken: { address: "FakeExoticQuote11111111111111111111111111111", symbol: "FAKE" },
              priceUsd: "960.78",
              liquidity: { usd: 71900000 },
              volume: { h24: 700 },
            },
            {
              chainId: "solana",
              dexId: "raydium",
              pairAddress: "Pool123",
              url: "https://dexscreener.com/solana/pool123",
              baseToken: { address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP", name: "Jupiter" },
              quoteToken: { address: "So11111111111111111111111111111111111111112", symbol: "SOL" },
              priceUsd: "1.12",
              liquidity: { usd: 4200000 },
              fdv: 11200000000,
              volume: { h24: 18500000 },
              txns: { h24: { buys: 5000, sells: 4800 } },
              pairCreatedAt: Date.now() - 86400000 * 300,
            },
          ],
        }),
        { status: 200 },
      );
    }
    const req = JSON.parse(opts.body);
    if (req.method === "getAccountInfo") {
      return new Response(
        JSON.stringify({
          result: {
            value: {
              owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
              data: { parsed: { type: "mint", info: { decimals: 6, supply: "1000000000", mintAuthority: null, freezeAuthority: null } } },
            },
          },
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ result: { value: [{ amount: "100000000" }] } }), { status: 200 });
  };

  const out = await runSolanaIntelPipeline({
    mode: "audit_tokens",
    mintAddresses: ["JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", "bad!addr"],
    fetchImpl: mockFetch,
  });

  assert.equal(out.length, 2);
  const ok = out.find((x) => x.status === "ok");
  const err = out.find((x) => x.status === "error");
  assert.ok(ok);
  assert.equal(ok.symbol, "JUP");
  assert.equal(ok.priceUsd, 1.12);
  assert.equal(ok.safetyScore, 100);
  assert.equal(ok.riskLevel, "SAFE");
  assert.ok(err);
});
