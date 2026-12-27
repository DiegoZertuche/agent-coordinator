---
name: verify
description: Use before calling any change to this app done, and before a commit that finishes one. Starts the app safely, tries it like a person would, and tries to break it. Not for changes to documents only.
---

# Verify

**Never use the user's real T3** (port 3773, `~/.t3`), their data (`~/.coordinator`, `~/Coordinators`) or their teams (`~/.agent-team`). `shasum ~/.agent-team/bin/team` gives the same before and after. Stop everything you start, by its process ID.

1. **Run the checks,** both at once: `npm test`, which covers `team/` too, and `npm run test:browser`. With `PICTURES=<empty folder>`, the second one also saves the screens.
2. **Start the app:** `npm run demo` in the background. It has made-up projects and teams, and prints four links. Each link signs in one window.
3. **Changed how it talks to T3?** Also run `node test/live/commands.ts` (no model), `node test/live/connection.ts` (about 12 short model calls), `node test/live/board.ts` (`coord`, linked threads and answers, about 4 short model calls, none with `--no-model`). `node test/live/setup.ts` (no model: New project with T3's answers lost, the files, the notes, data of earlier stages), `node test/live/instructions.ts` (New project, a worker, a suggestion and a compaction, about 8 short model calls), and `node test/live/talk.ts free` (no model: coordinators that write to each other, with T3's answer lost, the app killed and off, and a worker that tries). With `real` instead of `free` it asks a real model, about 6 short turns. `node test/live/settle.ts` (no model, 3 minutes: threads of done tasks, what settling ends in T3, an answer lost, the app killed and off), and `node test/live/files.ts` (no model, about a minute: pictures and files, with T3 stopped, the app killed and T3's answer lost). `node test/live/teams.ts` (no model, 20 seconds: the conversations of a team's agents, with T3 stopped and back). Side by side they take about three minutes. `node test/live/quiet.ts` (no model, 9 minutes: a long turn that T3 stays quiet about, short ones, threads that fail, the app killed) and the same with `real` at the end (about 10 short turns: a scheduled task, and work that is and isn't worth an alert) can run beside them. They start a T3 of their own from the installed `t3` command, or from the one in `T3_UNDER_TEST`, and end with "all checks passed". For a new T3 version, also run `node test/live/update.ts <the new t3>` (no model, half a minute: an update on the same data, with the app off and running).
   **Changed how it looks at teams** (`src/teams.ts`, `team/src/show.ts`)? `node test/run.ts test/real-team.test.ts` runs a real team program with scripted agents, about 30 seconds and no model: it finishes its goal while the app is closed, goes on while the app has lost T3, and is killed, started again and stopped. Another one gets a goal, a message, changes and an approval from the app. These are points 8, 9 and 10 below. It's part of `npm test`, and is skipped without `openboard`.
   **Changed `team/`?** Its end-to-end test runs the real command, board, git and hooks with scripted agents, and its office tests open the page in Chrome. They're part of `npm test`, and are skipped without `openboard` or Chrome, so look for "skipped" and say so. Don't start a team by hand. `team` refuses the person's commands in an agent's session, and nobody gets around that. A real team uses the user's plan, so it needs their OK.
4. **Use it in a real browser** at 1440×900, 1024×768 and 390×844 (with touch). Do what a person would: find who needs you, answer with one tap, undo, read, scroll up, write, stop an answer, open a task and a thread, add a task and start it, switch projects, go back. Make a new project, change a page under Instructions, and restore an earlier version. Open the demo's link for a phone at 390×844, add a phone, turn alerts on and off, and sign a device out.
   **Teams:** within seconds, say who needs you from the list and from the office, at each size. Open Trail Map (a plan), Recipe Box (a question), Weather Desk (at work, and it changes every few seconds), Choir Site (goal met), Bike Shop (stopped) and Night Bus (can't be read). Read the whole plan, a brief and an agent, go into a room from the page and from the office, tap an agent there, and go back. Nobody may walk unless what they do changed. Point at the list while someone starts to need you: it stays still, and sorts itself after you leave. There's no button, box or menu entry for a team that does nothing.
   Talk to them: write to Weather Desk's coordinator and to one of its agents, and see "Waiting to be read" until they answer. Write "yes" to Trail Map, then ask for changes with "ok": neither approves. Approve the plan, undo, approve again. Answer Recipe Box with a tap, or in your own words. Set the next goal for Choir Site.
5. **Try to break what you changed.** A huge message, Enter twice, a reload in the middle, two windows. In the demo, send `cut` to lose T3 during an answer, `ask` for a question, `allow` for a permission request, `fail` for a turn that ends with an error, `long` for a long answer, `talk` to have the coordinator ask another project. A new project with "fail" in its name fails once. Change tasks and ask questions with the `coord` command it prints while the page is open, and write to another project with the line for Juniper's coordinator. For teams, change the files in the `teams` folder that the demo prints while the page is open: delete `port` (stopped), put a port in it that nobody answers (stopped by itself), or write rubbish over `team.db` (can't be read). The rest of the page goes on. `test/browser-teams.ts` has a huge plan, a name that's too long, many teams and a team that dies while it's open. `test/browser-team-talk.ts` has a card that was dealt with elsewhere, two windows, a team that stops while something is typed, a lost connection and a lost T3. Watch where the page stands while text grows: nothing being read may move, and a long new answer shows from its beginning.
6. **Compare** with `docs/look/screens/`, and with the mockups `docs/look/index.html`, `docs/look/instructions.html` and, for teams and the office, `mockup/index.html`. What differs from them on purpose is at the end of `docs/how-it-works.md`. Any difference you can't explain is a mistake.
7. **Report** what you ran and what it showed, with pictures. If something didn't start, give the error. Say what you didn't try.

## What must always work

The first seven hold for teams too.

1. The chat is the same as in T3. Nothing is missing and nothing shows twice.
2. What the user types is never lost and never sent twice, even if the connection drops.
3. When a project needs the user, it's obvious at once, and one tap answers it. A plan is read before it's approved.
4. A project or a team that isn't on the list can't be seen or touched.
5. It works as well on the phone as on the Mac. To check:
   - Do everything from step 4 at 390×844 with touch, through the demo's link for a phone. Every page works at the seven sizes in `test/look.ts`, and nothing jumps when the keyboard opens or closes.
   - Lose the connection in the middle of a tap and of a message. Each is sent once, or stays in the box. Without the Mac, the app opens and says "Can't reach your Mac".
   - The keyboard, the swipe back, the home screen and alerts on a locked phone show only on a real iPhone.
6. The user gets an alert when they're needed, and only then. To check:
   - One alert for each question, permission request, error and reply, on each device that has them on, and a tap opens the right place.
   - None for a thread that finished, a note, a message between coordinators, a turn that ends with `Nothing for you.`, or what the user is looking at.
   - T3 stays quiet only while a phone gets the app's alerts, and has its voice back within 5 minutes after that.
7. A fresh copy works on another computer, with nothing of one person's in it. To check: `git clone . <empty folder>/copy`, and in there `npm ci`, step 1, and `node test/live/commands.ts <another empty folder>`, which starts with no data and goes through `add`, `start` and `remove`.
8. Only the user's own tap approves a plan, and it counts once. To check:
   - `test/real-team.test.ts`: "ok" in the chat and as a change approves nothing, two taps are one, and a tap on an old plan does nothing.
   - In the demo, the same by hand, with Undo and in two windows.
9. Teams keep working while the app is closed or cut off from T3. To check:
   - `test/real-team.test.ts`, with a real team program and scripted agents: it finishes its goal while the app is closed, goes on while the app has lost T3, and is killed, started again and stopped. It's skipped without `openboard`, so look for "skipped".
   - In the demo, `cut` sent to a project's coordinator loses T3 for 6 seconds. Approve Trail Map's plan meanwhile: it still counts.
10. The user's message reaches the agent they wrote to, and its answer shows in the app. To check:
    - `test/real-team.test.ts` for the way there, and `test/live/teams.ts` for the answer from T3.
    - A message sent twice arrives once, and one for a stopped team stays in the box.
11. When the user stops a team, no new work starts. Starting it again loses nothing.
    - Can be checked from step 4 of the merge.

The whole list changes only with the user's OK.
