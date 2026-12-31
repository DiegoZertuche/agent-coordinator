// Which models T3 offers, and what a choice makes of the one a coordinator has. Everything here comes from T3's own catalog, in the providers' own words.
import { defaultPart } from "./render.ts";

/** What T3 runs a thread with, as T3 has it: whose model, which one, and its settings, such as the effort. */
export type Selection = { instanceId: string; model: string; options?: { id: string; value: string | boolean }[] };
/** What the user tapped. Without an effort it's another model. */
export type Choice = { provider: string; model: string; effort?: string };
type Model = {
  slug: string; label: string; aliases: string[]; old: boolean; own: boolean;
  /** Whether what it runs on can be used, for a provider with backends of its own. */
  usable: boolean;
  /** What the provider calls its effort, and which ones the model has. */
  effort: { id: string; levels: string[]; usual: string | null } | null;
  /** Its other settings, each with the values it can have. Null is one that's on or off. */
  others: { id: string; values: string[] | null }[];
};
type Provider = { id: string; name: string; usable: boolean; models: Model[] };
export type Catalog = Provider[];
export type Row = { model: string; label: string; on: boolean; levels: string[]; usual: string | null };
export type Group = { provider: string; name: string; models: Row[] };
export type Shown = { provider: string; model: string; label: string; effort: string | null; levels: string[]; name: string };

/** What providers call the effort, as T3 0.1.18 knows it (REASONING_EFFORT_OPTION_IDS). */
const EFFORTS = ["reasoningEffort", "effort", "reasoning", "variant", "reasoning_effort", "thinking_level", "thought_level", "thinking"];
/** The mode every coordinator runs in. */
const MODE = "auto";
const CLAUDE = "claudeAgent";

