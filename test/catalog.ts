// What T3 0.1.18 says about its providers, shortened. The account is made up.
import { catalogOf } from "../src/models.ts";

const effort = (id: string, levels: string[], usual: string, injected: string[] = []) => ({
  id, label: "Reasoning", type: "select", options: [...levels, ...injected].map((level) => ({ id: level, label: level === "xhigh" ? "Extra High" : level, ...(level === usual ? { isDefault: true } : {}) })), currentValue: usual,
  ...(injected.length > 0 ? { promptInjectedValues: injected } : {}),
});
const onOff = (id: string) => ({ id, label: id, type: "boolean" });
const ALL = ["low", "medium", "high", "xhigh", "max"], MORE = [...ALL, "ultra"];
const claude = (slug: string, name: string, more: object = {}, options: object[] = [effort("effort", ALL, "medium", ["ultrathink"]), onOff("ultracode")]) => ({ slug, name, isCustom: false, capabilities: { optionDescriptors: options }, ...more });
const gpt = (slug: string, name: string, levels: string[], more: object = {}) => ({
  slug, name, isCustom: false, ...more,
  capabilities: { optionDescriptors: [effort("reasoningEffort", levels, levels.includes("ultra") ? "low" : "medium"), { id: "serviceTier", label: "Speed", type: "select", options: [{ id: "default", label: "Standard", isDefault: true }, { id: "priority", label: "Fast" }] }] },
});

/** As T3 sends it, with much that the app must not pass on. */
export const providers = (): any[] => [
  {
    instanceId: "codex", driver: "codex", displayName: "Codex", enabled: true, installed: true, version: "1.2.3", status: "ready", auth: { status: "authenticated", type: "chatgpt", label: "SECRET PLAN", email: "someone@example.com" }, checkedAt: "2026-12-30T09:00:00.000Z",
    models: [
      gpt("gpt-6.3-astra", "GPT-6.3-Astra", [...MORE, "persistent"], { isDefault: true }), gpt("gpt-6.2-astra", "GPT-6.2-Astra", MORE, { isLegacy: true }), gpt("gpt-6.2-sol", "GPT-6.2-Sol", MORE), gpt("gpt-6.1-terra", "GPT-6.1 Terra", MORE),
      gpt("gpt-6.1-sol", "GPT-6.1-Sol", MORE, { isLegacy: true }), gpt("gpt-6-luna", "GPT-6-Luna", ALL),
    ],
  },
  {
    instanceId: "claudeAgent", driver: "claudeAgent", displayName: "Claude", enabled: true, installed: true, version: "2.0.0", status: "ready", auth: { status: "authenticated", email: "someone@example.com" }, checkedAt: "2026-12-30T09:00:00.000Z",
    models: [
      claude("claude-opus-5-6", "Claude Opus 5.6", { isDefault: true, aliases: ["opus", "opus-5.6"] }), claude("claude-sonnet-5-6", "Claude Sonnet 5.6", { aliases: ["sonnet"] }),
      claude("claude-opus-5-5", "Claude Opus 5.5", {}, [effort("effort", ALL, "medium"), onOff("ultracode"), onOff("fastMode")]), claude("claude-sonnet-5-5", "Claude Sonnet 5.5"),
      claude("claude-fable-5-2", "Claude Fable 5.2", {}, [effort("effort", ALL, "medium"), onOff("ultracode"), onOff("fastMode")]), claude("claude-opus-4-5", "Claude Opus 4.5", { isLegacy: true }, [effort("effort", ["low", "medium", "high", "max"], "high"), onOff("fastMode")]),
      claude("claude-haiku-5-5", "Claude Haiku 5.5"), claude("claude-haiku-4-5", "Claude Haiku 4.5", { isLegacy: true }, [{ id: "thinking", label: "Thinking", type: "boolean", currentValue: true }]),
    ],
  },
  { instanceId: "opencode", driver: "opencode", displayName: "OpenCode", enabled: false, installed: false, status: "disabled", auth: { status: "unknown" }, models: [] },
];
/** The same with something else about one of them. */
export const providersWith = (id: string, more: object) => providers().map((one) => (one.instanceId === id ? { ...one, ...more } : one));
export const catalog = () => catalogOf(providers());
export const OPUS = { instanceId: "claudeAgent", model: "claude-opus-5-6", options: [{ id: "effort", value: "high" }] };
