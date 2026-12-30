import { describe, expect, it } from "vitest";
import {
  binanceFuturesProvider,
  bitgetFuturesProvider,
  bitgetProvider,
  cnbcQuoteProvider,
  deribitProvider,
  gateioProvider,
  makeProviderRequest,
  mexcProvider,
  NoLastTrade,
  okxOptionsProvider,
  safetradeProvider,
  SymbolNotFound,
  yahooFinanceProvider,
} from "../../src/providers";
import { parseTicker as parseBinanceFutures } from "../../src/providers/binance-futures";
import { parseTicker as parseBitgetFutures } from "../../src/providers/bitget-futures";
import { parseQuoteTime, parseTicker as parseCnbc } from "../../src/providers/cnbc-quote";
import { parseTicker as parseDeribit } from "../../src/providers/deribit";
import { parseTicker as parseGateio } from "../../src/providers/gateio";
import { parseTicker as parseMexc } from "../../src/providers/mexc";
import { parseTicker as parseOkx } from "../../src/providers/okx-options";
import { parseTicker as parseOkxSwap } from "../../src/providers/okx-swap";
import { marketIdForSymbol, parseTicker as parseSafetrade } from "../../src/providers/safetrade";
import { parseTicker as parseTwelveData } from "../../src/providers/twelve-data";
import { parseTicker as parseYahoo } from "../../src/providers/yahoo-finance";

