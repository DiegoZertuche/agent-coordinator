# For whoever builds here

A page on the user's own computer for talking to the coordinator of each project. It shows the same conversation as T3 Code. [README.md](README.md) says how to use it.

**`team/` is agent-team,** which runs teams of agents. It's a program of its own, with a `team` command: teams have to keep running without the app, so neither imports the other's code. The app looks at teams by running `team/src/show.ts`, makes, starts and sets them by running `team/src/act.ts`, and speaks to one as the user through the team's own program. [team/README.md](team/README.md) says how to use it, and [team/CONTRIBUTING.md](team/CONTRIBUTING.md) where things are.

Read first: [docs/PRODUCT.md](docs/PRODUCT.md) for what it's for and what wins when two good things conflict, [docs/SECURITY.md](docs/SECURITY.md) for what must never happen, and [docs/DESIGN.md](docs/DESIGN.md) for how it should look and feel. [docs/how-it-works.md](docs/how-it-works.md) has the whole design and the decisions behind it.

Where these pages leave a question open:

- **"Only the user's own tap" is about teams:** plans, limits, pull requests, starting and stopping. An OK to a coordinator in chat works as always. What agent-team already has for the person also stays: its command in their own terminal, its office and its board. An "approve" in the T3 chat still doesn't count.
- **A plan approval has Undo.** It's held for a few seconds, then sent once.
- **The app's office shows only teams made or added in it.** agent-team's own office still shows all of them.
- **Robots may move a little where they are.** In the app's office, nobody walks around or gets coffee just for show.
- **Green is both "working" and a goal that's met.** The tick and the words tell them apart.
- **Still open:** whether a goal that's met sends an alert. It does for now, and `GOAL_MET` in `src/team-alerts.ts` turns it off.

## The real app may run on the same Mac

**Never touch what's the user's:** `~/.coordinator`, `~/Coordinators`, `~/.agent-team`, `~/.t3`, T3 on port 3773, the app on 4747 and 4748, their entries in Tailscale, their autostart, and the `team` command they installed. Their coordinators and teams may be at work right now.

- **Tests can't reach them.** `test/run.ts` and `team/test/run.ts` give every test a home folder of its own, and `team/test/apart.ts` refuses the real ports and stands in for commands such as `t3`, `launchctl` and `tailscale`. A run fails if a test tries. The live checks do the same in `test/live/throwaway.ts`. A test that's started without them isn't kept apart, so always go through `npm test` or `test/run.ts`.
- **Nothing else you start from a checkout or a worktree is kept apart,** so give it a home folder of its own: `HOME=$(mktemp -d) node src/main.ts help`. Three things in the code catch a slip. `src/coord.ts` opens data only through the `coord` command in the data folder, which says which data it is. And in an agent's session the app refuses the data in the home folder if that belongs to an app in another folder (`notHere` in `src/main.ts`). There `team` also leaves the command that the hooks of all teams call with another program that's still there (`placeCommand` in `team/src/setup.ts`). Someone in their own terminal isn't refused, because they may have moved the app.
- **Naming the real T3 for something you try is only the user's to do.** For everything else, `COORDINATOR_T3_HOME` for the app and `AGENT_TEAM_T3_HOME` for teams name a throwaway one by its data folder.

**A copy with names of its own** can run beside the real one, to try something big for days. Set `COPY` to a word such as `"next"` in [`src/copy.ts`](src/copy.ts) and [`team/src/copy.ts`](team/src/copy.ts), put it behind `name` and `bin` in `team/package.json`, and run `npm install`. Its folders, ports, autostart, command, and its name in T3 and on the phone are then others, and it has no T3 until someone names one. `test/copy.test.ts` and `team/test/copy.test.ts` check it.

- **Something new that two copies could share,** such as a file, a port or a name, gets its own name in `copy.ts`, and a line in one of those tests.
- **Before you change it back,** the user takes down what the copy left running, while it still has its own names: its teams, its office, `npm run autostart -- off` and `npm run phone -- off`. If that's skipped, its autostart starts on the real app's ports. A repo that a copy set up keeps that copy's hooks in `.claude/settings.json`, and the real `team` refuses it until they're taken out.
- **It's never committed that way.** On `main`, `COPY` is `""`.

