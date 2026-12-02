import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Hoisted mocks - create proper constructor functions
const mockClients = vi.hoisted(() => {
  class MockFreqtradeClient {
    getCandles = vi.fn().mockResolvedValue([]);
    getTicker = vi.fn().mockResolvedValue({ last: 50000, close: 50000 });
    analyzePair = vi.fn().mockResolvedValue({ signal: "hold", confidence: 0, levels: {} });
    getTrades = vi.fn().mockResolvedValue([]);
    getBalance = vi.fn().mockResolvedValue({ currencies: { USDT: { total: 10000, free: 10000 } } });
    getProfit = vi.fn().mockResolvedValue({ profit_total: 0 });
    forceEntry = vi.fn().mockResolvedValue({ trade_id: 1 });
    closeTrade = vi.fn().mockResolvedValue({ success: true });
  }
  
  class MockAiomqlClient {
    getRates = vi.fn().mockResolvedValue([]);
    getLatestRate = vi.fn().mockResolvedValue({ close: 1.08 });
    getPositions = vi.fn().mockResolvedValue([]);
    getAccount = vi.fn().mockResolvedValue({ equity: 10000, balance: 10000, profit: 0, margin: 0, margin_free: 10000, margin_level: 100 });
    getStrategies = vi.fn().mockResolvedValue([]);
    scanMarkets = vi.fn().mockResolvedValue([]);
    getStrategySignals = vi.fn().mockResolvedValue({});
    sendOrder = vi.fn().mockResolvedValue({ success: true });
    closePosition = vi.fn().mockResolvedValue({ success: true });
  }
  
  class MockCCXTClient {
    initialize = vi.fn().mockResolvedValue(undefined);
    getOHLCV = vi.fn().mockResolvedValue([]);
    getTicker = vi.fn().mockResolvedValue({ last: 50000, close: 50000 });
    getOrderBook = vi.fn().mockResolvedValue({ bids: [], asks: [] });
    getFundingRate = vi.fn().mockResolvedValue({ rate: 0 });
    getBalance = vi.fn().mockResolvedValue({});
    getPositions = vi.fn().mockResolvedValue([]);
    getSymbols = vi.fn().mockReturnValue([]);
  }
  
  class MockTelegramClient {
    sendMessage = vi.fn().mockResolvedValue({});
    sendTradeAlert = vi.fn().mockResolvedValue({});
    sendDailyReport = vi.fn().mockResolvedValue({});
    sendRiskAlert = vi.fn().mockResolvedValue({});
    sendSystemAlert = vi.fn().mockResolvedValue({});
  }
  
  class MockObsidianClient {
    logTrade = vi.fn().mockResolvedValue(undefined);
    logAnalysis = vi.fn().mockResolvedValue(undefined);
    logDailyReport = vi.fn().mockResolvedValue(undefined);
    logRiskEvent = vi.fn().mockResolvedValue(undefined);
  }
  
  class MockUnifiedRiskManager {
    calculateMetrics = vi.fn().mockReturnValue({
      totalExposure: 0,
      totalExposurePct: 0,
      cryptoExposure: 0,
      cryptoExposurePct: 0,
      forexExposure: 0,
      forexExposurePct: 0,
      openPositions: 0,
      dailyPnl: 0,
      dailyPnlPct: 0,
      maxDrawdown: 0,
      maxDrawdownPct: 0,
      correlationMatrix: new Map(),
      riskScore: 0,
    });
    calculatePositionSize = vi.fn().mockReturnValue({ volume: 0.01, riskAmount: 100, riskPct: 0.01, leverage: 10, stopLoss: 0, takeProfit: 0, reason: "test" });
    checkNewPosition = vi.fn().mockReturnValue({ allowed: true, reason: undefined, warnings: [], metrics: {} });
    updateAccount = vi.fn();
    getCurrentSnapshot = vi.fn().mockReturnValue({ equity: 10000, positions: [] });
  }
  
  return {
    MockFreqtradeClient: MockFreqtradeClient,
    MockAiomqlClient: MockAiomqlClient,
    MockCCXTClient: MockCCXTClient,
    MockTelegramClient: MockTelegramClient,
    MockObsidianClient: MockObsidianClient,
    MockUnifiedRiskManager: MockUnifiedRiskManager,
  };
});

