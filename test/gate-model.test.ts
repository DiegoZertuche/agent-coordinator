// What the gate lets through to T3 when the user chooses another model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Gate, NotAllowed, type T3 } from "../src/gate.ts";
import { catalogOf, type Selection } from "../src/models.ts";
import type { Project } from "../src/store.ts";
import { catalog, OPUS, providersWith } from "./catalog.ts";

const project: Project = { id: "mine", name: "Mine", t3ProjectId: "p-mine", threadId: "t-mine", threadProjectId: "p-home" };
const SONNET: Selection = { instanceId: "claudeAgent", model: "claude-sonnet-5-6", options: [{ id: "effort", value: "low" }] }, LUNA: Selection = { instanceId: "codex", model: "gpt-6-luna", options: [{ id: "reasoningEffort", value: "low" }] };

async function ready(thread: object = {}, offers = catalog()) {
  const sent: any[] = [], list = { projects: [project], thread: { id: "t-mine", projectId: "p-home", status: "idle", modelSelection: OPUS, ...thread } as any, asking: () => {} };
  const t3 = {
    follow: async (_id: string, _after: unknown, onItem: (item: any) => void) => onItem({ kind: "snapshot", projection: { thread: { projectId: "p-home" } } }),
    threads: async () => { list.asking(); return [list.thread, { id: "t-link", projectId: "p-mine", status: "idle", modelSelection: OPUS }]; },
    catalog: async () => offers, dispatch: async (command: object) => { sent.push(command); },
  } as unknown as T3;
  const gate = new Gate(t3, () => list.projects, { links: () => [{ id: 1, threadId: "t-link" }] as any });
  await gate.follow("mine", undefined, () => {});
  return { gate, sent, list };
}

test("another model of the same provider and another provider are T3's two commands, and carry nothing but the choice", async () => {
  const { gate, sent } = await ready();
  assert.equal(await gate.setModel("mine", SONNET, "one"), "set");
  assert.equal(await gate.setModel("mine", LUNA, "two"), "set");
  assert.deepEqual(sent, [
    { type: "thread.model-selection.set", commandId: "coordinator-ui:mine:model:one", threadId: "t-mine", modelSelection: SONNET },
    { type: "provider.switch", commandId: "coordinator-ui:mine:model:two", threadId: "t-mine", modelSelection: LUNA },
  ]);
});

test("only for a coordinator on the list, whose thread T3 has shown to sit in its T3 project", async () => {
  for (const id of ["nope", "t-mine", "p-mine", "h1", "__proto__"]) {
    const { gate, sent } = await ready();
    await assert.rejects(() => gate.setModel(id, SONNET, "one"), NotAllowed, id);
    assert.deepEqual(sent, []);
  }
  for (const thread of [{ projectId: "p-other" }, { id: "t-other" }]) {
    const { gate, sent } = await ready(thread);
    await assert.rejects(() => gate.setModel("mine", SONNET, "one"), NotAllowed);
    assert.deepEqual(sent, []);
  }
  const { gate, sent, list } = await ready();
  list.asking = () => { list.projects = []; };
  await assert.rejects(() => gate.setModel("mine", SONNET, "one"), NotAllowed, "it was taken off the list while T3 was asked");
  assert.deepEqual(sent, []);
});

test("nothing goes out during a turn", async () => {
  for (const thread of [{ status: "preparing" }, { status: "starting" }, { status: "running" }, { status: "waiting" }, { pendingRuntimeRequest: {} }]) {
    const { gate, sent } = await ready(thread);
    assert.equal(await gate.setModel("mine", SONNET, "one"), "busy", JSON.stringify(thread));
    assert.deepEqual(sent, []);
  }
  const { gate } = await ready({ status: "queued" });
  assert.equal(await gate.setModel("mine", SONNET, "one"), "set", "a message on hold may wait there for long");
});

test("only what T3 offers right now, or the model it has already", async () => {
  const without = catalogOf(providersWith("claudeAgent", { enabled: false }));
  for (const [want, offers] of [[{ ...SONNET, model: "claude-own-9" }, catalog()], [{ ...SONNET, instanceId: "gone" }, catalog()], [SONNET, without], [{ ...SONNET, options: [{ id: "effort", value: "deep" }] }, catalog()]] as const) {
    const { gate, sent } = await ready({}, offers);
    assert.equal(await gate.setModel("mine", want as Selection, "one"), "gone", JSON.stringify(want));
    assert.deepEqual(sent, []);
  }
  const { gate } = await ready({}, without);
  assert.equal(await gate.setModel("mine", { ...OPUS, options: [{ id: "effort", value: "low" }] }, "one"), "set");
});