## Run and test

- `npm run demo` starts the app with made-up projects, tasks and a `coord` command. `npm start` is the real start, so only the user runs it.
- `npm run demo -- --phone` also opens the demo to the user's own phone (`test/demo-phone.ts`), with one entry in Tailscale on ports of its own: 8484 or the next free one, to 4958 on this Mac. Only the user runs it, and it refuses in an agent's session. Tests give it `test/stand-tailscale.ts`.
- `npm test` runs the fast tests of the app and of the teams, and the teams' type check. `npm run test:browser` tests the app's page with every `test/browser*.ts`. It needs Chrome, and the teams' tests skip some without Chrome or `openboard`. On a Mac with 16 cores `npm test` takes about 90 seconds alone and `npm run test:browser` about 65, and both side by side about 2 minutes. `npm run test:app` and `npm test --workspace team` run one side alone.
- **While you build, run only the files you touch:** `node test/run.ts test/browser-write.ts`, or several. `--test-name-pattern="<words>"` picks tests by name. A file's name behind `npm test` or `npm run test:browser` doesn't pick anything: all of them run. Run both whole suites once, at the end.
- **Whole runs of several folders take turns** on one Mac (`test/turn.ts`), because side by side they only slow each other down. A run says so when it waits. Runs of the same folder go together, single files never wait, and with `TEST_TURN=1` nothing does. Two gaps: `npm test --workspace team` alone takes no turn, and a run that takes longer than 15 minutes no longer holds others back.
- **On GitHub** each push to `main` and each pull request runs everything in five parts at once, with the oldest version of Node that the app works with. A part takes 2 to 5 minutes, and waiting for a free machine comes on top. `--test-shard=1/5` runs such a part here, behind either command. The other version runs once a day (`.github/workflows/daily.yml`). If that fails, GitHub sends a mail to whoever changed the line with its time last. After 60 days without a change in the repo GitHub turns it off without a word, so look at the last daily run now and then, under Actions.
- **A stand-in for a command is made with `program()`** (`team/test/program.ts`), not with `writeFileSync` and a mode. macOS checks each new program at its first start, which takes up to a few seconds on a busy Mac.
- `test/live/` holds checks against a throwaway T3. [docs/findings.md](docs/findings.md) has what they showed.
- `docs/look/` has the approved mockups and screens. `node docs/pictures/make.ts` makes the pictures in the README again, after a change to how the page looks, and `team/docs/pictures/make.ts` those of agent-team.

**Run the `verify` skill before you say it's done.**

## Rules for the code

