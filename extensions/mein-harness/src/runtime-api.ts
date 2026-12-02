/**
 * Lazy runtime surface for @openclaw/mein-harness.
 *
 * Heavy imports (axios, child_process, fs, ccxt) live here so they are only
 * paid when the harness actually runs, not at plugin discovery/startup.
 * Core and other plugins reach through this facade instead of deep-importing
 * extension internals.
 */

export type { AgentHarness } from "openclaw/plugin-sdk/agent-harness-runtime";
export type { AnyAgentTool } from "openclaw/plugin-sdk/agent-harness-runtime";

export type {
  FreqtradeConfig,
  FreqtradeStatus,
  FreqtradeTrade,
  FreqtradePairCandle,
  FreqtradeAnalysis,
} from "./clients/freqtrade-client.js";
export type { FreqtradeClient } from "./clients/freqtrade-client.js";
export { createFreqtradeClient } from "./clients/freqtrade-client.js";

export type {
  AiomqlConfig,
  SymbolInfo,
  RateData,
  TickData,
  AccountInfo,
} from "./clients/aiomql-client.js";
export type { AiomqlClient } from "./clients/aiomql-client.js";
export { createAiomqlClient } from "./clients/aiomql-client.js";

export type { CCXTConfig } from "./clients/ccxt-client.js";
export type { CCXTClient } from "./clients/ccxt-client.js";
export { createCCXTClient } from "./clients/ccxt-client.js";

export type { TelegramConfig, TelegramMessage } from "./clients/telegram-client.js";
export type { TelegramClient } from "./clients/telegram-client.js";
export { createTelegramClient } from "./clients/telegram-client.js";

export type { ObsidianConfig, ObsidianNote, AppendOptions, SearchResult } from "./clients/obsidian-client.js";
export type { ObsidianClient } from "./clients/obsidian-client.js";
export { createObsidianClient } from "./clients/obsidian-client.js";

export type {
  RiskConfig,
  Position,
  AccountSnapshot,
  RiskMetrics,
  PositionSizeResult,
  RiskCheckResult,
} from "./risk/unified-manager.js";
export type { UnifiedRiskManager } from "./risk/unified-manager.js";
export { createUnifiedRiskManager } from "./risk/unified-manager.js";

export { createToolCatalog, TOOL_NAMES as RUNTIME_TOOL_NAMES } from "./tools/index.js";

export type {
  MeinHarnessRiskConfig,
  MeinHarnessSchedule,
  ProviderId,
  ToolName,
} from "./api.js";
export {
  MEIN_HARNESS_PLUGIN_ID,
  MEIN_HARNESS_HARNESS_ID,
  DEFAULT_PROVIDER_IDS,
  DEFAULT_RISK_CONFIG,
  DEFAULT_SCHEDULE,
  TOOL_NAMES,
} from "./api.js";