const list = (value: unknown): any[] => (Array.isArray(value) ? value.filter((one) => typeof one === "object" && one !== null) : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Takes from what T3 says about its providers only what's needed here. The rest, such as whose account it is, goes no further. */
export function catalogOf(providers: unknown): Catalog {
  return list(providers).filter((one) => text(one.instanceId) !== "").map((one) => {
    const name = text(one.displayName), given = list(one.models).filter((model) => text(model.slug) !== ""), labels = given.map((model) => labelOf(text(model.name) || model.slug, name));
    const down = new Set(list(one.subProviders).filter(({ unavailableReason }) => unavailableReason !== undefined).map((backend) => backend.name));
    // Two of the same name are told apart by where they run.
    const models = given.map((model, i) => modelFrom(model, labels[i] + (model.subProvider && labels.indexOf(labels[i]) !== labels.lastIndexOf(labels[i]) ? ` (${model.subProvider})` : ""), !down.has(model.subProvider)));
    return { id: one.instanceId, name, usable: isUsable(one), models };
  });
}

/** As T3's own list of models decides it. A check that only came too late takes nothing away. */
function isUsable({ enabled, installed, status, availability, auth, models, subProviders, modelsRetained, supportedRuntimeModes }: any): boolean {
  if (enabled !== true || installed !== true || availability === "unavailable" || auth?.status === "unauthenticated") return false;
  if (Array.isArray(supportedRuntimeModes) && !supportedRuntimeModes.includes(MODE)) return false;
  const backends = new Set(list(subProviders).filter(({ unavailableReason }) => unavailableReason === undefined).map(({ name }) => name));
  if (status === "warning" && list(models).some(({ subProvider }) => backends.has(subProvider))) return true;
  return status === "ready" || (subProviders === undefined && (modelsRetained === true || (status === "warning" && auth?.status === "authenticated")));
}

function modelFrom({ slug, aliases, isLegacy, isCustom, capabilities }: any, label: string, usable: boolean): Model {
  const settings = list(capabilities?.optionDescriptors), selects = settings.filter((one) => one.type === "select");
  const effort = selects.find((one) => one.role === "reasoning") ?? EFFORTS.map((id) => selects.find((one) => one.id === id)).find(Boolean);
  // Some only work as words in a message, and T3 doesn't offer them either.
  const valuesOf = (one: any): string[] => list(one.options).map(({ id }) => id).filter((id) => !(one.promptInjectedValues ?? []).includes(id));
  return {
    slug, label, usable, aliases: Array.isArray(aliases) ? aliases.map(text) : [], old: isLegacy === true, own: isCustom === true,
    effort: effort ? { id: effort.id, levels: valuesOf(effort), usual: list(effort.options).find((one) => one.isDefault === true)?.id ?? (text(effort.currentValue) || null) } : null,
    others: settings.filter((one) => one !== effort).map((one) => ({ id: one.id, values: one.type === "select" ? valuesOf(one) : null })),
  };
}

/** "Claude Opus 5.6" stands below "Claude", so it's "Opus 5.6" there. "Gemini 3 Pro" keeps its name, as "3 Pro" is none. And "GPT-6.3-Astra" is written as the other models are. */
function labelOf(name: string, provider: string): string {
  const first = `${provider.split(" ")[0]} `, rest = first !== " " && name.startsWith(first) ? name.slice(first.length).trim() : "", short = /^\p{L}/u.test(rest) ? rest : name;
  return /\s/.test(short) ? short : short.replace(/(\d)-([A-Za-z].*)$/, (_, digit, words) => `${digit} ${words.replaceAll("-", " ")}`);
}

const versionOf = (label: string) => (/\d+(?:\.\d+)*/.exec(label)?.[0] ?? "").split(".").map(Number);
/** All but the version, which is the first number: "Llama 4 70B" and "Llama 4 8B" are two kinds. */
const kindOf = (label: string) => label.replace(/\d+(\.\d+)*/, "").replace(/\s+/g, " ").trim().toLowerCase();
function isNewer(a: string, b: string): boolean {
  const [x, y] = [versionOf(a), versionOf(b)], at = x.findIndex((part, i) => part !== (y[i] ?? 0));
  return at === -1 ? false : x[at] > (y[at] ?? 0);
}

const modelIn = (provider: Provider | undefined, name: string) => provider?.models.find(({ slug }) => slug === name) ?? provider?.models.find(({ aliases }) => aliases.includes(name));
const isEffort = (model: Model | undefined, id: string) => (model ? model.effort?.id === id : EFFORTS.includes(id));

/** The models to choose from: of each usable provider the newest of each kind, what the user added to T3, and always the present one. */
export function groupsOf(catalog: Catalog | null, now: Selection | null): Group[] {
  const rowOf = ({ slug, label, effort }: Model, on: boolean): Row => ({ model: slug, label, on, levels: effort?.levels ?? [], usual: effort?.usual ?? null });
  const groups = (catalog ?? []).map((provider): Group => {
    const mine = now?.instanceId === provider.id ? now : null, present = mine && modelIn(provider, mine.model), newest = new Map<string, Model>();
    for (const model of provider.models) {
      const kind = kindOf(model.label), before = newest.get(kind);
      if (!model.old && !model.own && model.usable && (!before || isNewer(model.label, before.label))) newest.set(kind, model);
    }
    const shown = provider.models.filter((model) => model === present || (provider.usable && model.usable && (model.own || newest.get(kindOf(model.label)) === model)));
    return { provider: provider.id, name: provider.name, models: [...(mine && !present ? [unknown(mine)] : []), ...shown.map((model) => rowOf(model, model === present))] };
  });
  if (now && !groups.some(({ provider }) => provider === now.instanceId)) groups.push({ provider: now.instanceId, name: "", models: [unknown(now)] });
  // Claude comes first, as every coordinator starts there. The others are in T3's own order.
  return groups.filter(({ models }) => models.length > 0).sort((a, b) => Number(b.provider === CLAUDE) - Number(a.provider === CLAUDE));
}
const unknown = ({ model }: Selection): Row => ({ model, label: model, on: true, levels: [], usual: null });

/** The present model as the page names it. What T3 has is shown, also if its catalog doesn't know it. */
export function shownOf(catalog: Catalog | null, now: Selection): Shown {
  const provider = catalog?.find(({ id }) => id === now.instanceId), model = modelIn(provider, now.model);
  const said = now.options?.find(({ id, value }) => typeof value === "string" && isEffort(model, id))?.value as string | undefined;
  return { provider: now.instanceId, model: model?.slug ?? now.model, label: model?.label ?? now.model, effort: said ?? model?.effort?.usual ?? null, levels: model?.effort?.levels ?? [], name: provider?.name ?? "" };
}

/**
 * What T3 gets for a tap: another effort leaves all other settings alone. Another model keeps the effort if it has it, or else takes its default, and keeps of the
 * rest what it has too. Null if T3 doesn't offer that. The present one again is the same object.
 */
export function chosen(catalog: Catalog | null, { provider: id, model: name, effort }: Choice, now: Selection | null): Selection | null {
  const provider = catalog?.find((one) => one.id === id), model = modelIn(provider, name), before = now ? shownOf(catalog, now) : null;
  const isPresent = now !== null && before!.provider === id && before!.model === (model?.slug ?? name);
  if (isPresent && effort === undefined) return now;
  if (!provider || !model || (!(provider.usable && model.usable) && !isPresent) || (effort !== undefined && !model.effort?.levels.includes(effort))) return null;
  if (isPresent) {
    const said = { id: model.effort!.id, value: effort! }, options = now.options ?? [];
    return { ...now, options: options.some((one) => one.id === said.id) ? options.map((one) => (one.id === said.id ? said : one)) : [...options, said] };
  }
  const level = effort ?? (before?.effort && model.effort?.levels.includes(before.effort) ? before.effort : model.effort?.usual ?? null);
  const kept = now?.instanceId === id ? (now.options ?? []).filter((one) => model.others.some(({ id, values }) => id === one.id && (values === null ? typeof one.value === "boolean" : values.includes(one.value as string)))) : [];
  return { instanceId: id, model: model.slug, options: [...kept, ...(model.effort && level !== null ? [{ id: model.effort.id, value: level }] : [])] };
}

/** Whether T3 offers a choice right now. The model that the thread has already always counts. */
export function isOffered(catalog: Catalog, want: Selection, now: Selection | null): boolean {
  const provider = catalog.find(({ id }) => id === want.instanceId), model = modelIn(provider, want.model), effort = want.options?.find(({ id }) => id === model?.effort?.id)?.value;
  return Boolean(model) && ((provider!.usable && model!.usable) || (now?.instanceId === want.instanceId && now.model === want.model)) && (effort === undefined || model!.effort!.levels.includes(effort as string));
}

/** Whether T3 would run both the same way. */
export function isSame(a: Selection, b: Selection): boolean {
  const options = (one: Selection) => JSON.stringify((one.options ?? []).map(({ id, value }) => [id, value]).sort(([x], [y]) => (x < y ? -1 : 1)));
  return a.instanceId === b.instanceId && a.model === b.model && options(a) === options(b);
}

/** Whether as much fits into the context with both. Only the effort never changes that. A setting that's off is the same as one that isn't there. */
export function fitsTheSame(catalog: Catalog | null, a: Selection, b: Selection): boolean {
  const bare = ({ instanceId, model: name, options = [] }: Selection): Selection => {
    const model = modelIn(catalog?.find(({ id }) => id === instanceId), name);
    return { instanceId, model: model?.slug ?? name, options: options.filter(({ id, value }) => value !== false && !isEffort(model, id)) };
  };
  return isSame(bare(a), bare(b));
}

/**
 * What a new coordinator runs with if the user picks nothing else: the first Claude model under "Default model" in Ways of working. If Claude can't be used or none is
 * named, it's the first one there that another provider offers. Before T3 has said what it offers, a Claude model needs its effort beside it.
 */
export function defaultOf(ways: string, catalog: Catalog | null): Selection | null {
  const words = [...defaultPart(ways).matchAll(/`([^`\s]+)`/g)].map((found) => ({ word: found[1], at: found.index }));
  /** The one said after the model is its own. Another model may stand before it. */
  const effortFor = (at: number, levels: string[]) => (words.find((one) => one.at > at && levels.includes(one.word)) ?? words.find((one) => levels.includes(one.word)))?.word;
  const first = words.find(({ word }) => /^claude-[\w.-]+$/.test(word)), claude = catalog?.find(({ id }) => id === CLAUDE);
  if (first && (catalog === null || (claude?.usable && !modelIn(claude, first.word)))) {
    const effort = effortFor(first.at, ["low", "medium", "high", "xhigh", "max"]);
    if (effort) return { instanceId: CLAUDE, model: first.word, options: [{ id: "effort", value: effort }] };
  }
  const usable = (catalog ?? []).filter((provider) => provider.usable);
  for (const { word, at } of [...(first ? [first] : []), ...words]) {
    // Claude's own goes before another provider that has the same model.
    const provider = (word === first?.word && claude?.usable && modelIn(claude, word) ? claude : undefined) ?? usable.find((one) => modelIn(one, word)?.usable);
    if (provider) return chosen(catalog, { provider: provider.id, model: word, effort: effortFor(at, modelIn(provider, word)!.effort?.levels ?? []) }, null);
  }
  return null;
}
