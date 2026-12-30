import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogOf, chosen, defaultOf, groupsOf, isOffered, isSame, shownOf, type Selection } from "../src/models.ts";
import { STARTING } from "../src/render.ts";
import { catalog, OPUS, providers, providersWith } from "./catalog.ts";

const rows = (from: any[], now: Selection | null = null) => groupsOf(catalogOf(from), now).map(({ name, models }) => [name, ...models.map(({ label }) => label)]);
const CODEX = ["Codex", "GPT-6.3 Astra", "GPT-6.2 Sol", "GPT-6.1 Terra", "GPT-6 Luna"], CLAUDE = ["Claude", "Opus 5.6", "Sonnet 5.6", "Fable 5.2", "Haiku 5.5"];
const luna: Selection = { instanceId: "codex", model: "gpt-6-luna", options: [{ id: "serviceTier", value: "priority" }, { id: "reasoningEffort", value: "low" }] };

test("the newest of each kind, by provider and in T3's order, under the providers' own names", () => {
  assert.deepEqual(rows(providers()), [CLAUDE, CODEX]);
});

test("nothing about the account leaves the catalog", () => {
  assert.doesNotMatch(JSON.stringify(catalog()), /someone|example\.com|SECRET|authenticated/);
});

test("only providers that are turned on, installed, signed in and able to run a coordinator", () => {
  for (const more of [{ enabled: false }, { installed: false }, { status: "error" }, { status: "warning", auth: { status: "unknown" } }, { status: "warning", subProviders: [] }, { availability: "unavailable" }, { auth: { status: "unauthenticated" } }, { supportedRuntimeModes: ["approval-required", "full-access"] }, { models: [] }]) {
    assert.deepEqual(rows(providersWith("codex", more)), [CLAUDE], JSON.stringify(more));
  }
  // A check that only came too late takes nothing away, as in T3's own list.
  for (const more of [{ supportedRuntimeModes: ["auto", "full-access"] }, { status: "warning" }, { status: "warning", auth: { status: "unknown" }, modelsRetained: true }]) assert.deepEqual(rows(providersWith("codex", more)), [CLAUDE, CODEX], JSON.stringify(more));
});

test("the present model is always there: older ones in their place, and those of a provider that isn't in the list by themselves", () => {
  const at = (model: string, instanceId = "claudeAgent") => ({ instanceId, model });
  assert.deepEqual(rows(providers(), at("claude-opus-4-5"))[0], ["Claude", "Opus 5.6", "Sonnet 5.6", "Fable 5.2", "Opus 4.5", "Haiku 5.5"]);
  assert.deepEqual(rows(providers(), at("opus")), [CLAUDE, CODEX], "T3 also knows it by another name");
  assert.deepEqual(rows(providers(), at("claude-next-9"))[0], ["Claude", "claude-next-9", ...CLAUDE.slice(1)]);
  assert.deepEqual(rows(providersWith("codex", { enabled: false }), at("gpt-6.2-sol", "codex")), [CLAUDE, ["Codex", "GPT-6.2 Sol"]]);
  assert.deepEqual(rows(providers(), at("some-model", "gone")), [CLAUDE, CODEX, ["", "some-model"]]);
  assert.deepEqual(groupsOf(null, OPUS).map(({ models }) => models.map(({ label }) => label)), [["claude-opus-5-6"]], "T3 hasn't said yet what it offers");
  assert.deepEqual(groupsOf(null, null), []);
});

test("exactly one row is the present one", () => {
  for (const now of [OPUS, { ...OPUS, model: "opus" }, { instanceId: "gone", model: "claude-opus-5-6" }]) assert.equal(groupsOf(catalog(), now).flatMap(({ models }) => models).filter(({ on }) => on).length, 1, JSON.stringify(now));
});

test("two models with the same version both show, and a model someone added by hand always does", () => {
  const from = providers(), models = from[1].models;
  models.push({ slug: "my-opus", name: "Opus 1", isCustom: true, capabilities: null }, { slug: "claude-opus-5-6-long", name: "Claude Opus 5.6 Long", isCustom: false, capabilities: null });
  assert.deepEqual(rows(from)[0], [...CLAUDE, "Opus 1", "Opus 5.6 Long"]);
});

