import { REAPER_MIN_LIQUIDITY_USD, selectPrimaryPool } from "@memelab/contracts";
import { describe, expect, it } from "vitest";
import {
  isEligibleSpot,
  parseBinanceExchangeInfo,
  parseBitgetSymbols,
} from "../../src/discovery/cex-source";
import { parseDexPairs, parseGeckoPools } from "../../src/discovery/aggregator-source";
import { parseMintFromAccount, parseTokenAccounts } from "../../src/discovery/solana-source";
import { tokenIdFor } from "../../src/services/discovery-service";

describe("CEX discovery filtering", () => {
  it("accepts only USDT spot, rejecting leveraged and anchored products", () => {
    expect(isEligibleSpot("BTC", "USDT")).toBe(true);
    expect(isEligibleSpot("ETH", "USDT")).toBe(true);
    expect(isEligibleSpot("BTC", "USDC")).toBe(false);
    expect(isEligibleSpot("BTCUP", "USDT")).toBe(false);
    expect(isEligibleSpot("UP", "USDT")).toBe(false);
    expect(isEligibleSpot("BTC", "BUSD")).toBe(false);
  });

  it("parses Binance exchangeInfo into candidates", () => {
    const candidates = parseBinanceExchangeInfo({
      symbols: [
        {
          symbol: "BTCUSDT",
          baseAsset: "BTC",
          quoteAsset: "USDT",
          status: "TRADING",
          isSpotTradingAllowed: true,
          isMarginTradingAllowed: true,
        },
        {
          symbol: "BTCUSDC",
          baseAsset: "BTC",
          quoteAsset: "USDC",
          status: "TRADING",
          isSpotTradingAllowed: true,
          isMarginTradingAllowed: true,
        },
        {
          symbol: "BTCUPUSDT",
          baseAsset: "BTCUP",
          quoteAsset: "USDT",
          status: "TRADING",
          isSpotTradingAllowed: true,
          isMarginTradingAllowed: true,
        },
      ],
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ symbol: "BTC", source: "binance", scope: "cex" });
  });

  it("parses Bitget spot symbols", () => {
    const candidates = parseBitgetSymbols([
      { symbol: "ETHUSDT", baseCoin: "ETH", quoteCoin: "USDT", status: "live", symbolType: "spot" },
      {
        symbol: "ETHUSDT",
        baseCoin: "ETH",
        quoteCoin: "USDT",
        status: "live",
        symbolType: "usdt-futures",
      },
    ]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].pool?.dex).toBe("bitget");
  });
});

describe("aggregator discovery parsing", () => {
  it("parses GeckoTerminal pools with program id mapping", () => {
    const candidates = parseGeckoPools([
      {
        id: "p1",
        attributes: {
          base_token_symbol: "WIF",
          base_token_address: "0xwif",
          quote_token_symbol: "SOL",
          quote_token_address: "0xsol",
          dex: "raydium",
          address: "0xpool1",
          reserves_usd: "12000",
        },
      },
      {
        id: "p2",
        attributes: {
          base_token_symbol: "BONK",
          base_token_address: "0xbonk",
          quote_token_symbol: "SOL",
          quote_token_address: "0xsol",
          dex: "unknown_dex",
          address: "0xpool2",
          reserves_usd: null,
        },
      },
    ]);
    expect(candidates).toHaveLength(2);
    expect(candidates[0].pool?.program_id).toContain("675kPX9");
    expect(candidates[0].pool?.liquidity_usd).toBe(12000);
    expect(candidates[1].pool?.program_id).toBeNull();
  });

  it("parses DEX Screener pairs", () => {
    const candidates = parseDexPairs([
      {
        baseToken: { symbol: "JUP", address: "0xjup" },
        quoteToken: { symbol: "USDC" },
        pairAddress: "0xpair",
        dexId: "orca",
        liquidity: { usd: 50000 },
      },
    ]);
    expect(candidates[0]).toMatchObject({ symbol: "JUP", mint: "0xjup" });
    expect(candidates[0].pool?.program_id).toContain("9WzDXw");
  });
});

describe("Solana discovery parsing", () => {
  it("extracts a mint from base58-encoded account bytes (SOL wrapped mint)", () => {
    // SOL wrapped mint 的 32 字节公钥的 base64 表示（SPL Token 账户前 32 字节 = mint）。
    const mintBytesBase64 = "BpuIV/6rgYT7aH9jRhjANdrEOdwa6ztVmKDwAAAAAAE=";
    const mint = parseMintFromAccount(mintBytesBase64);
    expect(mint).toBe("So11111111111111111111111111111111111111112");
    expect(parseMintFromAccount("!!!not-base64!!!")).toBeNull();
    expect(parseMintFromAccount(Buffer.from([1, 2, 3]).toString("base64"))).toBeNull();
  });

  it("parses token accounts into candidates", () => {
    const candidates = parseTokenAccounts([
      { pubkey: "a", account: { data: ["invalid-base64", "base64"], owner: "token" } },
    ]);
    expect(Array.isArray(candidates)).toBe(true);
  });
});

describe("discovery identity & primary pool", () => {
  it("builds stable token/pool ids", () => {
    expect(
      tokenIdFor({
        scope: "solana",
        symbol: "WIF",
        name: null,
        mint: "abc",
        decimals: null,
        pool: null,
        source: "geckoterminal",
      }),
    ).toBe("solana:abc");
    expect(
      tokenIdFor({
        scope: "cex",
        symbol: "btc",
        name: null,
        mint: null,
        decimals: null,
        pool: null,
        source: "binance",
      }),
    ).toBe("cex:BTC");
  });

  it("selects highest-liquidity pool as primary", () => {
    const pools = [
      { pool_id: "p1", liquidity_usd: 100 },
      { pool_id: "p2", liquidity_usd: 5000 },
      { pool_id: "p3", liquidity_usd: null },
    ];
    expect(selectPrimaryPool(pools)?.pool_id).toBe("p2");
    expect(REAPER_MIN_LIQUIDITY_USD).toBe(5000);
  });
});