- **`src/gate.ts` is the app's only way to T3.** Every command and every thread goes through its check of the list. Nothing else in the app may call T3. `team/` has a way of its own, with a key of its own.
- **Only a tap on a signed-in page changes a coordinator's model,** and only through `setModel` in `src/gate.ts`: for a coordinator on the list, between turns, and to something T3 offers right then. It never touches the permission mode. `coord` has no command for it, and linked threads and a team's agents have no button. `src/model-picks.ts` holds the choice until T3 has it.
- **No list of models is in the code.** What there is, its names and its efforts come from T3's catalog (`src/models.ts`), and the page uses the provider's own words. The one exception is a Claude model under "Default model" that the catalog doesn't know: it goes to T3 as it's written with the effort beside it, as it always did.
- **An agent of a team can only be read in T3.** The gate checks with every item that it's an agent of a team on the list, and that its thread sits in the team's T3 project. What the user writes to it goes through `src/teams.ts`.
- **`src/teams.ts` is the app's only way to teams,** and checks the same list each time. It's the only file that opens `person.key`, the key that speaks as the user to a team. It reads the key for one call and keeps it out of the page, logs and errors.
- **Only a button approves something of a team.** `src/team-answers.ts` says so with each answer, and the user's own words always go as words. Every message, answer and goal carries an ID, so the team takes it once. What the page shows of a team is put together in `src/team-view.ts`.
- **Nothing written on a team's board in the app approves or answers anything,** whatever it says. The team knows by the sign-in that Openboard notes with each post that it came from here (`here` in `team/src/core/types.ts`), and never by its words. On Openboard's own page an "approve" still counts. The page reads a board only while it's on the screen (`page/wall.js`).
- **Only a tap on a signed-in page makes, starts, stops or sets a team, or connects teams to T3.** `src/team-setup.ts` makes them, and `src/team-care.ts` does the rest. Each tap carries which team it's for (`self`), and does nothing to one that was started over since. A new part of a call goes into `TAKES` in `team/src/core/commands.ts` and `NEEDS` in `src/teams.ts`.
- **An archived project can only be brought back,** and only a tap on a signed-in page does that or archives one. `store.archived()` says which they are. `projects()` and `teams()` still give them all, so whatever is new and goes through all of them, or starts a turn, has to leave them out.
- **Either the app or agent-team tells the user, never neither.** `src/team-alerts.ts` tells each team for a few minutes at a time that the app does. An alert is named to the team only once a device took it or the user saw it. Whatever isn't named, agent-team says by itself. A new kind of alert needs its place on both sides, and a test in `test/team-alerts.test.ts`.
- **The app never snoozes, settles or tidies a team's threads in T3.** agent-team does that.
- **`team/src/act.ts` refuses in an agent's session,** as the command does. Don't get around that. Tests act as the user on made-up data only.
- **The key for T3 stays in `src/device.ts` and its file.** Never in a log, an error or anything the page gets.
- **A linked thread is read as a whole,** by `src/whole.ts`, and only what was written there. Commands, output, file edits and thoughts never go to the page, also not hidden. Who wrote something comes from T3's data, never from its words. The gate checks where the thread sits with every older part it hands on, and a page gets only the thread it has open.
- **A linked thread can only be read and answered,** and snoozed during its turns, for 5 minutes at most, so that T3 stays quiet. Once all its tasks are done, or its coordinator says with `coord checked` that its work is checked, the app may also settle it, only while T3 shows nothing open or running there. What the user writes on its page goes there as their own message. The app sends no message of its own, no stop and no other change, and does all of this only while T3 says it sits in the project.
- **What the user answers goes only to what was on their screen.** A tap carries the ID of the exact card, and is sent once.
- **Only the user's tap changes the instructions.** `src/instructions.ts` is reached from a signed-in page and nowhere else. `coord` can only suggest, and a file changed outside is put back and shown.
- **Outside its own folder the app writes only through `src/home.ts`:** seven fixed names in a coordinator's folder it made or was given, never through a link. `src/setup.ts` makes a project's new folder and touches no existing one. `src/team-setup.ts` makes a team's new folder, and agent-team puts its two files into a team's folder and commits only those, once the user has read that on the page. `src/autostart.ts` may write its one file in `~/Library/LaunchAgents`.
- **What the app says to a coordinator by itself is a note,** sent with T3's `t3 thread send`, so it never looks like the user. `src/notes.ts` sends all of them, one at a time and only while the coordinator rests. Something new to say is another source for it.
- **Coordinators talk only to coordinators on the list.** `coord tell` speaks as the project whose thread or own folder it runs in, never as another. On the page "From …" hangs on the ID T3 gave the message, never on its text.
- **What a coordinator is told is in `texts/`.** These are the user's words, so don't reword them without their OK.
- **Text from a chat is never trusted.** Replies, and what a team's agents write, become HTML only in `src/markdown.ts`. The page loads nothing from outside.
- **This repo is public, and it's the project's only home.** Every pushed commit can be read by anyone at once. So nothing of one person's goes into any file, picture or commit message: no names, folders, IDs, addresses or real projects. The user is "you" or "the user". `test/private.test.ts` looks at every file that's tracked or could be committed next. Words that only this copy knows to be private, such as another project's name, go in `git config --add private.word "<word>"`, never in a file.
- **On the page, change things in place and inside `hold()`,** so nothing being read moves.
- **Write the test first,** and see it fail. Tests never touch the real T3 or `~/.coordinator`.
- **A package has to earn its place.** Pin its exact version. `vendor/t3-client/client.js` is built, so never edit it by hand.
- Nothing is added to an approved screen without the user's OK.