const NOW = 1_800_000_000_000;
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("G1 multi-asset provider parsers (real upstream shapes)", () => {
  it("parses crypto perpetual tickers with mark price and funding rate", () => {
    const binance = parseBinanceFutures(
      {
        symbol: "BTCUSDT",
        openPrice: "47944.60",
        highPrice: "49299.90",
        lowPrice: "47916.70",
        lastPrice: "48489.30",
        volume: "194543.649",
        quoteVolume: "9463206954.16",
        closeTime: NOW,
      },
      NOW,
    );
    expect(binance).toMatchObject({
      symbol: "BTC/USDT",
      source: "binance_futures",
      assetClass: "crypto_perp",
      last: 48489.3,
      quality: "fresh",
    });

    const bitget = parseBitgetFutures(
      {
        code: "00000",
        msg: "success",
        data: [
          {
            symbol: "BTCUSDT",
            lastPr: "48499.5",
            open24h: "47975.6",
            high24h: "49290.4",
            low24h: "47918.4",
            baseVolume: "39268.9307",
            quoteVolume: "1910192197.8496",
            bidPr: "48499.5",
            askPr: "48499.6",
            ts: String(NOW),
            markPrice: "48499.5",
            fundingRate: "-0.000022",
            holdingAmount: "38167.857",
          },
        ],
      },
      NOW,
    );
    expect(bitget).toMatchObject({
      symbol: "BTC/USDT",
      source: "bitget_futures",
      assetClass: "crypto_perp",
      last: 48499.5,
      markPrice: 48499.5,
      fundingRate: -0.000022,
      openInterest: 38167.857,
      quality: "fresh",
    });

    const okxSwap = parseOkxSwap(
      {
        code: "0",
        msg: "",
        data: [
          {
            instType: "SWAP",
            instId: "BTC-USDT-SWAP",
            last: "48680.1",
            askPx: "48680.1",
            bidPx: "48680",
            open24h: "48194.8",
            high24h: "49300",
            low24h: "48060.8",
            vol24h: "11103783.38",
            ts: String(NOW),
          },
        ],
      },
      NOW,
    );
    expect(okxSwap).toMatchObject({
      symbol: "BTC-USDT-SWAP",
      source: "okx_swap",
      assetClass: "crypto_perp",
      last: 48680.1,
      quality: "fresh",
    });
  });

  it("parses equity tickers from Yahoo chart meta and CNBC quote", () => {
    const yahoo = parseYahoo(
      {
        chart: {
          result: [
            {
              meta: {
                symbol: "AAPL",
                instrumentType: "EQUITY",
                regularMarketPrice: 343.76,
                regularMarketTime: NOW / 1000,
                regularMarketDayHigh: 347.99,
                regularMarketDayLow: 342.71,
                chartPreviousClose: 337.76,
                regularMarketVolume: 22678170,
                currency: "USD",
              },
            },
          ],
          error: null,
        },
      },
      NOW,
    );
    expect(yahoo).toMatchObject({
      symbol: "AAPL",
      source: "yahoo_finance",
      assetClass: "equity",
      last: 343.76,
      quality: "fresh",
      volume: 22678170,
    });

    const cnbc = parseCnbc(
      {
        FormattedQuoteResult: {
          FormattedQuote: [
            {
              symbol: "AAPL",
              exchange: "NASDAQ",
              last: "343.76",
              open: "0.00",
              high: "0.00",
              low: "0.00",
              volume: "19,286,314",
              last_time: "2026-12-28",
              curmktstatus: "REG_MKT",
            },
          ],
        },
      },
      NOW,
    );
    expect(cnbc).toMatchObject({
      symbol: "AAPL",
      source: "cnbc_quote",
      assetClass: "equity",
      last: 343.76,
      open: null,
      high: null,
      low: null,
      volume: 19286314,
    });
    expect(parseQuoteTime("2026-12-29T03:17:12.432-0500")).toBeGreaterThan(0);
    expect(parseQuoteTime("not-a-date")).toBeNull();

    // 展示用时间字符串不可解析时以观测时刻兜底，不臆造价格或历史时间戳。
    const cnbcFallback = parseCnbc(
      {
        FormattedQuoteResult: {
          FormattedQuote: [
            {
              symbol: "AAPL",
              exchange: "NASDAQ",
              last: "343.76",
              open: "0.00",
              high: "0.00",
              low: "0.00",
              volume: "19,286,314",
              last_time: "--",
              curmktstatus: "REG_MKT",
            },
          ],
        },
      },
      NOW,
    );
    expect(cnbcFallback).toMatchObject({ last: 343.76, timestamp: NOW, quality: "fresh" });
    expect(parseQuoteTime("12/28/26 EST")).toBeGreaterThan(0);

    const twelve = parseTwelveData(
      {
        symbol: "AAPL",
        exchange: "NASDAQ",
        currency: "USD",
        datetime: "2026-12-28",
        timestamp: NOW / 1000,
        open: "346.92001",
        high: "347.98999",
        low: "342.70001",
        close: "343.76001",
        volume: "22979000",
        status: "ok",
      },
      NOW,
    );
    expect(twelve).toMatchObject({
      symbol: "AAPL",
      source: "twelve_data",
      assetClass: "equity",
      last: 343.76001,
      quality: "fresh",
    });
  });

  it("parses option tickers from Deribit and OKX without synthesizing last price", () => {
    const deribit = parseDeribit(
      {
        jsonrpc: "2.0",
        result: {
          timestamp: NOW,
          state: "open",
          instrument_name: "BTC-30DEC26-48000-C",
          last_price: 0.018,
          mark_price: 0.0174,
          best_bid_price: 0.017,
          best_ask_price: 0.018,
          index_price: 48496.97,
          underlying_price: 48496.33,
          open_interest: 12.5,
          stats: { high: 0.02, low: 0.015, volume: 50.1 },
        },
      },
      NOW,
    );
    expect(deribit).toMatchObject({
      symbol: "BTC-30DEC26-48000-C",
      source: "deribit",
      assetClass: "derivative",
      last: 0.018,
      markPrice: 0.0174,
      openInterest: 12.5,
      quality: "fresh",
    });

    const okx = parseOkx(
      {
        code: "0",
        msg: "",
        data: [
          {
            instType: "OPTION",
            instId: "BTC-USD-261230-48000-C",
            last: "0.0155",
            askPx: "0.017",
            bidPx: "0.0175",
            open24h: "0.014",
            high24h: "0.018",
            low24h: "0.013",
            vol24h: "2528",
            ts: String(NOW),
          },
        ],
      },
      NOW,
    );
    expect(okx).toMatchObject({
      symbol: "BTC-USD-261230-48000-C",
      source: "okx_options",
      assetClass: "derivative",
      last: 0.0155,
      volume: 2528,
      quality: "fresh",
    });
  });

  it("parses additional crypto spot sources Gate.io and MEXC", () => {
    const gateio = parseGateio(
      {
        currency_pair: "PRL_USDT",
        last: "0.05378",
        highest_bid: "0.05363",
        lowest_ask: "0.05373",
        base_volume: "3983621",
        quote_volume: "205223.97561",
        high_24h: "0.05467",
        low_24h: "0.04834",
      },
      NOW,
    );
    expect(gateio).toMatchObject({
      symbol: "PRL/USDT",
      source: "gateio",
      assetClass: "crypto_spot",
      last: 0.05378,
      quality: "fresh",
    });

    const mexc = parseMexc(
      {
        symbol: "PRLUSDT",
        openPrice: "0.04914",
        highPrice: "0.05454",
        lowPrice: "0.0483",
        lastPrice: "0.05369",
        volume: "1114691.18",
        quoteVolume: "58321.90289",
        bidPrice: "0.05362",
        askPrice: "0.05373",
        closeTime: NOW,
      },
      NOW,
    );
    expect(mexc).toMatchObject({
      symbol: "PRL/USDT",
      source: "mexc",
      assetClass: "crypto_spot",
      last: 0.05369,
      quality: "fresh",
    });
  });

  it("parses SafeTrade tickers and maps PRL alias to PEARL market ids", () => {
    expect(marketIdForSymbol("PRL/USDT")).toBe("pearlusdt");
    expect(marketIdForSymbol("PRL/BTC")).toBe("pearlbtc");
    expect(marketIdForSymbol("QUANTUS/USDT")).toBe("quantususdt");
    expect(marketIdForSymbol("QTC/USDT")).toBe("qtcusdt");

    const pearl = parseSafetrade(
      {
        id: "pearlusdt",
        name: "PEARL/USDT",
        base_unit: "pearl",
        quote_unit: "usdt",
        avg_price: "1.3406",
        high: "1.38",
        last: "1.3203",
        low: "1.3",
        open: "1.3352",
        price_change_percent: "-1.12%",
        volume: "685232.63028491",
        amount: "510815.1793",
      },
      NOW,
    );
    expect(pearl).toMatchObject({
      symbol: "PEARL/USDT",
      source: "safetrade",
      assetClass: "crypto_spot",
      timestamp: NOW,
      open: 1.3352,
      high: 1.38,
      low: 1.3,
      last: 1.3203,
      volume: 510815.1793,
      quoteVolume: 685232.63028491,
      quality: "fresh",
    });

    const quantus = parseSafetrade(
      {
        id: "quantususdt",
        name: "QUANTUS/USDT",
        base_unit: "quantus",
        quote_unit: "usdt",
        avg_price: "16.522",
        high: "17.221",
        last: "15.808",
        low: "15.808",
        open: "16.88",
        price_change_percent: "-6.35%",
        volume: "34270.61728",
        amount: "2069.243",
      },
      NOW,
    );
    expect(quantus).toMatchObject({
      symbol: "QUANTUS/USDT",
      last: 15.808,
      volume: 2069.243,
      quoteVolume: 34270.61728,
    });

    const qtc = parseSafetrade(
      {
        id: "qtcusdt",
        name: "QTC/USDT",
        base_unit: "qtc",
        quote_unit: "usdt",
        avg_price: "0.3242",
        high: "0.3695",
        last: "0.3167",
        low: "0.3",
        open: "0.3003",
        price_change_percent: "+5.46%",
        volume: "6820.69773572",
        amount: "21069.5891",
      },
      NOW,
    );
    expect(qtc).toMatchObject({
      symbol: "QTC/USDT",
      source: "safetrade",
      assetClass: "crypto_spot",
      last: 0.3167,
      volume: 21069.5891,
      quoteVolume: 6820.69773572,
      quality: "fresh",
    });
  });
});

