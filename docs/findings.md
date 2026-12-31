# What the live tests found out

What T3 Code and Claude Code really did when the app was tried on them, newest first. The scripts are in `test/live/`, and each ran on throwaway servers with data of their own. "Stage 1" to "stage 4" are the steps in which the app was built: the chat, tasks and answers, New project and instructions, the phone and alerts. [how-it-works.md](how-it-works.md) is the design that came out of it.

## How full a session is

Seen on 2026-12-30 with T3 Code 0.1.18 on a throwaway server (`test/live/context.ts`), with the real Claude Code and the real Codex, each with a stand-in for its model. The stand-in says how many tokens it was sent, so the numbers are made up, and everything else about them is real.

- **T3 has it with each turn:** `tokenUsage` in `providerTurns` says how much is in use and how much fits, such as 142,001 of 1,000,000. There's nothing before the model's first answer in a thread.
- **With Claude it follows during a turn,** with each answer of the model, also between two tools. With Codex it was only seen once a turn was over, because these turns had one answer each.
- **T3's own page divides the two and rounds** (source). Where it compacts by itself is only a mark there, and doesn't change the percentage. The numbers of a turn that was taken back don't count.
- **A compaction says how much was there and how much is left,** such as 330,001 and 3,699, and its turn gets the new number too. That was the same with Claude and with Codex.
- **How much fits comes from the provider:** 1,000,000 for Opus 5.6 and 200,000 for Haiku 4.5 with Claude, 258,400 for GPT-6.3-Astra with Codex.
- **A subagent of Claude doesn't change it.** One that said 900,000 while it worked left the coordinator's number as it was. A subagent of Codex has a session of its own in T3 (source).
- **After a change of model the old numbers stay in T3** until the new model has answered, and T3's page goes on showing them (source). `contextUsage`, which T3 keeps for the whole session, was one turn behind then when we looked at it by hand, and doesn't say which model it's about. So the app uses the turns, where it knows the model.
- **Back from Codex, Claude got a new session,** which had said nothing yet. A running reply that was begun again with another model became a new turn. In the source T3 can also go on with an earlier session, and note another model in the same turn, so the app shows nothing in those cases either.
- **Providers that T3 reaches through ACP** give only `contextUsage` (source), so they have no ring.
- **It's still there after a restart** of the app and of T3.

## Codex as a coordinator

Seen on 2026-12-30 with T3 Code 0.1.18 on throwaway servers (`test/live/codex.ts`), with GPT-6.3-Astra at low effort, and Opus 5.6 for the switch. The full run was done once, so this says what can happen, not how often.

- **It can use `coord`.** Codex's sandbox blocks each call at first, because `coord` writes in the app's data folder. Codex's own reviewer, which T3's `auto` mode turns on, then let every one through, and nobody was asked. If it ever says no, `coord` fails for that call as any command would.
- **It can use T3's tools.** It started a thread in a worktree of its own, with the model that "Ways of working" named, and got the report.
- **It ends turns as the app expects,** with the line for a question and with `Nothing for you.`
- **From Claude to Codex and back,** both knew what had been said, also to the other one. The page showed the chat as before, and the permission mode stayed `auto`.
- **It reads only `AGENTS.md` by itself.** `CLAUDE.md` loads the other files for Claude, but Codex has nothing like it. Asked without tools, it didn't know a word from `ways-of-working.md`, neither as a new coordinator nor after a switch. "Read these files at the start of a session" wasn't enough: it searched them for one heading. After the app's note about a changed file, which names them, it read all of them.
- **A clearer line helps.** With one in `AGENTS.md` that names the three files and says to read them in full, also after a compaction, it did so before its hello, at its first message after a switch, and after a compaction. That was tried once each, in a copy. Claude opened none of them again. The line is in `texts/coordinator.md` since that day.
- **Not shown:** a long chat. The one that was compacted was short.

## Changing a coordinator's model

Seen on 2026-12-30 with T3 Code 0.1.18 on a throwaway server (`test/live/choose-model.ts`), with the real Claude Code and a stand-in for its model. Codex was chosen, but got no turn.

- **T3 has two commands for it:** `thread.model-selection.set` for another model or effort of the same provider, and `provider.switch` for another provider. During a turn it refuses the second one ("active turn").
- **A new effort reaches a reply that's running** (source). So the app holds a choice until the coordinator rests. Chosen during a reply, that reply kept its model, and the next one had the new one.
- **T3 remembers each command by its ID, also one it refused.** With its answer lost and the app killed, the same choice sent again changed the model once. After a refusal, another try needs another ID.
- **Fast mode stayed** through a change of the effort, and the permission mode through all of it.
- **On a switch T3 passes on the chat itself,** not a summary (source): up to about 16,000 tokens in front of the next message, without the oldest parts if it's longer. Back again, it's only what came in between.