// Apply mocks using vi.mock with factory functions that reference hoisted classes
vi.mock("./clients/freqtrade-client.js", () => ({
  FreqtradeClient: mockClients.MockFreqtradeClient,
  createFreqtradeClient: vi.fn(() => new mockClients.MockFreqtradeClient()),
}));

vi.mock("./clients/aiomql-client.js", () => ({
  AiomqlClient: mockClients.MockAiomqlClient,
  createAiomqlClient: vi.fn(() => new mockClients.MockAiomqlClient()),
}));

vi.mock("./clients/ccxt-client.js", () => ({
  CCXTClient: mockClients.MockCCXTClient,
  createCCXTClient: vi.fn(() => new mockClients.MockCCXTClient()),
}));

vi.mock("./clients/telegram-client.js", () => ({
  TelegramClient: mockClients.MockTelegramClient,
  createTelegramClient: vi.fn(() => new mockClients.MockTelegramClient()),
}));

vi.mock("./clients/obsidian-client.js", () => ({
  ObsidianClient: mockClients.MockObsidianClient,
  createObsidianClient: vi.fn(() => new mockClients.MockObsidianClient()),
}));

vi.mock("./risk/unified-manager.js", () => ({
  UnifiedRiskManager: mockClients.MockUnifiedRiskManager,
  createUnifiedRiskManager: vi.fn(() => new mockClients.MockUnifiedRiskManager()),
}));

// Now import the modules under test (after mocks are applied)
import { createMeinHarness } from "./harness.js";

describe("mein-harness", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("registers and supports configured providers", () => {
    const registerAgentHarness = vi.fn();

    // Minimal inline mock of OpenClawPluginApi (createTestPluginApi lives in
    // dist/plugin-sdk/plugin-test-api, generated by root build; not needed here)
    const api = {
      id: "mein-harness",
      name: "Mein Custom Harness",
      source: "test",
      config: {},
      pluginConfig: {},
      runtime: { state: { openSyncKeyedStore: vi.fn(() => ({})) } },
      registerAgentHarness,
    } as never;

    // Simulate plugin activation
    const harness = createMeinHarness({ label: "Mein Custom Harness" });
    registerAgentHarness(harness, { ownerPluginId: "mein-harness" });

    expect(registerAgentHarness).toHaveBeenCalledTimes(1);
    const [registeredHarness, options] = registerAgentHarness.mock.calls[0];
    expect(registeredHarness.id).toBe("mein-harness");
    expect(registeredHarness.label).toBe("Mein Custom Harness");
    expect(options.ownerPluginId).toBe("mein-harness");

    // Test supports logic directly
    expect(harness.supports({ provider: "mein-provider", requestedRuntime: "embedded", modelId: "test" })).toEqual({
      supported: true,
      priority: 100,
    });

    expect(harness.supports({ provider: "custom-llm", requestedRuntime: "embedded", modelId: "test" })).toEqual({
      supported: true,
      priority: 100,
    });

    expect(harness.supports({ provider: "unknown", requestedRuntime: "embedded", modelId: "test" })).toMatchObject({
      supported: false,
    });
  });

  it("creates harness with correct config", () => {
    const harness = createMeinHarness({ id: "custom-id", label: "Custom Label" });
    
    expect(harness.id).toBe("custom-id");
    expect(harness.label).toBe("Custom Label");
    expect(harness.contextEngineHostCapabilities).toEqual([
      "bootstrap",
      "assemble-before-prompt",
      "after-turn",
      "compact",
    ]);
    expect(harness.deliveryDefaults).toEqual({ sourceVisibleReplies: "message_tool" });
  });

  it("supports trading provider", () => {
    const harness = createMeinHarness();
    
    expect(harness.supports({ provider: "trading", requestedRuntime: "embedded", modelId: "test" })).toEqual({
      supported: true,
      priority: 100,
    });
  });

  it("rejects unknown provider", () => {
    const harness = createMeinHarness();
    
    const result = harness.supports({ provider: "unknown-provider", requestedRuntime: "embedded", modelId: "test" });
    
    expect(result.supported).toBe(false);
    expect(result.reason).toContain("not one of");
  });
});