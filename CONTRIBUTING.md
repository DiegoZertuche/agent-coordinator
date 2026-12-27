# Help build agent-coordinator

Thanks for having a look. Bug reports, ideas and pull requests are all welcome. For anything bigger than a fix, open an issue first, so that we can agree on it before you do the work.

## Run it from your copy

```sh
git clone https://github.com/DiegoZertuche/agent-coordinator.git
cd agent-coordinator
npm install
npm run demo             # the app with made-up projects, to try by hand
npm run demo -- --phone  # the same, and on your phone through your Tailscale
npm test                 # the parts and the server, without T3, and the teams
npm run test:browser     # the page in Chrome, against a stand-in for T3
```

Node runs the TypeScript files as they are, so there is no build step. The browser tests need Google Chrome. None of these touch your T3, `~/.coordinator` or your teams, also while your own app runs, and only `--phone` touches your Tailscale: it adds one entry of its own and takes it away when you press Ctrl+C. If the demo was killed, `npm run demo -- --phone off` takes away what it left.

**`npm start` is the real start,** with your own data, teams and T3. If you use the app yourself, work in another folder than the one it runs from: its coordinators and teams call their commands there. To start it with empty data and no teams, next to your own:

```sh
COORDINATOR_DIR=<an empty folder> COORDINATOR_HOMES=<another> AGENT_TEAM_HOME=<another> COORDINATOR_PORT=4847 COORDINATOR_PHONE_PORT=4848 npm start
```

It still connects to your T3. `COORDINATOR_T3_HOME=<its data folder>` names another one, which you start with `t3 serve --base-dir <that folder> --port <a free port>`.

`test/live/` holds checks against a throwaway T3 that they start themselves, with its own data. They need the `t3` command, and some of them call a model, which uses your Claude plan. The `verify` skill in [`.claude/skills/verify/SKILL.md`](.claude/skills/verify/SKILL.md) says which one to run after which change, and the first lines of each say what it does, how long it takes and whether it calls a model. What they showed is in [docs/findings.md](docs/findings.md).

## Where things are

| | |
| --- | --- |
| `src` | the server and the `coord` command. [How it works](docs/how-it-works.md#the-parts) says which file does what |
| `page` | the page, in plain HTML, CSS and JavaScript |
| `texts` | what coordinators are told |
| `team` | agent-team, a program of its own that runs teams of agents. [Its own page](team/CONTRIBUTING.md) says what is where |
| `vendor/t3-client` | T3's own client code in one file. [Its README](vendor/t3-client/README.md) says how to rebuild it for a new T3 |
| `test` | the tests. `test/standin.ts` plays T3 |
| `docs/look` | the approved mockups and screens |
| `docs/pictures` | makes the pictures on the front page: `node docs/pictures/make.ts` |

## The rules that matter most

[AGENTS.md](AGENTS.md) has all of them, for people and agents alike.

1. **`src/gate.ts` is the only way to T3.** It checks the list of projects each time. `src/teams.ts` is the same for teams.
2. **What the user types is never lost and never sent twice.**
3. **A change comes with a test that failed before it.**
4. **Calm over complete.** A new button or line on a screen needs a yes first, so ask in an issue, best with a picture.
5. **Nothing of one person's goes into the repo:** no names, folders, IDs or real projects, also not in pictures. `npm test` looks at every file for that.

## Good places to start

- **A newer T3.** Go through [the five steps](vendor/t3-client/README.md#for-another-t3-version) and say what they showed.
- **Linux.** Starting with the computer uses macOS (`src/autostart.ts`), and nobody has tried the rest there.
- **A real iPhone.** [The list of nine steps](docs/findings.md#on-a-real-iphone-five-minutes) is something no test can do.