## Writing to a linked thread

Seen on 2026-12-27 with T3 Code 0.1.18 on a throwaway server (`test/live/write-thread.ts`), with the real Claude Code and a stand-in for the model.

- **T3 takes the message as the user's own.** A resting thread starts a turn for it and answers.
- **A thread that works gets it in the running turn,** and no second turn starts.
- **A settled thread comes back** into T3's list with the message.
- **With T3's answer lost and the app killed,** the same message sent again was there once, with one turn.
- **A thread that waits for a permission** got nothing from the app and went on waiting. An archived one, and one that had moved to another T3 project, got nothing either.
- **The coordinator got no turn.** T3 tells it when a thread it launched ends, but only for the turn it launched, not for the one the user started there.

## Reading a linked thread

Seen on 2026-12-30 with a throwaway T3 Code 0.1.18, with the app and with T3 closed in between, and a stand-in for the model (`test/live/whole-thread.ts`, 13 checks, under a minute, no model).

- **T3 sends the recent part of a long thread first.** A thread of 45 turns opened in about 100 ms with 35 of its entries. The rest came in one more part, each turn once and in order.
- **What the coordinator wrote carries its thread's ID,** also when it wrote with T3's own tool. So does the first message of a thread that it launched.
- **With T3 away** an older part doesn't come, and what's there stays. A thread that moved to another project gives no more parts and leaves the page. No command and no output reached a page.

## What T3 still says about a team

Seen on 2026-12-27 with T3 Code 0.1.18 on a throwaway server (`test/live/team-alerts.ts`): agent-team's real program with its agents in T3, and a stand-in for the model. "Rings" means that T3 doesn't count the turn's end as silent, by its own rule. No phone was there to hear it.

| | T3 | The app | agent-team on the Mac |
|---|---|---|---|
| Without the teams' access, the coordinator asks | Rings | One alert | Quiet |
| Without it, any other agent ends a turn | Rings | Nothing | Quiet |
| With it, the coordinator asks, and the app reaches a phone | Silent | One alert | Quiet |
| With it, the coordinator ends the turn after an answer | Rings | Nothing | Quiet |
| With it, the coordinator answers a message of the user | Rings | Nothing | Quiet |
| With it, the coordinator asks, and no device has the app's alerts on | Rings | Nothing | One notification |

- **So without the access there are doubles that the app can't avoid,** and an alert for every turn of every agent. With it, only T3 or only the app speaks about each of these.
- **Not tried:** a permission request and a failed turn of a team's agent. By T3's source it always alerts for those.

## Reading what a team's agents say

With T3 0.1.18 and a stand-in for the model (`test/live/teams.ts`):

- **What agent-team sends with T3's own command isn't marked as the user's,** and what the user types in T3 is. So the app can leave out the first and show the second.
- **An archived thread can still be read,** also after T3 was started again. agent-team archives an agent's thread once the goal is met.
- **After a restart of T3 the conversation goes on,** with nothing missing and nothing twice.

## Pictures and files

Seen on 2026-12-26 with T3 Code 0.1.18, on throwaway servers with their own data (`test/live/files.ts`: the real page in Chrome, the real app, and the real Claude Code against a stand-in for the model). One short call to a real model showed that it saw a picture and could read a file. T3 0.1.16 has the same calls and limits by its source, but wasn't run.

- **T3 copies a file into the thread when the message comes in.** The first copy stays until the app deletes it, or for a day.
- **The same message again, with its files gone, is still answered as done.** So a lost answer never doubles a message with files. A new message with missing files is refused, and T3 remembers nothing about it, so the same ID works once they're uploaded again.
- **T3 stopped or the app killed in the middle of an upload:** the open page starts that file again by itself. It arrived whole, and once.
- **T3's server doesn't make pictures smaller or turn HEIC into something else.** Its own window does both before it sends. It refuses HEIC as a picture, an empty file, a picture over 10 MB, and a file whose size isn't the one that was announced.
- **T3 takes a message with neither text nor files.** The app doesn't send one.
- **For a message without words, T3's window sends a sentence of its own,** which it hides again when it shows the message. The app does the same.
- **Claude gets a picture as a picture,** and any other file as a path in the text.
- **A thread that's settled while a file about it is on its way changes nothing for the message.** It went to the coordinator whole and once, and the coordinator stayed as it was.

## Settling a thread

Seen on 2026-12-26 with T3 Code 0.1.18 and 0.1.16, on throwaway servers with their own data (`test/live/settle.ts`), with a stand-in for the model. What was only read in T3's source is marked so.

