import { registerAgentHarness } from "@openclaw/plugin-sdk/agent-harness-runtime";
import { createMeinHarness } from "./harness.js";
/** Plugin Entry Point — wird beim Gateway-Start geladen */
export function activate() {
    registerAgentHarness(createMeinHarness(), { ownerPluginId: "mein-harness" });
}
// Für Tests: Export der Factory
export { createMeinHarness };
//# sourceMappingURL=index.js.map