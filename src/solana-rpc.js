const DEFAULT_RPC_URL = "https://api.mainnet-beta.solana.com";
const BASE58_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

export function isValidSolanaAddress(addr) {
  return typeof addr === "string" && BASE58_MINT_RE.test(addr.trim());
}

export function validateRpcUrl(rawUrl) {
  if (!rawUrl || !rawUrl.trim()) return DEFAULT_RPC_URL;
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "https:") {
    throw new Error("Custom Solana RPC URL must use https://");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error(`Blocked private RPC host: ${host}`);
  }
  return parsed.toString();
}

async function rpcCall(rpcUrl, method, params, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const res = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "ApifySolanaRugIntel/1.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Solana RPC HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json.error) {
    throw new Error(`Solana RPC error: ${json.error.message || JSON.stringify(json.error)}`);
  }
  return json.result;
}

/**
 * Queries live Solana Mainnet RPC for mint/freeze authority, Token-2022 extensions,
 * and Top-1 / Top-10 holder concentration.
 */
export async function fetchOnChainMintIntel(mintAddress, { rpcUrl = DEFAULT_RPC_URL, fetchImpl = fetch } = {}) {
  if (!isValidSolanaAddress(mintAddress)) {
    throw new Error(`Invalid Base58 Solana mint address: ${mintAddress}`);
  }
  const safeRpc = validateRpcUrl(rpcUrl);

  const [acctResult, largestResult] = await Promise.all([
    rpcCall(safeRpc, "getAccountInfo", [mintAddress, { encoding: "jsonParsed" }], { fetchImpl }),
    rpcCall(safeRpc, "getTokenLargestAccounts", [mintAddress], { fetchImpl }).catch(() => null),
  ]);

  const val = acctResult && acctResult.value;
  if (!val || !val.data || !val.data.parsed || val.data.parsed.type !== "mint") {
    return {
      onChainVerified: false,
      tokenProgram: val ? val.owner : null,
      isToken2022: false,
      mintAuthority: null,
      freezeAuthority: null,
      mintAuthorityRevoked: null,
      freezeAuthorityRevoked: null,
      decimals: null,
      totalSupplyUi: null,
      token2022Extensions: [],
      top1HolderPct: null,
      top10HolderPct: null,
    };
  }

  const info = val.data.parsed.info || {};
  const owner = val.owner || "";
  const isToken2022 = owner === TOKEN_2022_PROGRAM;
  const rawSupply = Number(info.supply || 0);
  const decimals = Number(info.decimals || 0);
  const totalSupplyUi = decimals >= 0 ? rawSupply / 10 ** decimals : rawSupply;

  const extensions = Array.isArray(info.extensions)
    ? info.extensions.map((ext) => (typeof ext === "string" ? ext : ext.extension)).filter(Boolean)
    : [];

  let top1HolderPct = null;
  let top10HolderPct = null;
  if (largestResult && Array.isArray(largestResult.value) && rawSupply > 0) {
    const accounts = largestResult.value.slice(0, 10);
    const amounts = accounts.map((a) => Number(a.amount || 0));
    if (amounts.length > 0) {
      top1HolderPct = Number(((amounts[0] / rawSupply) * 100).toFixed(2));
      const sum10 = amounts.reduce((acc, x) => acc + x, 0);
      top10HolderPct = Number(((sum10 / rawSupply) * 100).toFixed(2));
    }
  }

  return {
    onChainVerified: true,
    tokenProgram: owner === SPL_TOKEN_PROGRAM ? "SPL-Token" : isToken2022 ? "Token-2022" : owner,
    isToken2022,
    mintAuthority: info.mintAuthority || null,
    freezeAuthority: info.freezeAuthority || null,
    mintAuthorityRevoked: info.mintAuthority === null,
    freezeAuthorityRevoked: info.freezeAuthority === null,
    decimals,
    totalSupplyUi: Number.isFinite(totalSupplyUi) ? Number(totalSupplyUi.toFixed(4)) : null,
    token2022Extensions: extensions,
    top1HolderPct,
    top10HolderPct,
  };
}