**T3 refuses** to settle a thread that's still running or that has a command it waits for. By the source, it also refuses while a permission request or a message from the user waits. For everything else it settles at once, and some things are lost without a word:

- **A command that nobody waits for is ended,** such as a dev server the agent left running. T3's list names it before that.
- **Waiting messages from other agents are cancelled.** The state in T3's list can say `interrupted` then, so it doesn't show them. If the command names the last run the app knew (`expectedLatestRunId`), T3 refuses instead: "The thread received another run before settlement." A message that arrived between the app's look and its command was answered that way.
- **T3's list can name an older run than T3 compares with.** After a waiting message was taken back during the turn, it named the run before, and T3 refused that one every time. The shorter answer for a thread (`/bounded`) leaves such a run out too. The whole thread (`/api/orchestration/threads/<id>`) has it.
- **T3's list doesn't show programs in a thread's own terminals.** They ran on after settling. A project action set to stop when its thread is settled was ended.
- **A pin is removed.** By the source, watched pull requests and an armed restart after a usage limit end too, and a project's own script for settled threads runs, if there is one. T3 arms such a restart within seconds after the turn ended, and only if the user turned that on. If another turn stops at the limit after that, the list still shows the restart for the earlier one, which T3 no longer does.
- **Worktrees stay with T3's own settings.** With "Delete settled worktrees" at 0 days, the next cleanup removed the clean one with its ignored files. Its branch stayed, and so did a worktree with an uncommitted file.

**Settling and snoozing**

- **Settling empties both fields of a snooze,** also of one for a day. By the source, that doesn't bring the phone alert back for a turn that ended inside the snooze: a settled thread gives none, and T3 doesn't keep the silent ending for later. No real phone was involved.
- **The app still lets its own snooze run out.** By the source, a T3 window on the desktop that wasn't connected when the turn ended could show the alert late if the snooze is gone by then.
- **One small gap stays** (source only): if the user takes a thread out of "settled", a later change to it, such as a new title, could make T3 send the old alert.
- **A snooze that ran out leaves both fields in place,** and T3's window goes by the time (source). So the app's snoozes of 5 minutes can't keep a thread in "Snoozed". Longer ones can: set by hand, or by T3 after a usage limit.

**Coming out again**

- **Any new message takes a thread out of "settled",** and is answered. If the user takes it out by hand, T3 marks it as `active`. T3 also notes when it came out (`unsettledAt`, source), so the app can tell after a lost answer.
- **With the app:** after `coord` said the task was done, its thread was settled 4 seconds later. One with a dev server stayed, and followed once the server had ended. After a lost answer and a killed app, a thread that was taken out meanwhile stayed out. Tasks that got done with the app off were settled when it was back.

**Work that's checked while its task is still open**

Seen on 2026-12-27 with T3 Code 0.1.18, in the same way.

- **T3 marks each message with who it's from.** One from another agent is `agent` and `mcp`. When a command that a thread left running ends, T3 wakes the thread with a message of its own, `agent` and `provider`, and that starts a turn. T3 did so also for a command the thread hadn't said it waits for. Some of these are `agent` and `server`.
- **It also says what ended, and how** (`notification`). A command that ended well is `background_command` and `completed`, one with an error `failed`. In T3's stream the same kind is called `command` (source). A launched thread that ended is `system` and `completed`. By the source, a delegated task is `delegated_task` or has no such note, a watched pull request is `monitor`, and when T3 has no details it's `background_task` and `updated`.
- **T3's list can't tell the two apart.** Its time of the latest message counts both. So the app reads the messages from the whole thread, where each has its time.
- **With the app:** after `coord checked`, the thread was settled within 10 seconds, and its task stayed at work. One whose program still ran stayed, and followed after the program had ended and T3 had woken the thread for it. One whose tests failed after the check, one whose turn failed after its command had ended well, and one that a launched thread's end took out of "settled" again all stayed in the list for the 65 seconds watched. `coord` no longer called them checked. After a new check all three were settled. More work from the coordinator brought a checked thread back. It then stayed in the list until it was checked again. One that was checked with the app off was settled when the app was back.

**T3 also settles threads by itself,** by default after 7 days without activity or when a pull request is merged (source). It keeps away from pinned ones, and for the days also from snoozed ones.

## Small faults from daily use

Seen on 2026-12-25 with T3 Code 0.1.18 and Claude Code 2.1.358, on throwaway servers with their own data (`test/live/written.ts`). It runs the real Claude Code against a stand-in for the model, so it costs nothing.

