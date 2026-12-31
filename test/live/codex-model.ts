// Stands in for the model behind Codex, as model.ts does for Claude: the real Codex runs, but what it sends stays on this computer, and the answers are written here.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { program } from "../../team/test/program.ts";

/** `reads` is how many tokens the model says it was sent, by what that was. */
export async function codexModel(base: string, answer: (all: string) => string, reads: (all: string) => number) {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    let text = "";
    req.setEncoding("utf8").on("data", (chunk) => { text += chunk; }).on("end", () => {
      if (req.method !== "POST" || !req.url!.endsWith("/responses")) return void res.writeHead(404).end();
      asked.push(text);
      const id = `resp_${randomUUID()}`, input = reads(text), item = { type: "message", id: `msg_${randomUUID()}`, role: "assistant", status: "completed", content: [{ type: "output_text", text: answer(text), annotations: [] }] };
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type: string, more: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
      send("response.created", { response: { id } });
      send("response.output_item.done", { output_index: 0, item });
      send("response.completed", { response: { id, usage: { input_tokens: input, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: input + 1 } } });
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // A folder of its own, so it neither reads the user's sign-in nor leaves a chat in theirs.
  const command = join(base, "codex"), config = join(base, "codex-config");
  mkdirSync(config, { recursive: true });
  writeFileSync(join(config, "config.toml"), `model_provider = "stand-in"\n\n[model_providers.stand-in]\nname = "Stand-in"\nbase_url = "http://127.0.0.1:${(server.address() as AddressInfo).port}/v1"\nwire_api = "responses"\n`);
  program(command, `#!/bin/sh\nunset OPENAI_API_KEY CODEX_API_KEY\nexport CODEX_HOME='${config}'\nexec codex "$@"\n`);
  return { command, config, asked, close: () => { server.closeAllConnections(); server.close(); } };
}