test("the newest is told by its version, not by its place", () => {
  const from = providers();
  from[1].models.reverse();
  assert.deepEqual(rows(from)[0], ["Claude", "Haiku 5.5", "Fable 5.2", "Sonnet 5.6", "Opus 5.6"]);
  from[1].models.push({ slug: "claude-opus-5-10", name: "Claude Opus 5.10", isCustom: false, capabilities: null });
  assert.deepEqual(rows(from)[0], ["Claude", "Haiku 5.5", "Fable 5.2", "Sonnet 5.6", "Opus 5.10"]);
});

test("only the first number is the version, so models that differ by another one both show", () => {
  const model = (slug: string, name: string, more = {}) => ({ slug, name, isCustom: false, capabilities: null, ...more }), of = (...models: object[]) => rows(providersWith("codex", { models }))[1];
  assert.deepEqual(of(model("a", "Llama 3 70B"), model("b", "Llama 4 70B"), model("c", "Llama 4 8B")), ["Codex", "Llama 4 70B", "Llama 4 8B"]);
  assert.deepEqual(of(model("a", "Llama 4", { subProvider: "One" }), model("b", "Llama 4", { subProvider: "Two" })), ["Codex", "Llama 4 (One)", "Llama 4 (Two)"], "told apart by where they run");
});

test("a provider with backends of its own offers what those have that can be used", () => {
  const model = (slug: string, name: string, subProvider: string) => ({ slug, name, subProvider, isCustom: false, capabilities: null });
  const more = { subProviders: [{ name: "One" }, { name: "Two", unavailableReason: "Signed out" }], models: [model("a", "Llama 4", "One"), model("b", "Mistral 3", "Two")] };
  for (const status of ["ready", "warning"]) {
    const from = providersWith("codex", { ...more, status });
    assert.deepEqual(rows(from), [CLAUDE, ["Codex", "Llama 4"]], status);
    assert.equal(chosen(catalogOf(from), { provider: "codex", model: "b" }, OPUS), null);
    assert.equal(isOffered(catalogOf(from), { instanceId: "codex", model: "b" }, OPUS), false);
    assert.deepEqual(rows(from, { instanceId: "codex", model: "b" })[1], ["Codex", "Llama 4", "Mistral 3"], "the present one stays");
  }
});

test("a name is only shortened if one is left", () => {
  const of = (displayName: string, name: string) => rows(providersWith("codex", { displayName, models: [{ slug: "a", name, isCustom: false, capabilities: null }] }))[1][1];
  assert.deepEqual([of("Gemini", "Gemini 3 Pro"), of("Codex", "GPT-5.3-Codex-Spark"), of("Codex", "GPT-6.3-Astra"), of("Codex", "GPT-6")], ["Gemini 3 Pro", "GPT-5.3 Codex Spark", "GPT-6.3 Astra", "GPT-6"]);
});

test("what runs now, in the provider's own words", () => {
  assert.deepEqual(shownOf(catalog(), OPUS), { provider: "claudeAgent", model: "claude-opus-5-6", label: "Opus 5.6", effort: "high", levels: ["low", "medium", "high", "xhigh", "max"], name: "Claude" });
  assert.deepEqual(shownOf(catalog(), { ...OPUS, options: [] }).effort, "medium", "nothing said, so it's the model's default");
  assert.deepEqual(shownOf(catalog(), luna).effort, "low");
  assert.deepEqual(shownOf(catalog(), { ...OPUS, options: [{ id: "effort", value: "ultrathink" }] }).effort, "ultrathink", "what T3 has is shown, also what isn't offered");
  const { effort, levels } = shownOf(catalog(), { instanceId: "claudeAgent", model: "claude-haiku-4-5" });
  assert.deepEqual([effort, levels], [null, []]);
  for (const from of [catalog(), null]) assert.deepEqual(shownOf(from, { instanceId: "gone", model: "some-model", options: [{ id: "reasoningEffort", value: "deep" }] }), { provider: "gone", model: "some-model", label: "some-model", effort: "deep", levels: [], name: "" });
});

