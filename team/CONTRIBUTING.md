# Help build agent-team

This is the part of agent-coordinator that runs teams. [CONTRIBUTING.md](../CONTRIBUTING.md) says how to get it and send a change. From here on it is only about this folder.

## Its tests

In the folder above this one, after `npm install`:

```sh
npm test --workspace team
npm run types --workspace team
```

The program itself needs no packages, only the type check does.

- The end-to-end test runs the real command, board, worktrees and hooks with scripted agents. It costs nothing, and is skipped if `openboard` is not installed.
- The tests of the office page need Google Chrome, and are skipped without it.
- **If a team of yours is running,** work in another copy of the repo, not the one that it runs from. Its agents read their instructions, and call the command, from that folder.

## Where things are

| | |
| --- | --- |
| `src/core` | the team, briefs, rules and limits, and the runner that decides who wakes |
| `src/connectors` | what plugs into the core: `messages/` and `engine/` |
| `src/guardrails` | the hooks and deny rules for Claude Code |
| `src/core/page.ts` | what the person's own things are called on the page of an app. Once one speaks for the team (`onPage` in `src/core/team.ts`), no text may send them to a terminal: `test/page.test.ts` checks it |
| `src/office` | the page that shows your teams |
| `src/show.ts` | shows teams to another program on the same computer, as lines of JSON. It only reads, and needs no key. Such a program sends what its person says to the team's own port, with an ID (`once`) so that nothing counts twice, and with which team (`of`) and which question (`at`) it is for. What the person writes on the board from there (`write`) stands there as theirs, but approves and answers nothing. If it tells its person itself what the team has for them (`alerts`), it says so with `told`: for how many seconds, whether that reaches a phone, and the numbers of those it is done with |
| `src/act.ts` | does for another program what the person may do with a team that need not run: set one up, start it, change its settings, and say yes to T3. One question as JSON, one answer. In an agent's session it only looks |
| `src/greeting.ts` | what the team's program answers before it gets a key: whether it runs the team that was asked for, and what a call can say (`TAKES` in `src/core/commands.ts`). Something new in a call has to be added there |
| `playbook` | what the agents are told. Plain text, with a page for each role |
| `docs/pictures` | makes the pictures: `node docs/pictures/make.ts` |

## Three rules

1. **The core never names a product.** It knows about messages and an engine, not about Openboard or T3. A test checks this.
2. **A change comes with a test that failed before it.**
3. **A command that fails has changed nothing.** All it changes goes through `oneStep` in `src/core/team.ts`, once. What has to be there before, such as a question on the board, comes before that, and news for others after it. While it waits for the board, others go on, so it looks again at what it counts on. What git did meanwhile is taken back too, and where that is not safe, the error says what stays (`Stays`). `test/whole.test.ts` and `test/branches.test.ts` check it.

One more thing about the playbook: it says what the team needs, and leaves how to work to the agents. Before you add a rule, have a run at hand where it was missing.

## Good places to start

- **Slack for the talk.** Four functions make a message service: see `Messages` in `src/core/types.ts`, and `src/connectors/messages/fake.ts` for the shortest one.
- **Claude Code without T3.** Four functions make an engine: see `Engine` in the same file.
- **Linux.** Mostly the notifications (`src/daemon.ts`) and finding Chrome in the tests (`test/browser.ts`).