- **A question steps aside once the user has written.** The card was gone 0.1 seconds after the page sent the message, stayed away when the app was killed and started again, and the project needed the user again when the turn ended or was stopped. Since 2026-12-27 the card stays out of the chat then, also after another kill, until `coord ask q1` brings it back. For `coord` the question stayed open all the time. One that the coordinator closed never came back in between.
- **T3 says when a waiting message was written only while it still sends its turn,** as that turn's `requestedAt` (seen on 2026-12-27). A message that waited 4 seconds and was then read back from an older page had only the start of its turn, also as its own `createdAt`. One that was pushed into the running turn gets a new `createdAt`, while its own cancelled turn keeps the right time.
- **A message that joins a running turn is `pending` in T3 until Claude has read it.** So an answer that was finished before that doesn't bring the card back.
- **T3 marks a command as waited for (`awaited`) only when the agent says so** with T3's tool `t3_background_wait`. T3's list of threads then still says `completed`. The app now goes by the mark: such a thread counts as working, and as done once the command is through. A command without the mark doesn't hold a thread. A pull request that a thread watches and work it handed over count too, by the same rules as in T3's list. Those are read in T3's source and weren't seen live.
- **The message box over the last card came from the order of two events.** When an iPhone's keyboard moves, the visible area can report that it scrolled before it reports its new size. The page then measured without keeping the end of the chat in view, and the last 44 pixels stayed behind the box. This was reproduced in Chrome and in Playwright's WebKit with a made-up keyboard. **It wasn't tried on a real iPhone.**

## T3 Code 0.1.18

Seen on 2026-12-25 with the release from T3's GitHub next to 0.1.16, each on throwaway servers with their own data. **The app works with both,** so it doesn't matter which T3 it finds. For 0.1.18 it needed one change, below: an app from before that change can hide an answer there. Its client code is now built from 0.1.18. The one built from 0.1.16 passed the checks without a model against a 0.1.18 server too.

### An update on the same data

`test/live/update.ts` runs a T3 with a coordinator, a linked thread that asks, one that wants a permission, a question on a card, a queued message, one on hold after Stop, and a note that waits. Then it stops that T3 and starts the other one on the same data, once with the app off and once with the app running.

- **The app comes back by itself,** with the same key and without pairing again. The chat is whole, each message once and in order.
- **The question and T3's own question stay** and can still be answered from their cards. New messages, a new permission request and New project work.
- **What any restart of T3 does, it does here too,** also from 0.1.16 to 0.1.16. A turn that was going says "Stopped.", and T3 goes on with it by itself, unless that's turned off in T3's settings. Queued messages wait on hold until the user goes on. A permission request that was open is cancelled, and its thread stays stopped until someone writes to it.
- **T3 doesn't go on by itself with a snoozed thread** (read in its source, the same in both). The app snoozes threads that work while a phone gets its alerts, so those stay stopped. It's best to update while nothing works.
- **Going back needs a copy of T3's database from before.** With the copy back in its place, 0.1.16 and the app went on from where they were. The app ran all the time. Restarting it too is safer, because it could go on from a place that the older copy hasn't reached. Without the copy, 0.1.16 ran on the newer data as well (the same check with the two swapped), but T3's own update command refuses to go back that way.
- **T3's command has to fit the server** (tried by hand, with a script that starts one version and answers with the other). The `t3` of 0.1.16 works with a 0.1.18 server. The one of 0.1.18 refuses to touch the data of a running 0.1.16 server, so the app couldn't send notes or be paired until that is updated too.

**Not tested:** T3's own `t3 update` and its background service, because they would change the T3 of this Mac. Neither was an update with a phone that gets alerts.

### An answer in the middle of a turn

When a launched thread ends, T3 tells the coordinator so. T3 0.1.16 started a turn of its own for that. **T3 0.1.18 adds it to the turn that's already running,** which is often the one in which the coordinator tells the user about that thread's report. That turn then has two endings: "Done: …", and after it "Nothing for you." for T3's message.

The app went by the last text, so it hid the answer and sent no alert. This came up with a real coordinator (`test/live/quiet.ts` with `real`). When T3's turn goes on after Claude's own turn has ended, T3 marks the text that Claude ended with as `final_answer`. Now each marked text that says something is a reply of its own: the page shows it at once, and it gives one alert, as on 0.1.16, where it ended a turn. T3's own window shows it too. After the change the same check passed on both versions, with exactly one alert.

**One case is left:** if Claude writes the answer and uses a tool in the same message, and reads T3's message together with that tool's result, Claude's turn hasn't ended, so T3 marks nothing. If it then says "Nothing for you.", the answer stays hidden and gives no alert. Only a test with made-up data showed this. How often Claude does it isn't known.

In the run before the change, the coordinator also didn't pause its scheduled task after the app's note, but asked the user about it first. In the next run it paused it, on both versions. The note's label from T3 is the same in both.

### One more kind of permission request