test("another effort leaves all else as it is", () => {
  const fast: Selection = { instanceId: "claudeAgent", model: "claude-opus-5-5", options: [{ id: "fastMode", value: true }, { id: "effort", value: "low" }, { id: "somethingNew", value: "x" }] };
  assert.deepEqual(chosen(catalog(), { provider: "claudeAgent", model: "claude-opus-5-5", effort: "max" }, fast), { ...fast, options: [{ id: "fastMode", value: true }, { id: "effort", value: "max" }, { id: "somethingNew", value: "x" }] });
  assert.deepEqual(chosen(catalog(), { provider: "claudeAgent", model: "claude-opus-5-6", effort: "max" }, { instanceId: "claudeAgent", model: "opus" }), { instanceId: "claudeAgent", model: "opus", options: [{ id: "effort", value: "max" }] });
});

test("the present model again changes nothing", () => {
  const now: Selection = { instanceId: "claudeAgent", model: "opus", options: [{ id: "ultracode", value: true }] };
  assert.equal(chosen(catalog(), { provider: "claudeAgent", model: "claude-opus-5-6" }, now), now);
  const gone: Selection = { instanceId: "gone", model: "some-model" };
  assert.equal(chosen(catalog(), { provider: "gone", model: "some-model" }, gone), gone);
});

test("another model keeps the effort if it has it, or else takes its default, and keeps what it can of the rest", () => {
  const pick = (provider: string, model: string, now: Selection) => chosen(catalog(), { provider, model }, now);
  assert.deepEqual(pick("claudeAgent", "claude-sonnet-5-6", OPUS), { instanceId: "claudeAgent", model: "claude-sonnet-5-6", options: [{ id: "effort", value: "high" }] });
  assert.deepEqual(pick("claudeAgent", "claude-opus-4-5", { ...OPUS, options: [{ id: "effort", value: "xhigh" }] })!.options, [{ id: "effort", value: "high" }]);
  assert.deepEqual(pick("claudeAgent", "claude-sonnet-5-6", { ...OPUS, options: [{ id: "fastMode", value: true }, { id: "ultracode", value: true }, { id: "effort", value: "low" }] })!.options, [{ id: "ultracode", value: true }, { id: "effort", value: "low" }]);
  assert.deepEqual(pick("codex", "gpt-6.2-sol", { ...luna, options: [...luna.options!, { id: "gone", value: "x" }] })!.options, luna.options);
  assert.deepEqual(pick("claudeAgent", "claude-haiku-4-5", OPUS), { instanceId: "claudeAgent", model: "claude-haiku-4-5", options: [] });
});

test("another provider gets the effort under its own name, and nothing else", () => {
  assert.deepEqual(chosen(catalog(), { provider: "codex", model: "gpt-6-luna" }, { ...OPUS, options: [{ id: "effort", value: "max" }, { id: "ultracode", value: true }] }), { instanceId: "codex", model: "gpt-6-luna", options: [{ id: "reasoningEffort", value: "max" }] });
  assert.deepEqual(chosen(catalog(), { provider: "claudeAgent", model: "claude-opus-5-6" }, { ...luna, options: [{ id: "reasoningEffort", value: "ultra" }] }), { ...OPUS, options: [{ id: "effort", value: "medium" }] });
});

test("what T3 doesn't offer can't be chosen", () => {
  for (const pick of [{ provider: "gone", model: "claude-opus-5-6" }, { provider: "claudeAgent", model: "gpt-6-luna" }, { provider: "opencode", model: "x" }, { provider: "claudeAgent", model: "claude-opus-5-6", effort: "deep" }, { provider: "claudeAgent", model: "claude-opus-5-6", effort: "ultrathink" }, { provider: "claudeAgent", model: "claude-haiku-4-5", effort: "low" }]) {
    assert.equal(chosen(catalog(), pick, OPUS), null, JSON.stringify(pick));
  }
  assert.equal(chosen(catalogOf(providersWith("codex", { enabled: false })), { provider: "codex", model: "gpt-6-luna" }, OPUS), null);
  assert.equal(chosen(null, { provider: "claudeAgent", model: "claude-sonnet-5-6" }, OPUS), null);
});