describe("G1 asset-class-aware freshness", () => {
  it("marks closed-market equity quotes stale instead of invalid while crypto keeps 5m stale window", () => {
    const now = NOW;
    const yesterday = now - 24 * 60 * 60 * 1000;
    const equity = parseTwelveData(
      {
        symbol: "AAPL",
        exchange: "NASDAQ",
        currency: "USD",
        datetime: "2026-12-28",
        timestamp: yesterday / 1000,
        open: "346.92",
        high: "347.99",
        low: "342.70",
        close: "343.76",
        volume: "22979000",
        status: "ok",
      },
      now,
    );
    expect(equity.quality).toBe("stale");

    const tooOld = parseTwelveData(
      {
        symbol: "AAPL",
        exchange: "NASDAQ",
        currency: "USD",
        datetime: "2026-01-01",
        timestamp: (now - 8 * 24 * 60 * 60 * 1000) / 1000,
        open: "1",
        high: "1",
        low: "1",
        close: "1",
        volume: "1",
        status: "ok",
      },
      now,
    );
    expect(tooOld.quality).toBe("invalid");

    const crypto = parseMexc(
      {
        symbol: "ETHUSDT",
        openPrice: "1500",
        highPrice: "1600",
        lowPrice: "1490",
        lastPrice: "1555",
        volume: "100",
        quoteVolume: "155500",
        bidPrice: "1554",
        askPrice: "1556",
        closeTime: yesterday,
      },
      now,
    );
    expect(crypto.quality).toBe("invalid");
  });
});

