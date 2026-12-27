/** Everything that depends on how Claude Code reads settings and calls hooks. */
import { homeFrom } from "../project.ts";

const DENY = [
  "Edit(/.claude/**)", "Edit(/.team/**)", // an agent must not edit its own limits
  "Bash(git push:*)", "Bash(gh pr merge *)", "Bash(gh api *merge*)", // what leaves the repo is the person's to do
  "Bash(git * --hard*)", "Bash(git checkout -- *)", "Bash(git stash drop *)", "Bash(git clean *)", "Bash(git restore *)", // cannot be undone
  "Read(/.env)", "Read(/.env.local)", "Read(~/.ssh/**)",
  "Read(~/.agent-team/**)", "Edit(~/.agent-team/**)", // keys and the task list; running the command inside still works. A copy that keeps its own elsewhere adds that
  // The `team` command is the only way agents reach each other, so nothing can go around the rules.
  "mcp__t3-code", "Bash(t3:*)", "Bash(openboard:*)", "Bash(obd:*)",
];
/** The folder with the command, as the hooks write it. They are committed, so on another computer it has to be found from there. */
const place = () => { const at = homeFrom("$HOME"), [start, rest] = at.startsWith("$HOME") ? ["$HOME", at.slice(5)] : ["", at]; return start + rest.replace(/[\\"$`]/g, "\\$&"); };
const hookOf = (at: string) => `[ -x "${at}/bin/team" ] && "${at}/bin/team" hook || true`;
/** The folders of the agent-teams whose hooks are in these settings. */
const placesIn = (settings: any): string[] => [...new Set<string>(Object.values<any>(settings?.hooks ?? {}).flat().flatMap((h) => h?.hooks ?? []).flatMap((h) => /&& "(.+)\/bin\/team" hook/.exec(h?.command ?? "")?.[1] ?? []))];
export const hasHooks = (settings: any) => placesIn(settings).includes(place());
/** The folder of another agent-team that this repo belongs to. Two of them would write in the same settings. */
export const belongsTo = (settings: any) => placesIn(settings).find((at) => at !== place());
/** `/` is the repo in these rules, and `//` the whole disk. */
const own = () => { const at = homeFrom("~"); return ["Read", "Edit"].map((what) => `${what}(${at.startsWith("~") ? at : `/${at}`}/**)`); };
const EVENTS = ["SessionStart", "PreToolUse", "UserPromptSubmit", "PostToolUse", "PostToolUseFailure", "Stop"];

/** Add the team's rules and hooks to a repo's `.claude/settings.json`, keeping what is already there. */
export function withGuardrails(settings: any, protect: string[]): any {
  const s = structuredClone(settings ?? {});
  const deny = new Set<string>([...(s.permissions?.deny ?? []), ...protect.map((p) => `Edit(/${p.replace(/^\//, "")})`), ...DENY, ...own()]);
  s.permissions = { ...s.permissions, deny: [...deny] };
  s.hooks = { ...s.hooks };
  for (const e of EVENTS) {
    const now = s.hooks[e] ?? [];
    if (!hasHooks({ hooks: { now } })) s.hooks[e] = [...now, { hooks: [{ type: "command", command: hookOf(place()) }] }];
  }
  return s;
}

/** Claude Code reports a background command that ended, or what an agent's own helper found, the way a person would write to the session. What is left is what
 *  they said. A helper's report is indented, so only a line that starts with the end mark is its end. */
const said = (prompt?: string) => { const s = prompt?.replace(/<task-notification>[\s\S]*?<\/task-notification>|^<agent-message\b[^>]*>\n[\s\S]*?\n<\/agent-message>/gm, ""); return s === prompt ? prompt : s!.trim() || undefined; };

export function readHook(h: any): { event: string; cwd: string; tool?: string; input?: string; prompt?: string; inner: boolean; transcript?: string; forgot: boolean } {
  return { event: h.hook_event_name, cwd: h.cwd, tool: h.tool_name, input: h.tool_input && JSON.stringify(h.tool_input).slice(0, 2000), prompt: said(h.prompt), inner: !!h.agent_id, transcript: h.transcript_path, // agent_id: a subagent did this, not the agent itself
    forgot: h.hook_event_name === "SessionStart" && ["compact", "clear"].includes(h.source) }; // the session goes on, but what was said at its start is a summary now, or gone
}
/** Claude Code puts this next to the result of the tool that just ran, or after the summary when a session starts over from one. */
export function hookReply(event: string, text: string) { return text && JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } }); }
