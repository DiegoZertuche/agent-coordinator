// Stands in for the model: the real Claude Code runs, but what it sends stays on this computer, and the answers are written here.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

type Part = { type: "text"; text: string } | { type: "tool_use"; name: string; input: object };
/** `last` is the newest thing said to the model, and `all` everything it was sent. */
export type Asked = { last: string; all: string };
/** `says` is a remark before the tool. */
type Answer = string | { tool: string; input: object; says?: string } | { error: string };

/** `reads` is how many tokens the model says it was sent. */
export async function model(base: string, answer: (asked: Asked) => Answer | Promise<Answer>, reads: (asked: Asked) => number = () => 1) {
  const asked: Asked[] = [];
  const server = createServer((req, res) => {
    let text = "";
    req.setEncoding("utf8").on("data", (chunk) => { text += chunk; }).on("end", async () => {
      if (!req.url!.startsWith("/v1/messages") || req.url!.includes("count_tokens")) return void res.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
      const body = JSON.parse(text), heard = body.messages.findLast((message: any) => message.role === "user").content;
      const last = typeof heard === "string" ? heard : heard.map((part: any) => part.text ?? (part.type === "tool_result" ? `RESULT ${JSON.stringify(part.content)}` : "")).join("\n");
      const one = { last, all: text }, said = await answer(one);
      asked.push(one);
      if (typeof said === "object" && "error" in said) return void res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: said.error } }));
      const parts: Part[] = typeof said === "string" ? [{ type: "text", text: said }] : [...(said.says ? [{ type: "text" as const, text: said.says }] : []), { type: "tool_use", name: said.tool, input: said.input }];
      const about = { id: `msg_${randomUUID()}`, type: "message", role: "assistant", model: body.model, stop_sequence: null, usage: { input_tokens: reads(one), output_tokens: 1 } };
      const stop_reason = typeof said === "string" ? "end_turn" : "tool_use", content = parts.map((part) => (part.type === "text" ? part : { ...part, id: `toolu_${randomUUID().replaceAll("-", "")}` }));
      if (!body.stream) return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...about, content, stop_reason }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type: string, more: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
      send("message_start", { message: { ...about, content: [], stop_reason: null } });
      for (const [index, part] of content.entries()) {
        send("content_block_start", { index, content_block: part.type === "text" ? { type: "text", text: "" } : { ...part, input: {} } });
        send("content_block_delta", { index, delta: part.type === "text" ? { type: "text_delta", text: part.text } : { type: "input_json_delta", partial_json: JSON.stringify(part.input) } });
        send("content_block_stop", { index });
      }
      send("message_delta", { delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 1 } });
      send("message_stop", {});
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // Its own settings folder, so it leaves nothing in the user's. T3 has to know it too, or it can't go on with a chat after a restart.
  const command = join(base, "claude"), config = join(base, "claude-config");
  mkdirSync(config, { recursive: true });
  writeFileSync(command, `#!/bin/sh
export ANTHROPIC_BASE_URL=http://127.0.0.1:${(server.address() as AddressInfo).port} ANTHROPIC_API_KEY=stand-in CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 CLAUDE_CONFIG_DIR='${config}'
exec claude "$@"
`, { mode: 0o755 });
  return { command, config, asked, close: () => { server.closeAllConnections(); server.close(); } };
}