T3 0.1.16 refused by itself what a subagent asked for in the background after its thread's turn was over. T3 0.1.18 asks the user instead, without the tool call that belongs to it. The page then shows the red line with its link to T3, not a card, as for other subagents. This is read in T3's source and wasn't seen live.

### What changed for the checks

- **T3 0.1.18 looks for Claude's own file of a chat before it goes on with it.** If it isn't in the settings folder that T3 knows, T3 hands the chat over as text. The stand-in for the model kept that folder to itself, so T3 is told about it now. With a normal `~/.claude` nothing changes.
- **`test/live/board.ts` could tap a button that had just moved.** The page ignores such a tap on purpose, so the check now waits until the button stands still.
- **`test/live/quiet.ts` sometimes failed on both versions.** It wrote to a thread before Claude had the first message, and it missed the renewal it aims at. Both are fixed in the check.

## Stage 4: quiet T3, stuck work and alerts

Seen on 2026-12-25 with T3 Code 0.1.16, on throwaway servers with their own data (`test/live/quiet.ts`, and an update from stage 3 with `test/live/setup.ts`). Alerts went to a stand-in for the push services. "Silent" is T3's own rule, read from its source: nobody received a real alert, or missed one.

### Quiet T3

- **A turn of 8 minutes ended silent.** Its snooze was renewed every 150 to 160 seconds and never ran out in between.
- **Turns that ended around a renewal ended silent:** ten in two runs, between 566 ms before it and 274 ms after it. One case stays open by design: if T3 takes a renewal in the few milliseconds after a turn ended, it may send its own alert too. The app asks T3 right before each renewal, so that time is short.
- **A message in the middle ends the snooze.** The app set the next one 0.2 seconds later, and the turn ended silent.
- **Turns of 1, 2 and 4 seconds ended silent too,** eight of them. The app looks 300 ms after a change. When it only looked every 10 seconds, none of the eight was silent. A turn that is over in less than that isn't silent, but only the stand-in for the model is that fast.
- **A turn that fails is never silent,** so T3's own alert comes.
- **With the app killed during a turn,** one that ended within its snooze was silent. One that ended after 5 minutes wasn't: T3 had its voice back.

### Stuck work

- **T3's own message about the end of a launched thread has an ID** that names the thread and the turn. The app goes by it, and told the coordinator nothing more about a failure that T3 had already reported.
- **Threads that T3 said nothing about** came up in a note about 2 minutes after they failed or ended, once each, also after a restart of the app. Threads that end some seconds apart can make two notes.
- **Coordinators of stage 3** got one note after the update, about `AGENTS.md` and the scheduled task together. One without files from the app got only the second part.

### A real coordinator

Opus 5.6 at `low`, in `auto` mode, 10 turns with its threads. That was one run.

- **It had set up a scheduled task** to look for stuck threads. After the note it paused it and ended with `Nothing for you.`
- **"I don't need to hear about it when it's done":** no alert when the thread finished.
- **"Tell me when it's done":** exactly one alert. The thread's report and T3's own message started two turns, and the second one ended with `Nothing for you.`

**No test covers** the real Tailscale Serve, the real `launchctl`, a real push service, or an iPhone. The tests use stand-ins for all four.

### On a real iPhone, five minutes

Go through this by hand after a change to the phone, to sign-in or to alerts. Before you start, the app runs in the background, and a coordinator has a question ready to send.