describe("G1 multi-asset provider failure honesty", () => {
  it("maps unlisted pairs to SYMBOL_NOT_FOUND and empty last trades to NO_LAST_TRADE", async () => {
    await expect(
      mexcProvider.fetchTicker({
        ...makeProviderRequest(async () => jsonResponse({ code: -1121, msg: "invalid symbol" }), {
          now: () => NOW,
        }),
        symbol: "QUANTUS/USDT",
      }),
    ).rejects.toBeInstanceOf(SymbolNotFound);

    await expect(
      gateioProvider.fetchTicker({
        ...makeProviderRequest(async () => jsonResponse([]), { now: () => NOW }),
        symbol: "PRL/BTC",
      }),
    ).rejects.toBeInstanceOf(SymbolNotFound);

    await expect(
      bitgetProvider.fetchTicker({
        ...makeProviderRequest(
          async () =>
            jsonResponse(
              { code: "40034", msg: "Parameter PRLBTC does not exist", data: null },
              400,
            ),
          { now: () => NOW },
        ),
        symbol: "PRL/BTC",
      }),
    ).rejects.toBeInstanceOf(SymbolNotFound);

    await expect(
      bitgetProvider.fetchTicker({
        ...makeProviderRequest(
          async () =>
            jsonResponse(
              { code: "40034", msg: "Parameter QUANTUSUSDT does not exist", data: null },
              400,
            ),
          { now: () => NOW },
        ),
        symbol: "QUANTUS/USDT",
      }),
    ).rejects.toBeInstanceOf(SymbolNotFound);

    await expect(
      binanceFuturesProvider.fetchTicker({
        ...makeProviderRequest(async () => jsonResponse({ code: -1121, msg: "Invalid symbol." }), {
          now: () => NOW,
        }),
        symbol: "UNKNOWN/USDT",
      }),
    ).rejects.toBeInstanceOf(SymbolNotFound);

    await expect(
      okxOptionsProvider.fetchTicker({
        ...makeProviderRequest(
          async () =>
            jsonResponse({
              code: "0",
              data: [{ instType: "OPTION", instId: "BTC-USD-261230-43000-C", last: "" }],
            }),
          { now: () => NOW },
        ),
        symbol: "BTC-USD-261230-43000-C",
      }),
    ).rejects.toBeInstanceOf(NoLastTrade);

    await expect(
      deribitProvider.fetchTicker({
        ...makeProviderRequest(
          async () =>
            jsonResponse({
              jsonrpc: "2.0",
              result: {
                timestamp: NOW,
                state: "open",
                instrument_name: "BTC-30DEC26-43000-C",
                last_price: null,
              },
            }),
          { now: () => NOW },
        ),
        symbol: "BTC-30DEC26-43000-C",
      }),
    ).rejects.toBeInstanceOf(NoLastTrade);

    await expect(
      safetradeProvider.fetchTicker({
        ...makeProviderRequest(async () => jsonResponse({ status: "not found" }, 404), {
          now: () => NOW,
        }),
        symbol: "UNKNOWN/USDT",
      }),
    ).rejects.toBeInstanceOf(SymbolNotFound);
  });

  it("sends browser-like headers to pass SafeTrade Cloudflare check", async () => {
    let seenHeaders: HeadersInit | undefined;
    const ticker = await safetradeProvider.fetchTicker({
      ...makeProviderRequest(
        async (_input, init) => {
          seenHeaders = init?.headers;
          return jsonResponse({
            id: "pearlusdt",
            name: "PEARL/USDT",
            base_unit: "pearl",
            quote_unit: "usdt",
            last: "1.3203",
            open: "1.3352",
            high: "1.38",
            low: "1.3",
            volume: "685232.63",
            amount: "510815.18",
          });
        },
        { now: () => NOW },
      ),
      symbol: "PRL/USDT",
    });
    expect(ticker).toMatchObject({ symbol: "PEARL/USDT", last: 1.3203 });
    expect(seenHeaders).toMatchObject({
      "User-Agent": expect.stringContaining("Mozilla/5.0"),
      Accept: "application/json",
    });
  });

  it("redacts raw upstream payloads and passes browser headers where required", async () => {
    let seenHeaders: HeadersInit | undefined;
    const fetchImpl = async (_input: string | URL | Request, init?: RequestInit) => {
      seenHeaders = init?.headers;
      return jsonResponse({
        chart: {
          result: [
            {
              meta: {
                symbol: "AAPL",
                instrumentType: "EQUITY",
                regularMarketPrice: 343.76,
                regularMarketTime: NOW / 1000,
                apiKey: "secret-should-be-redacted",
                currency: "USD",
              },
            },
          ],
          error: null,
        },
      });
    };
    const ticker = await yahooFinanceProvider.fetchTicker({
      ...makeProviderRequest(fetchImpl, { now: () => NOW }),
      symbol: "AAPL",
    });
    expect(seenHeaders).toMatchObject({ "User-Agent": expect.any(String) });
    expect(ticker.raw).toContain("[REDACTED]");
    expect(ticker.raw).not.toContain("secret-should-be-redacted");
    expect(Object.keys(bitgetFuturesProvider.describe.capabilities)).toEqual([
      "ticker",
      "ohlcv",
      "orderBook",
      "trades",
    ]);
    expect(cnbcQuoteProvider.describe.assetClass).toBe("equity");
  });
});
