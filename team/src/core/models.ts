import type { Choice, Model, Role, Wishes } from "./types.ts";

/** The model that goes by this name, in full or short. */
const find = (all: Model[], name: string) => { const n = name.trim().toLowerCase(); return all.find((m) => m.name.toLowerCase() === n) ?? all.find((m) => m.aka.includes(n)); };
/** What someone asked for, with the model's full name. `no` hears why it cannot run. An engine that does not say what it has can still be asked for anything.
 *  `from`: the ones that this person or agent may choose from. */
export function chosen(all: Model[], name: unknown, effort: unknown, no: (why: string) => never, from = all): Choice {
  if (typeof name !== "string" || !name.trim()) return no("which model?");
  if (effort !== undefined && (typeof effort !== "string" || !effort)) return no("which effort? For example \"low\"");
  const m = find(from, name), e = effort as string | undefined, there = from.filter((m) => !m.old).map((m) => m.name).join(", ");
  if (!m && all.length) return no(`"${name}" is not one of the models to choose from: ${there}.`);
  if (m && e && !m.efforts.length) return no(`${m.label} has no effort to choose`);
  if (m && e && !m.efforts.includes(e)) return no(`${m.label} has no effort called "${e}". It has: ${m.efforts.join(", ")}`);
  return { model: m?.name ?? name.trim(), ...(e && { effort: e }) };
}
export const says = (c: Choice | undefined, all: Model[] = []) => (c ? `${(all.length && find(all, c.model)?.label) || c.model}${c.effort ? `, ${c.effort} effort` : ""}` : "the engine's own default");
export const same = (a?: Choice | null, b?: Choice | null) => a?.model === b?.model && a?.effort === b?.effort;

/** What the coordinator chose for its roles, as far as that counts: what the person set for a role wins, and so does what they let it choose from. */
export const pickedOf = (rows: Record<string, any>[], { may, roles }: Wishes): { role: Role; on: Choice }[] =>
  rows.filter((r) => may?.includes(r.model) !== false && !Object.hasOwn(roles, r.role)).map((r) => ({ role: r.role, on: { model: r.model, ...(r.effort && { effort: r.effort }) } }));
