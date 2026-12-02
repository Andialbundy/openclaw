/**
 * Bundled Trading Harness Plugin Entry
 * Registers the Trading Analysis Harness (Freqtrade + aiomql)
 */
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { createMeinHarness } from "./harness.js";

export default definePluginEntry({
  id: "mein-harness",
  name: "Trading Analysis Harness",
  description: "Freqtrade + aiomql unified trading harness with LLM analysis",
  register(api) {
    api.registerAgentHarness(createMeinHarness());
  },
});

// Für Tests: Export der Factory
export { createMeinHarness } from "./harness.js";