test("a new coordinator has no choice before this one", () => {
  assert.deepEqual(chosen(catalog(), { provider: "codex", model: "gpt-6-luna" }, null), { instanceId: "codex", model: "gpt-6-luna", options: [{ id: "reasoningEffort", value: "medium" }] });
  assert.deepEqual(chosen(catalog(), { provider: "codex", model: "gpt-6-luna", effort: "max" }, null)!.options, [{ id: "reasoningEffort", value: "max" }]);
});

test("two choices are the same whatever order T3 lists them in", () => {
  assert.ok(isSame(luna, { ...luna, options: luna.options!.toReversed() }) && isSame({ instanceId: "a", model: "b" }, { instanceId: "a", model: "b", options: [] }));
  assert.ok(!isSame(luna, { ...luna, options: [luna.options![0]] }) && !isSame(OPUS, { ...OPUS, model: "opus" }) && !isSame(OPUS, { ...OPUS, instanceId: "claude-2" }));
});

test("a new coordinator's model comes from Default model: the first Claude model there, as before", () => {
  const ways = (text: string) => `Intro\n\n## Default model\n${text}\n\n## Next\n\`claude-sonnet-5-6\``, from = (text: string, given = catalog() as ReturnType<typeof catalog> | null) => defaultOf(ways(text), given);
  for (const given of [catalog(), null]) assert.deepEqual(defaultOf(STARTING.ways, given), OPUS);
  assert.deepEqual(from("Threads: `gpt-6-luna` with `max`. Coordinators: `claude-sonnet-5-6` with `medium`."), { instanceId: "claudeAgent", model: "claude-sonnet-5-6", options: [{ id: "effort", value: "medium" }] });
  assert.deepEqual(from("`claude-opus-5-6`"), { ...OPUS, options: [{ id: "effort", value: "medium" }] }, "without an effort it's the model's own default");
  assert.equal(from("`claude-opus-5-6`", null), null);
  assert.deepEqual(from("With `high` effort:\n- `claude-opus-5-6`"), OPUS);
  assert.deepEqual(from("`claude-own-1` with `high`"), { ...OPUS, model: "claude-own-1" }, "one that the catalog doesn't know goes to T3 as it's written");
});

test("without a usable Claude model there, it's the first one of another provider that T3 offers", () => {
  const ways = (text: string) => `## Default model\n${text}\n`, noClaude = catalogOf(providersWith("claudeAgent", { enabled: false }));
  assert.deepEqual(defaultOf(ways("`gpt-9` or `gpt-6.2-sol` with `ultra`"), catalog()), { instanceId: "codex", model: "gpt-6.2-sol", options: [{ id: "reasoningEffort", value: "ultra" }] });
  assert.deepEqual(defaultOf(ways("`claude-opus-5-6` with `high`, or `gpt-6-luna`"), noClaude), { instanceId: "codex", model: "gpt-6-luna", options: [{ id: "reasoningEffort", value: "high" }] });
  assert.deepEqual(defaultOf(ways("`gpt-6-luna` with `max`, `gpt-6.2-sol` with `low`"), catalog())!.options, [{ id: "reasoningEffort", value: "max" }]);
  for (const [text, given] of [["", catalog()], ["`high`", catalog()], ["`gpt-9`", catalog()], ["`claude-opus-5-6` with `high`", noClaude], ["`gpt-6-luna`", null]] as const) assert.equal(defaultOf(ways(text), given), null, text);
  assert.equal(defaultOf("No such part. `claude-opus-5-6` `high`", catalog()), null);
});

test("a catalog that makes no sense gives an empty one", () => {
  for (const odd of [undefined, null, {}, [null, 1, {}, { instanceId: "x" }, { instanceId: "x", enabled: true, installed: true, status: "ready", models: [null, {}] }]]) assert.deepEqual(groupsOf(catalogOf(odd as any), null), []);
});