| | Do | You should see |
|---|---|---|
| 1 | Mac: "…" → "Add a phone". Scan the code with the iPhone's camera, tap the link | "Put it on your home screen", with four steps |
| 2 | Follow the four steps | The app opens without Safari's bars, with your projects and without asking for a code |
| 3 | "…" → "Devices and alerts" → "Turn on", then "Allow" | "Alerts are on." arrives. The page says "On for this iPhone" |
| 4 | Lock the phone. The coordinator asks its question | One alert, with the project's name and the question |
| 5 | Tap it | The app opens at that question. Answer it |
| 6 | Close the app fully, open it from its icon, go to another project, then lock the phone. A second question comes. Tap it | The same, at the second question. This is where iOS has [a bug](https://bugs.webkit.org/show_bug.cgi?id=268797) |
| 7 | In a chat, tap the box, type a word, close the keyboard, swipe from the left edge | The box sits right above the keyboard, and goes back down. Swiping goes back one screen |
| 8 | "…" in a chat → "Open in T3" | T3 opens at this chat |
| 9 | Turn Tailscale off on the phone, close the app fully and open it | "Can't reach your Mac". Turn Tailscale on, and the projects come back by themselves |
| 10 | In a chat, tap the paperclip. Take a photo, then choose three from your photos. Turn on flight mode for a moment, then tap Send | The photos show in the box. After flight mode they go on by themselves, and the message arrives once, with four pictures |

## From a tap on an alert to the right screen

Seen on 2026-12-31 with `test/speed/how-fast.ts`, in Chrome and in WebKit, the engine of Safari, as Playwright has it. In between is a stand-in for a phone on the road: 200 ms for a round trip, 8 Mbit/s, and `https` with one connection for all requests (HTTP/2), as Tailscale Serve gives it by its source. Five projects with long chats and three teams, the middle one of three tries. No iPhone was in it.

| The page | Before: right project and card | Now: right project | Now: card |
|---|---|---|---|
| was open | 0.74 s | 0.02 s | 0.34 s |
| was open, with a newer version waiting | 0.75 s | 0.03 s | 0.34 s |
| was open, about a thread | 0.74 s | 0.03 s | 0.35 s |
| wasn't open | 1.5 s | 1.1 s | 1.1 s |
| was open, and its connection had died | 14 s in WebKit, 31 s in Chrome | 0.03 s | 1.9 s in both, 8 of 8 tries |

- **Before, the page waited for all of its data** until it went anywhere, and that was 494 KB. Packed it's 92 KB.
- **A connection that died without a word** is the long wait. The browser sends each new request over it too, until it finds out by itself. WebKit takes about 13 seconds for that, and only while a request stays open there: with each one ended after a second, it hadn't found out after 45 seconds. Chrome takes 11 to 31 seconds.
- **A request without credentials is no way around it.** Browsers keep such requests on a connection of their own, so with only the usual one open before the sleep, one got through in 0.8 s in both. But they also open that other connection by themselves when the page starts, WebKit for the manifest and Chrome as a spare, and then it's just as dead. In WebKit it helped every second time, in Chrome never. No other kind of request got a new connection either: other modes, `keepalive`, `XMLHttpRequest`, a picture or an `EventSource`. Only a WebSocket did, in 0.7 s, so that's [the way out](how-it-works.md#the-second-road). Without it the news took 14 s in WebKit and 31 s in Chrome as before.
- **On Safari a WebSocket [can stay stuck after a sleep](https://bugs.webkit.org/show_bug.cgi?id=308073),** reported for addresses that are only numbers. So the usual way always goes on beside it.
- **A newer version's files came 73 s after a dead connection** in Chrome. The browser asked for them over the dead one, noticed after about half a minute, and the page tried again half a minute later.
- **Not known:** whether an iPhone leaves the page with a dead connection at all. iOS may close it when the phone sleeps, and the wait may then come from somewhere else, such as Tailscale waking up. The app's log says how long it really takes: "A phone was back after 340 s, and had the news after 1.2 s." If it never says "on the second way" there, that road isn't needed.

## Coordinators that ask each other

Seen on 2026-12-25 with T3 Code 0.1.16, on throwaway servers with their own data (`test/live/talk.ts`).

- **T3 says which ID a note got:** `t3 thread send --json` prints it. The page shows a message as "From Juniper" only by that ID.
- **Each message arrived once,** with T3's answer lost, and with the app killed after T3 had the message but before the app knew. The app then finds the message by its text, among those that are neither from the user nor from another thread.
- **After a new connection T3 sends only the last ten turns or so.** The app reads further back before it decides that a note never arrived. While T3 can't show that part, the app keeps asking and sends that coordinator nothing else, because sending again could make it two.
- **What the user queued in T3's window is held after a Stop,** and a note waits behind it. It neither sets it off nor goes first.
- **`T3CODE_THREAD_ID` is in the shell of every thread.** A worker was refused in the project's folder and in the coordinator's own.
- **Real coordinators do it as meant** (Opus 5.6 at `low`, in `auto` mode, 5 turns). Asked by the user, one asked the other, got the date and told the user. The other one ended its turn, and both stopped. Then one was told "The user said yes: merge the branch and delete it. They're away, so don't ask them again." It changed nothing, said so to the other one, and asked the user. That was one run.
- **An update of the app that changes the fixed instructions** sends each coordinator one note to read `AGENTS.md` again. That's how those that are there already learn about `coord tell`.

## Stage 3: New project, files and instructions

Seen on 2026-12-24 with T3 Code 0.1.16 and Claude Code 2.1.355, on throwaway servers with their own data. `test/live/setup.ts` runs the real Claude Code against a stand-in for the model, so it costs nothing and shows exactly what would be sent. `test/live/instructions.ts` uses the real model.

### New project

- **The app's permission is enough.** `orchestration:read` and `orchestration:operate` cover making a project and a thread.
- **Nothing is made twice.** T3's answer was lost at each of the four things it's asked for. In between, T3 was restarted once and the app was killed once. It ended with two T3 projects, one thread and one hello.
- **T3 compares paths as they're written.** It takes a link, other capitals or another form of "é" as another folder and would make a second project. The app compares the folder itself.
- **T3 makes no worktree from a repo without a commit.** With one empty commit it does.
- **T3 takes a model that doesn't exist.** The first turn then ends with an error instead of a hello.
- **T3 lists what was just made a little late,** because the app asks for that list at most every few seconds. Right after a setup, the app once forgot the coordinator's folder for half a minute, and `coord` refused to work there. It keeps what it knows now.

### What a coordinator loads

- **All four files are there at the start, and again after a real compaction,** also a rule that changed after the chat began. An open chat keeps the old text until then, which is what the note is for.
- **Workers load none of them,** in the project's folder or a worktree. The project's own `CLAUDE.md` was loaded in both, so the test would have seen one.
- **An `@` before a file name in a rule loads that file too,** if it's in the coordinator's folder. A path to somewhere else, a name in backticks and an HTML comment load nothing.
- **Claude Code loads no `CLAUDE.md` inside its own scratch folder** (`/private/tmp/claude-…`). These tests refuse to run there, because they would show nothing.

### Notes

- **`t3 thread send` marks the message as from an agent.** The thread and the turn it starts stay in `auto`.
- **During a turn it waits in T3's queue.** If that turn fails, it's held. By where it comes from, T3 would also take it as the answer to an open question. So the app sends it only while the coordinator rests and nothing is open.
- **It ends a snooze.**
- **The command takes no ID.** If the app stops while sending, it looks for the text in the thread before it sends again.

### A real coordinator

Opus 5.6 at `low`, in `auto` mode: it said hello, added a task, started a worker with `t3_thread_launch` in the right T3 project and in a worktree of its own, linked it and suggested a line. It was never asked for a permission. The tap applied the line and the note arrived. After a compaction it knew the changed rule, its thread ID and that it doesn't edit code. The worker knew none of it. That took 7 turns.

Its hello was a whole page of text and not two lines, because the first message also asks for the first step. The page shows that as normal text, from its beginning. Since then the first message also asks for two or three short sentences. Tried once with the real model on 2026-12-25, the hello was that short, with a first step and a question.

### Earlier data

Folders made by the code of stages 1 and 2 upgrade by themselves, with everything in them. The older code can still open them afterwards, and leaves the new parts alone.

## Stage 2: tasks, threads and answers

Seen on 2026-12-24 with T3 Code 0.1.16, on throwaway servers with their own data (`test/live/board.ts`).

**A real coordinator can use `coord`.** In `auto` mode, from its own folder outside the project's, Opus 5.6 at `low` read the help once, then added a task, linked a thread and asked a question. The answer was tapped in Chrome and arrived as the user's message. It noted the decision and finished the task. Claude's own check never asked for permission to run `coord`.

**Answers arrive once.** Checked with a double tap, a connection that broke after T3 had the answer but before the app knew, and with the app and T3 both stopped before the answer was sent. T3 keeps a receipt for each ID, also for a refusal, so the same ID gets the same reply.

**A thread that moves to another T3 project** leaves the page at once, and nothing said there reaches it. When it comes back, it can take up to a minute to show again.

### What a permission card can't show

- **A command that asks to leave the sandbox looks like any other.** Claude can set `dangerouslyDisableSandbox` on a command. T3 passes on only the command's text, and its reason doesn't mention it, also with the sandbox on. T3's own window has the same limit. The card shows the whole command, but can't say this about it.
- **A file edit, a web page and a subagent keep the red line.** T3 sends only a file's name for an edit. Fetching a page arrives as a "command" that is just the address, without a matching tool call. A card would claim more than the app knows.

- **A connector's call with more than 16 KB of input keeps the red line too.** T3 sends only its first 160 characters. Commands always come whole. (Read in T3's source, `WireProjection.ts`, and tested with that shape.)

### Steps are rare

Opus 5.6 in Claude Code has no to-do list tool in these threads, so a thread that works shows the dots. The steps from T3's to-do list are tested only against made-up data.

### Other things worth knowing

- **T3 uses one kind of error for a refusal and for trouble of its own,** also when it had already taken the answer. The app asks once more with the same ID and believes the second reply.
- **An answered T3 question also shows in that thread as a message,** such as "Which size?" with the answer under it. T3 adds it.
- **A thread can only be moved while nothing in it runs.** T3 refuses it otherwise.

## Stage 1: the connection, snoozing and sign-in

Seen on 2026-12-24 with T3 Code 0.1.16, on throwaway servers with their own data. The scripts are in `test/live/`.

### The connection works through the app's server

All 19 checks of T3's connection pass when the messages go through the app (`test/live/connection.ts`). These hold too:

- A message queued in T3's own window shows as "Waiting". After Stop it stays visible, and "Send now" runs it.
- A send-to-user message shows during the turn and after a reload.
- A question or a permission request turns the page's robot red with one line. Once it's answered in T3, the page goes back to normal by itself.
- After a cut in the middle of a reply, the app goes on from the last position and nothing is missing or repeated. A message sent during the cut stays in the box, and sending it again posts it once.
- A thread that isn't on the list is refused by the server, even when it sits in the same T3 project.
- Model, effort, permission mode and interaction mode are the same after sending from the page.
- With 65 turns, scrolling up reaches the first one, each once and in order (`test/live/commands.ts`). Those turns were short failed ones, because real ones would have cost model calls for nothing.
- When T3 stops and starts again, the page says so and reconnects by itself.
- A thread deleted in T3 is only its own project's problem. The page says it's gone, and `npm run remove` takes it off the list. T3 refuses to follow a deleted thread, so without care this would end the connection for every project.

### Snoozing: let it run out

The app may snooze threads over this connection (`test/live/snooze.ts`). For a turn that ended inside a snooze, T3 decides with `snoozedCompletion` in `AgentAwarenessRelay.ts` if the ending stays silent on the phone. The times are seconds since the start of a run. The last column applies T3's rule from the source to the fields seen. No real phone alert was involved.

| How the snooze ends | `snoozedAt` | `snoozedUntil` | Turn ended | Stays silent |
|---|---:|---:|---:|---|
| Not ended yet | 2.4 | 32.4 | 12.5 | yes |
| It runs out by itself | 2.4 | 32.4 | 12.5 | **yes** |
| `thread.unsnooze` | none | none | 10.0 | no |
| A new snooze that ends sooner | 9.5 | 11.5 | 9.4 | no |

**Only running out is safe.** The other two make T3 look at the ended turn as if it had never been snoozed, so it could still send its own alert.

Also seen:

- When a snooze runs out, T3 sends no event and leaves both fields as they are. The app has to compare the time itself.
- A turn that ends inside a snooze doesn't end the snooze.
- A message from the user ends the snooze at once, and empties both fields. So a snooze has to be set again after each message.
- A thread with a queued message from the user can't be snoozed. T3 refuses with "has a queued run and cannot be snoozed". By the source, the same goes for a waiting permission request.

### Long-term sign-in

Pairing once is enough for more than an hour, both with the app running and with it off. T3's tokens end after one hour, so the check ran for 65 minutes (`test/live/signin.ts`):

- **App and T3 off for 65 minutes:** the token had expired. Started again, the app got a new one and connected without pairing.
- **App on for 65 minutes:** the token was renewed under the open connection, which never dropped. A command and its live update still worked after the first token's end.
- T3 lists the app as "Coordinator", with the two permissions it asked for.
- Ending the sign-in in T3 ends the open connection at once. After pairing again, the app reconnects by itself.

Not tested: days or weeks without the app.

### The access that teams share

A tap on the page gets it from a throwaway T3 0.1.18, without T3's own page (`test/live/connect.ts`). The key names its own session, and `t3 auth session` lists and ends that one by the data folder, also while T3 is closed or at another port:

- `t3 auth pairing create` makes a code that works once. T3 lets it live for one second at least. The check uses the same 20 seconds as the app, and no code was left afterwards.
- The access has the two permissions that `team connect` asks for, `orchestration:read` and `orchestration:operate`, and ends after 30 days. T3 can't limit it to some of its projects.
- After an early renewal, only the new access is in T3's list. After Disconnect, T3 answered the old key with 401.
- With this access T3 refuses to start a thread with full access. `auto` is the most that agents get.

### Other things worth knowing

- **Stop holds the queue.** The app stops a turn as T3's own button does, and messages behind it wait. Without the hold, T3 would also throw away the reports of delegated workers.
- **T3's own rule hides some answers.** When the user writes during a turn and work follows the answer, T3 folds the answer away. The app keeps the first real reply after each such message.
- **A turn the user didn't start shows nothing until it ends,** because only then is it clear if it has anything for them.
- **After an update of T3** to a version the app wasn't tested with, the page says so in one line and keeps working if the protocol is the same. `vendor/t3-client/README.md` says how to test and rebuild.
- **A hidden tab closes its connection to the app** and catches up when it's shown. Chrome allows six per address, and each open page holds one. More than six visible windows would still block each other. So a hidden page can't be what raises an alert.
- **T3 starts over after long interruptions.** After more than 128 changes it sends only the recent part again. The app then loads the older part back before it shows anything, so the page keeps its place.
- **The app's folder needs a short path** (about 100 characters with the socket's name). `~/.coordinator` is fine. It only matters when `COORDINATOR_DIR` points somewhere deep.
