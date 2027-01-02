# How it works

The whole design, for whoever builds here. [PRODUCT.md](PRODUCT.md) says what the app is for, and [SECURITY.md](SECURITY.md) what must never happen. What was tried on a real T3, and what it showed, is in [findings.md](findings.md).

**The approved look** is [`look/index.html`](look/index.html), [`look/instructions.html`](look/instructions.html) for the Instructions screen and suggestions, and [`mockup/index.html`](../mockup/index.html) for the two tabs, teams and the office. They open in a browser. Pictures of the finished screens are in [`look/screens/`](look/screens/). The older ones on a computer were taken before the two tabs, Projects and Office, were there.

The app was first built in four stages, and some tests and notes still name them: 1 the chat, 2 tasks, threads and answers, 3 New project and instructions, 4 the phone and alerts. Coordinators that ask each other came between 3 and 4, and teams after 4. agent-team was a repo of its own until then. `test/earlier/` holds the few files of the older stages that show old data still opens.

## The idea

Someone runs several projects in T3 Code, with one coordinator per project: the one agent they talk to, which plans, starts threads, checks the work and comes back only when needed. T3 shows that as a list of chats. This app shows what's going on without asking.

1. One page with every project, its coordinator's chat, its tasks and its threads.
2. The chat is the same conversation as in T3. The user can write in either place, and their messages count as theirs.
3. "New project" makes the folder, the T3 project and its coordinator, instructions included.
4. For a big goal, a project can have a team of agents instead of one coordinator.
5. The user hears only when they're needed, and the alert says why.
6. The same app works well on the phone.

**What would make it a failure:** clutter, alerts for things that don't need the user, a task list that's wrong or behind, and touching projects that aren't on the list.

**Not there, for now:** dark mode.

## Why it uses T3's live connection

| | A. A local app on T3's live connection | B. T3's command and tools, as [agent-team](../team/README.md) does | C. A changed copy of T3's own app |
|---|---|---|---|
| The user's messages count as theirs | Yes | No, T3 marks them as not from the user | Yes |
| Live replies and permission requests | Yes | Only by asking again and again, and no permission requests | Yes |
| Upkeep | Check again with each T3 update | Lowest | Highest: a huge app that changes daily |
| Phone | Yes | Yes | No |

**A was chosen.** Its price is that this connection is internal to T3 and can change with an update. See [T3 updates](#t3-updates).

## The parts

```text
 Mac browser ─┐                      ┌─ T3 Code: chats, threads, live state
              ├─ the app's server ───┼─ the app's own data: projects, tasks,
 phone ───────┘   (on the Mac)       │   questions, decisions, which teams
 (Tailscale)            ▲            └─ team/src/show.ts, which reads teams,
                                        and team/src/act.ts, which starts them
                        │
             `coord` command, used by the coordinators
```

**The server** is a small Node program in TypeScript, which Node runs directly. It holds the only connection to T3 and passes updates to open pages as they happen. It uses T3's own client code, bundled into one file in [`vendor/t3-client/`](../vendor/t3-client/README.md).

**The page** is plain HTML, CSS and JavaScript, without a framework. A package is added only when it clearly earns its place, such as the one that shows Markdown safely. The page gets short chat items with finished, safe HTML. It never gets one of T3's IDs, except inside the link that opens a thread there.

**The data** lives in `~/.coordinator/`, outside every project, so nothing lands in a repo. It's one SQLite file that the server and `coord` both write to, and the server notices the other's changes within half a second.

- **Nothing live is stored:** no copy of a chat, and no thread titles, states or replies. Those always come from T3. What the user writes to a linked thread is noted, because its coordinator has to hear of it.
- **"Needs you" is never stored** either. A task needs the user while it has an open question, and that's worked out each time.
- **Numbers such as `q3` are never used again,** also after a removal.
- **Older code can open newer data.** The database's `user_version` stays 2 as long as tables are only added. So a new part gets a table of its own, and going back to an older version of the app keeps working. `test/upgrade.test.ts` checks both ways.

| Where | What |
|---|---|
| `src/main.ts`, `src/parts.ts`, `src/config.ts`, `src/node-version.cjs` | The commands, how the parts are put together, the folders and ports, and saying in plain words if Node is too old (the versions are in `engines` in `package.json`) |
| `src/gate.ts`, `src/link.ts`, `src/t3.ts`, `src/device.ts`, `src/thread-id.ts` | The way to T3: the check of the list, following threads, the connection, the key, and reading a thread's ID or link |
| `src/chat.ts`, `src/whole.ts`, `src/view.ts`, `src/worker.ts`, `src/screen.ts`, `src/markdown.ts`, `src/pictures.ts` | From T3's thread to what the page shows |
| `src/uploads.ts`, `page/files.js` | Pictures and files on their way to T3, and at the message box |
| `src/models.ts`, `src/model-picks.ts`, `page/model.js` | Which models T3 offers, a choice on its way to T3, and the button, the list and the screen for it |
| `src/context.ts`, `page/context.js` | How full the coordinator's session is, and the ring in the message box that shows it |
| `src/web.ts`, `src/codes.ts`, `src/devices.ts`, `src/tailscale.ts`, `src/qr.ts`, `src/road.ts`, `page/road.js` | The two doors, sign-in, the way out of a dead connection, and the phone's address with its QR code |
| `src/store.ts`, `src/board.ts`, `src/coord.ts`, `src/answers.ts`, `src/requests.ts`, `src/left.ts`, `src/written.ts` | Projects, tasks and questions, `coord`, answers on their way, which questions have left the chat, and what the user wrote to threads |
| `src/pages.ts`, `src/instructions.ts`, `src/files.ts`, `src/home.ts`, `src/render.ts`, `src/suggest.ts`, `src/patch.ts`, `src/setup.ts`, `src/adopt.ts` | The instructions, a coordinator's files, suggestions, New project, and coordinators that were there before |
| `src/teams.ts`, `src/team-view.ts`, with `team/src/show.ts` | The way to teams: the check of the list, reading them, the user's calls, and from a team to what the page shows |
| `src/team-answers.ts`, `src/talks.ts`, `src/team-chat.ts` | The user's taps on a team's cards, with Undo, and the conversations with its agents |
| `src/team-board.ts`, `page/wall.js` | A team's board: its threads, one of them, and what the user writes there |
| `src/team-setup.ts`, `src/team-care.ts`, `src/team-words.ts`, with `team/src/act.ts` | Making a team, starting, stopping and pausing it, its settings, the teams' access to T3, and what went wrong in plain words |
| `page/archive.js` | Archiving a project and bringing it back, on the page. The rest is in `src/store.ts` and `src/team-care.ts` |
| `page/teams.js`, `page/team-new.js`, `page/team-set.js`, `page/office.js`, `page/order.js` | A team's pages, New project with a team, Team settings, the office, and the order of the list on a computer |
| `src/notes.ts` with `changes.ts`, `messages.ts`, `stuck.ts` | What the app tells a coordinator |
| `src/alerts.ts`, `src/team-alerts.ts`, `src/push.ts`, `src/quiet.ts`, `src/settle.ts` | Alerts, what a team has for them and who tells the user, a quiet T3, and settling the threads whose work is checked or whose tasks are done |
| `src/autostart.ts`, `src/running.ts`, `src/build.ts`, `src/log.ts`, `src/starter.ts`, `src/command.ts` | Starting with the Mac, asking the app that runs, its version, its log, the small start scripts, and finding other programs |

## Projects

- **Nothing about one person's setup is in the code:** no folders, names or IDs. A new install starts with no projects. "New project" makes one, and `npm run add` adds a coordinator that already exists.
- Each has a name, a one-sentence purpose, a folder, a T3 project and a coordinator thread. A coordinator's own T3 project and the one its workers use can differ.
- The server only reads or acts on these projects, their coordinators and the threads those coordinators linked. Everything else in T3 is refused in the server itself, not just hidden on the page. A thread that T3 says sits in another project is refused too, and nothing from it is passed on.

### An archived project

The user can put a project away and bring it back, in the "…" menu and in the group "Archived" at the end of the list. The table `archived` notes that, and nothing else changes, so it comes back as it was, in its old place.

- **The page gets only its name, its robot and one line** about how it is. It's in no list, office or alert, and the server refuses every other tap on it, also from a page that hasn't heard yet.
- **The app causes no turn there.** Notes about changes and stuck threads wait until it's back. A message to or from it is refused, and the coordinator who tried is told why. In an archived project `coord`, `ask` and `suggest` say that the user sees this once it's back, and nothing about getting an answer now. One that was on its way waits. An answer the user had tapped just before still goes out.
- **T3 is kept quiet about it as before.** The app goes on following its threads, snoozes what works for up to 5 minutes at a time, and settles the threads that are checked or whose tasks are done. More work there takes a check back as always, so `coord` says what's true once the project is back. None of this starts a turn. Without the snooze, T3 would send an alert for each turn that still ends there.
- **What came up meanwhile sends no alert** when it's back. It's in the list then, like any other question. While it's away, its alerts stay as they are in the database and nothing of them goes out. "Bring back" ends them, and what comes after that is news. Undo doesn't (`undone` in the call), so what was waiting is still sent.
- **A question that has left the chat stays where it is,** under its task, whether the project comes back by Undo or "Bring back". If its coordinator brought it into the chat again with `coord ask q1` meanwhile, it's there. That gives its one more alert after Undo, and none after "Bring back".
- **An alert from before that's tapped now** opens the list, which says that the project is archived.
- **A team is stopped first,** as with "Stop the team". The server archives it only once the team is off, also if the page was closed by then. Another tap on Start or Stop before that is the one that counts, also while a slow team is still asked whether it runs. If the stop fails, it says why and the team stays in the list. It also stays there after such a tap, or if the app itself ends in between, and the page that asked for it says that it isn't archived.
- **T3 may still alert the user for agents that finish after the stop,** as with "Stop the team". It's agent-team that snoozes their threads, and it's off by then.
- **Undo brings back a team that ran and starts it again.** "Bring back" starts nothing.
- **An archived team has nothing to say, as it's off.** The app also stops telling it that it speaks for it. So if someone starts it in a terminal, agent-team tells the user by itself, within 3 minutes. The group says "Running" then.
- **Names and folders stay taken,** and what's refused says that an archived project has it. `add` and `remove` work as before. `add` leaves it archived and says so.

## The chat

- It shows the user's messages and the coordinator's final reply for each turn. Work in between is one quiet "working" line. Worker messages and automatic checks aren't shown.
- **A turn that the user didn't start and that has nothing for them is hidden.** It ends with exactly `Nothing for you.`, `No response needed.` or `No response requested.` The same text shows if the user started the turn or wrote during it.
- **An answer in the middle of a turn stays visible,** by T3's own rule. If T3 folds away the first real reply after a message of the user, the app keeps it.
- **Text that's being written** shows once it has a second paragraph. If it turns out not to be the final reply, it folds into one quiet line, "Earlier in this reply". Shorter remarks stay hidden. Folding never moves what's being read.
- It opens at the first unread message. Drafts are kept per project on that device.
- **Stop does what T3's own Stop does:** messages behind it are held. Such a message says "Waiting", with "Send now". Stopping without the hold would throw away the reports of threads the coordinator started.
- **Sending never changes the thread.** Model, effort, permission mode and interaction mode stay as they are. The user changes the first two [on their own](#the-model-of-a-coordinator).
- **Pictures and files in a message** show with it, whoever sent them: [below](#pictures-and-files).
- **Pictures that a reply names** show only if they're in the project's folder in T3, or in a worktree that T3 itself reports for one of that project's threads. The name of a folder proves nothing, and a link that leads elsewhere is refused.

### Pictures and files

```text
 page: add ─► made smaller ─► kept in the browser ─► upload ─► Send
                                                       │         │
 server:                         checks size and kind ─┘         └─ swaps the page's IDs for T3's
                                                       │         │
 T3:                       a signed address, one file ─┘         └─ copies the files into the thread
```

- **The app does what T3's own window does:** it asks T3 for an address for one file, sends the bytes there, and names the file in the message. T3 copies it into the thread and clears away what no message took after a day. The app lets go of the first copy as soon as the message is in.
- **The server passes the bytes on as they come.** A file on its way is never whole in its memory, and never on disk. It needs a size, and one that's too large is refused before anything is read. The first bytes say if it's a picture: GIF, JPEG, PNG or WebP. Everything else is a plain file, also an SVG.
- **The page never sees T3's IDs or addresses for files.** It uses IDs of its own, and a message can only take what was uploaded for the same project. For a picture in the chat it names the message and the place in it.
- **Pictures show, files don't open.** The server looks at the first bytes again before it passes a picture on, so nothing that could run in the page ever gets there. A file shows as its name, with the link to T3.
- **The page makes pictures smaller** (2000 pixels, 10 MB) and turns what T3 doesn't take, such as HEIC, into JPEG or PNG, one after the other. That's why HEIC depends on the browser. Redrawing also takes out what else is in a photo, such as where it was taken. A small one goes as it is.
- **A draft keeps its files:** their names with the text, and the files themselves in the browser's own storage (IndexedDB), until the message is sent or they're taken off. After a reload the upload goes on, but the message waits for another tap on Send.
- **Nothing is sent twice.** A message keeps its ID through every try, and T3 answers a repeat without doing it again, also when the files are gone by then. If T3 or a restarted app no longer has the files, the page uploads them once more and sends the same message. If words or files change after a try whose answer got lost, the draft becomes another message but remembers the one before. When that one turns up in the chat, what it held leaves the box, unless it was sent again about another task. A message that says the same about the same thing with the same files as one of those tries is that try, and goes out under its ID. A phone that's signed out lets go of the files, but keeps the words with that ID.
- **T3's limits** for a message are the app's too: 100 files, 80 MB of pictures, 10 MB for a picture. T3 would take files of up to 2 GB, but the page has to keep them, so here it's 50 MB. Each file has 5 minutes to arrive, because T3's server and the app's end a request after that. So files go one after the other.

### The model of a coordinator

The button in the message box shows what T3 has for the thread, such as "Opus 5.6 · high", and changes when it's changed in T3 or on another device. A tap on another one goes this way:

```text
 page: a tap ─► server: noted in `modelPicks` ─► the reply that runs ends ─► the gate asks T3 again ─► T3
                                                                             what it offers
```

- **What there is comes from T3's own catalog,** and no list of models is in the code. The app shows the providers that are turned on, installed and signed in there and that can run in `auto` mode, by the rules of T3's own list. A provider with backends of its own shows what those have that can be used. Of each kind of model there's the newest, what the user added to T3 themselves, and always the present one, also if it's older, its provider is off or the catalog doesn't know it. Names and efforts are the provider's. Claude stands first, the others in T3's order.
- **Another effort changes only that.** Fast mode and the rest stay. Another model keeps the effort if it has it, or else takes its own default, and keeps the other settings that it has too. The permission mode isn't part of the call.
- **It counts from the next reply.** T3 would give a new effort to a reply that's running, and refuses another provider during one. So the choice waits in the app until the coordinator rests. The page shows it at once and says from when it counts. A message that's sent right after a choice waits for it, for 5 seconds at most.
- **Each choice reaches T3 once.** It's stored before it's sent and keeps its ID through a lost answer or a restart. The last tap wins, also from another device. Going back to the model that T3 still has leaves its settings as they are there, except for an effort that the user tapped meanwhile. If the model was changed in T3 meanwhile, that's later and stays.
- **If T3 says no,** or no longer offers the model, the page says so and shows what T3 has. It says no if a command still runs in the background and the change would end it, and the page says that too. If T3 is away, nothing is noted.
- **An effort goes with the model it was tapped for.** If the coordinator has another one by then, the page says that it has changed.
- **From one provider to another** T3 gives the new one the chat itself, as text in front of the next message, and not a summary. It leaves out the oldest parts of a long one. Back again, it gives only what came in between. The page says so before the next reply. The coordinator keeps its folder, its files and its thread, so its tasks and links stay.
- **Only a tap on a signed-in page does it,** for a coordinator on the list. Threads and a team's agents have no button, and `coord` has no command for it.
- **Codex as a coordinator** was [tried](findings.md#codex-as-a-coordinator). It loads only `AGENTS.md` by itself, which tells it to read the other files in full at the start and after a compaction.

### How full the session is

The ring beside Send shows how much of the model's context the coordinator's session uses, and a tap on it shows the numbers. The percentage means what it means on T3's own page: what's in use of all that fits, not of what's left until a compaction. [findings.md](findings.md#how-full-a-session-is) has what T3 sends, and when.

- **It's what T3 said last** for the session that the thread has now. A subagent's own numbers aren't part of that. After a compaction it's what T3 says is left.
- **What T3 hasn't said isn't there.** There's no ring before the first reply, after a switch to another provider, and for a provider that doesn't say both numbers.
- **After a change of model there's none until the new one has said its own.** T3's page goes on showing the old numbers meanwhile. Another effort changes nothing about it.
- **Its place in the box is always kept,** so nothing moves when it comes, changes or goes.

## Tasks, questions and `coord`

Coordinators keep their list through a small command instead of editing a file, so the page can always read it and two writers can't overwrite each other. `~/.coordinator/coord help` lists all of it.

- **Tasks** have a title, a short "now" line, optional steps, a state (needs you, working, to do, done) and any number of threads.
- **Questions** belong to a task and have a text, a reason with the coordinator's recommendation, and two to four short answers. A question can carry a link or a picture. Free text is always possible through the message box.
- **"Needs you" always means an open question.** Something ready for review or a failure is one too, with answers such as "Looks good" and "Not yet".
- **A question never changes.** To change one, the coordinator closes it and asks again, which gives a new number. So an answer only ever belongs to the words that were on the screen.
- **Decisions** are dated notes the coordinator must remember. There is no screen to edit them: people tell their coordinator, and it changes them with `coord`.
- **`coord` finds its project** by the folder it runs in: the coordinator's own, the project's, or anything inside them. `--project <name>` works everywhere. It works when the server is off. It always uses the data folder it sits in, so a test copy can't reach the real one, and it never opens the key for T3.
- **What it leaves out, it says.** `coord` alone shows everything that's open and ends with what isn't shown, so a coordinator that lost its memory never believes it has seen it all.

**Adding a task on the page** is instant and costs nothing. The coordinator sees it the next time it runs `coord`. **Starting one** sends the coordinator a message.

**In T3, a question is plain text.** `coord ask` gives the coordinator one line to end its reply with, holding the question and its answers. T3 shows that line, and the page shows the card in its place, so it appears once in each.

**Questions don't use T3's own question tool,** because that holds the coordinator's turn until the user answers, and it couldn't handle anything else meanwhile. If a thread does ask through T3, one question with two to four answers gets a card in the same style. Anything else keeps one red line with the link to T3.

**A permission card** shows the exact command and offers only Allow once and Deny. T3 doesn't pass on what a file edit would change, which web page would be opened, or what a subagent would do, so those keep the red line too ([findings.md](findings.md#what-a-permission-card-cant-show)). A card from a thread has one quiet line with the thread's title.

### How an answer travels

```text
 tap ─► held ──5 s──► sending ─► sent        question: answered, with the answer
         │              │
         ├─ Undo ─► undone                    question: open, as before
         │              ├─ T3 refuses twice ─► refused      question: open again, and the card says so
         │              └─ connection lost: stays "sending", same ID again once connected
         └─ T3 no longer has that request ─► dropped  the page says that nothing was sent
```

- **Undo lasts 5 seconds** and is on every card, also on a permission. The answer then goes to the coordinator as the user's message, such as "Reminder emails: The day before".
- **A tap counts once, however often it gets there.** Each has an ID of its own, and the app gives the same one the same answer again without doing it again (`#once` in `src/web.ts`). A connection that seemed dead can still bring what was sent on it long after, and without the ID an answer that came late would take back an Undo. Messages always had one. The user may also have tapped again after a try that came to nothing, and then pressed Undo. So the page counts its taps, and one that comes after a later tap on the same card does nothing.
- **A tap counts only for a button that stood still.** A reply growing above a card pushes its buttons down, so a tap on one that moved within the last moment does nothing.
- **Each step names the state it starts from,** so a second window or a double tap can't take the same step twice. A different answer gets "Already answered."
- **T3 remembers each ID,** also of something it refused. So a repeat after a lost connection keeps its ID, and a new tap gets a new one. T3 uses the same error for a refusal and for trouble of its own, so after one the app asks once more with the same ID and believes the second reply.
- **While T3 can't be reached,** an answer stays held, and Undo keeps working.
- **`coord close` and `coord remove` refuse** while an answer is on its way, and print it.
- **A request from T3** is known by its thread, its ID and everything the card showed. The server compares that at the tap and again just before sending. If anything differs, nothing is sent.

If the user writes instead of tapping, here or in T3, the coordinator closes the question with `coord`.

### Once the user has written

**The open questions step aside** (`aside` in `src/view.ts`), because it's the coordinator's turn then. Their cards and red marks go on every device as soon as T3 has the message. The marks come back when the coordinator is through, if it didn't close them. The card doesn't come back into the chat, as the next part says. For `coord` and `status.md` they stay open all along.

- **Nothing is stored for this.** The app reads it from T3's state: whether something the user wrote after the question still waits, or is in a turn that goes on. So it's right again after a reload or a restart, and stays as it was while T3 is away.
- **It ends with the turn,** also if that fails or is stopped, or with an answer that T3 marked in a turn that goes on, if Claude had read the message by then. A message that T3 holds back after Stop doesn't count.
- **Only what the user wrote counts,** not a tap on an answer or on Start, a note, or another coordinator's message. Permission requests, T3's own questions and suggested changes stay, because they need a tap.

### One question in the chat

**The chat shows one question of `coord ask` at most:** the newest, and only until the talk moves on. It has moved on once the user wrote something or answered another question, or the coordinator asked a newer one. The card then leaves the chat for good, also after a reload or a restart, and on every device.

- **It isn't lost.** It stays open for `coord` and `status.md`, and the user answers it under its task, or on a phone's home. On the phone's tabs the red dot is where the card is: on Tasks for one that has left the chat. On a computer with the panel closed, the button "Tasks" has that dot. Its alert stays, and leads to its task. In the chat its line is plain text again, as T3 shows it.
- **Where a project shows only one,** in the list on a computer and in the office, it's the first one in the chat. If none is there, it's the first one that's open.
- **Closing or answering the newer one doesn't bring the older one back.** Undo brings back the one whose answer was taken back, or the one that had left because of that answer. If a newer one was asked meanwhile, that one stays, and the other is open under its task.
- **The coordinator brings one back with `coord ask q1`,** when it needs the answer now. It keeps its number and its words, so there's no second card. One that stands in the chat leaves for it. The user gets one more alert for it, by the usual rules, because the coordinator is waiting for the answer. If it's in the chat already, there's none.
- **`coord` says in one line** which questions are open but no longer in the chat: when it asks, when it brings one back, and when it runs alone.
- **Permission requests, T3's own questions and suggested changes** are apart from this. They stay in the chat until they're answered, and answering one doesn't move on from a question.
- **What is stored** (`passed` in the database) is why each question left. A newer question and an answer note it as they come. `src/left.ts` notes that the user wrote something, because T3 sends only the last turns of a chat after a restart. If the user wrote in T3 while the app was off, it reads further back. What counts is when they wrote it, not when it got its turn: a question asked while a message waited stays. T3 only knows when a message got there. So the app notes for each of the last messages when the user pressed Send (`sendings`), and a question asked while the message or its files were on their way stays too. Each line of the page's live data carries the time on this Mac (`at`), and the page sends back the last one it had when the user tapped (`saw`). So a phone's own clock and the way here don't count, however long it takes, and a question that hadn't got to the page yet stays. A tap on an answer says it too. Without it, or if it makes no sense, a message counts from when it got here, less the time its files took. Alerts go by the same times: a reply that came while the user's words were on their way to the coordinator, a thread or a team still alerts, and so does one that came while an answer waited for Undo. For old turns T3 doesn't say when that was ([findings.md](findings.md#small-faults-from-daily-use)), so the app takes the earliest it can have been. `lastWrote` keeps the last such time and `shownAgain` when a question was brought back, never earlier than that. So it stays even if the clock was set back.
- **A team's coordinator** follows the same rule with what it asks with `team ask`. Such a question waits above the goal under **Briefs** once the talk has moved on, and the button "Briefs" or the tab has the red dot. Nothing is stored for it: `passed` in `src/team-answers.ts` works it out from what the team keeps, each time. So nothing brings one back into the chat but Undo.
  - One thing is different: for what the user wrote in T3 itself, a team only knows when its coordinator began to read it. So a question that was asked while such a message waited in T3 leaves the chat too.
  - Everything else stays in the chat until it's settled, because it approves or spends something or holds someone up: a plan, work to check, a limit, hours that are over, an agent that failed, a session that waits in T3.
  - What the user writes never answers the question. It stays open in the team, and its row and the office still say that the team needs them.
  - **"Not needed any more"** puts such a question away, under Briefs and on a phone's home. Only a question that has left the chat has it, and the app refuses the tap for anything else. It's held for Undo and sent once, as [every tap](#answering-a-team) is. For the team it's an ordinary answer (`PUT_AWAY` in `src/team-answers.ts`), so a program from before this takes it too. Its words say that nothing was decided or approved, and that the agent may ask again in a new question. Until then an open question keeps the team from finishing its goal. In the chat it's the line "You put away …", because the user wrote nothing. Unlike an answer, it doesn't move on from the question that stands in the chat.

## A thread

All of it can be read here: what the thread, its coordinator and the user wrote there, from the newest message back to the first. It opens at its end, like the chat. At its start stand the title, what it was asked, its task and "Open in T3".

- **Asked to:** one plain sentence the coordinator writes when it links the thread. T3's own first message is a long brief. It stands below that, shortened to five lines, with "Read all of it".
- **State:** live from T3, except that a thread shows "needs you" while its task has an open question on the page.
- **What the app can do there:** read, answer a request, pass on what the user writes, snooze it while it works, and settle it once its work is checked or its tasks are done. No message of its own, no stop, no other change.

### Reading a thread

`src/whole.ts` turns what T3 has of a thread into what the page shows, `src/link.ts` follows the thread and loads its older parts, and `src/view.ts` makes the text safe.

- **Who wrote what** comes only from what T3 notes with each message, never from its words. The user's words are in their bubble, and the thread's are plain text. What its coordinator wrote stands as "From Juniper", as messages between coordinators do. Another thread of the project goes by its title, and everyone else is "another agent", "a scheduled task" or "a guest". T3's own notices are left out.
- **Work is one line,** such as "Worked for 14 minutes", above the reply. While a turn runs, its remarks show as they come. Once it's through, they stand behind that line, as in T3, and a tap opens them. Remarks that are on the screen at that moment stay until they've left it. The latest turn stays open if it was stopped. A message that joins a running turn splits it, and the rest is "Continued for …".
- **Commands, their output, file edits and thoughts never reach the page,** also not hidden. Neither does what the thread's own sub-agents say. While it works, the present step of its to-do list stands at the end if T3 has one, otherwise the dots.
- **Long ones come in parts.** T3 sends the recent turns first, and older ones load on the way up. The gate asks T3 for each part, and before it hands one on it checks again that the thread is linked, sits in the project and isn't a team's. If it isn't so any more, nothing of that part gets out, and the thread leaves the page. A turn whose beginning isn't loaded yet shows only its reply, so nothing above it changes later.
- **A page gets only the thread it has open.** It says which one, with an ID of its own that it makes when it's loaded. When the user leaves the thread, the page says that too, if need be once the Mac can be reached again. The app remembers it for 10 minutes after the page has lost its connection. Then a thread that no page has open is let go: nobody gets it, and after the next break in the connection to T3 the app has only its recent part again, and follows it only as long as its work isn't done.
- **After a new start of the app** the page says again what it has open. The app then has only the recent part, so the page keeps the older ones it had. If so much came meanwhile that something would be missing in between, it opens the thread anew at the same place.
- **While older parts load,** the first message in view stays where it is, not what stands above the thread's beginning. So whoever scrolls up reads on. If T3 can't be reached, what's there stays, and the rest loads once it's back.
- **It opens again where the user left it,** and if that was its end, at the first message that has come since. The browser keeps the place (`places`), only as the IDs of two messages for each of the last 60 threads, and forgets it with the sign-in. An alert leads to what's new instead. If the place is far up, the page looks for it for 4 seconds at most, and else opens at the end.
- **Finished, settled and archived threads** can be read as far as T3 gives them. The pages of a team's agents are apart from this.

### Writing to a thread

The message box on a thread's page writes to that thread. It arrives in T3 as the user's own message.

- **Who it goes to is always written above the box:** To “Fit checkout on a phone”, with the button "Write to the coordinator". The title is in quotes, because many read like an instruction. The button turns it into "To the coordinator, about “…”", which works as "About …" does on a task's page. Without room for all of it, only the title is cut, and on a phone "about …" is left out, because a letter or two of it would say nothing. Only the user turns it. Each of the two has a draft of its own, so words for one never go to the other.
- **If the thread leaves the project while something is typed for it,** the page stays, says so, and keeps the words, but not what was written there. Nothing goes to the coordinator in its place. If nothing was typed yet, the chat opens, and the box lets go of the keyboard, so that what the user is about to type doesn't go to the coordinator. The same goes for a project that's archived or taken off the list in another window.
- **What was said to the thread** is part of its conversation. What the user wrote to the coordinator about it stands above that, under "You and the coordinator". The thread's cards stand at the end.
- **`src/gate.ts` checks again right before it sends:** the thread is linked, T3 says it sits in the project, and it isn't a coordinator's own. A thread that asks something gets nothing, because T3 could take the message as the answer. Neither does an archived one. The page says why, and the words stay in the box.
- **An agent of a team is never taken for a linked thread,** also if a coordinator linked it. Only the team gives it work, tidies its thread and keeps T3 quiet about it. So the gate doesn't let it be shown, written to, answered, snoozed or settled, and `coord` says why and how to take it off. The page says where to write to it instead. Before it writes to a thread or settles one, the app reads the teams on its list, also if no page is open. If a team can't be read then, it goes by what it last saw. As long as the coordinator keeps such a link, the team's page doesn't show that agent's conversation either.
- **Once:** each message has an ID that T3 takes only once. If T3's answer gets lost, the message counts as sent as soon as it shows in the thread, also after a restart of the app.
- **In a thread that works,** T3 puts the message into the running turn. One that's settled comes back into T3's list.
- **Its coordinator gets no turn for it.** It reads what the user wrote with the next `coord` command it runs, once, also if that command takes the thread or its task off the list. A command that fails tells nothing, so it's still to come. The first time it gets up to 1000 characters of each message. `coord` alone and `status.md` have the last five, shorter, and `coord --all` has all. Whatever is cut says where the rest is. So this costs nothing but the few words. If the thread tells the coordinator something afterwards, that starts a turn as always.
- **The turn that answers the user isn't stuck work,** so the coordinator gets no note that it ended. If it failed, it does. A failure from before that is no news any more once the user got the thread going again, so there's no note about it either. If the thread finishes its work in the user's turn, its coordinator learns that only from the thread, or when it looks.
- **It takes a check back,** as any other message does, and `coord` says that the thread has to be checked again. After a new check it's settled. A thread whose task is done stays in T3's list once the user has written there, until it's checked or its task is done again.
- **A question in the chat stays there.** Only what the user writes to the coordinator moves it on to Tasks. In a thread they haven't written past it.
- **While the project is archived, nothing can be written.** A page that hasn't heard yet says "Not sent", and the words are in the thread's box again once the project is back. For the alert about an answer that came meanwhile, the same goes as for all others.
- **No pictures or files,** because the app's uploads belong to the coordinator's chat.

## What a coordinator is told

**The text** has three parts:

- **The fixed part,** `AGENTS.md`: the job, the folders and files, launching and checking threads, and `coord`. It's the same for everyone and comes with the app, so an app update can improve it. People can read it in the app but don't edit it there. The text is [`texts/coordinator.md`](../texts/coordinator.md).
- **Ways of working,** `ways-of-working.md`: how the person likes to work, for all their coordinators. How to talk to them, when to interrupt, what always needs their OK, the default model, how to set up a project, and how work gets checked. Everyone starts from the same default, [`texts/ways-of-working.md`](../texts/ways-of-working.md), whose part on setting up a project comes from [Boris Cherny's thread of 2026-12-23](https://x.com/bcherny/status/2135821781680509089). Each person then changes what they like, and an app update never touches it.
- **For this project:** its name, purpose and folder, and any rules the user gives for it.

None of the texts name a folder, person or ID. The app fills those in for each project, on whatever computer it runs. If two disagree, the project's rules win, then the ways of working. The last two live in the app's data, so changing them never needs a code change.

**How a coordinator gets it.** Each coordinator has its own small folder, outside the project's folder and outside `~/.coordinator/`, where the key for T3 is. For new ones that's `~/Coordinators/<name>`, or where `COORDINATOR_HOMES` says. The always-loaded part stays short, because long instructions are followed less well.

| File | What's in it | Loaded | Who changes it |
|---|---|---|---|
| `AGENTS.md` | The fixed part | Always | Comes with the app |
| `ways-of-working.md` | How the user likes to work, for every coordinator | Always | The user, or a suggestion the user taps Add on |
| `project.md` | This project's name, folder, purpose, agent and special rules | Always | Same as `ways-of-working.md` |
| `status.md` | The coordinator's thread ID, open tasks, questions waiting for the user, running threads. Written by the app whenever they change, so after a compaction the coordinator sees the present state and not a summary of it | Always | The coordinator, through `coord` |
| `decisions.md` | What the user decided for this project, with dates | When needed | The coordinator, through `coord`, also when the user wants one changed |
| `checklists.md` | How to brief a builder, how to check finished work and how to run routines. Shared by every coordinator | When needed | Same as `ways-of-working.md` |

- `CLAUDE.md` only loads the four that are always needed, so any other agent can start from `AGENTS.md`. Claude Code reads it at the start and again from disk each time the chat is compacted, so it can't be summarized away.
- `CLAUDE.md` has to sit at the top of that folder. Claude Code doesn't reload one from a subfolder by itself after a compaction.
- Workers run in the project's folder or a worktree of it, so they never load these files. They aren't secret, though: workers run as the same Mac user and could open them.
- **"Start now" is in the first message** and not in `AGENTS.md`, because that is loaded again after every compaction. The coordinator could say hello again in the middle of its work. The app shows it as the last part of "What comes with the app".

**Changing it**

- **The user, in the app:** an Instructions screen with "Ways of working", "This project" and the checklists. Edit, save, and see earlier versions with one-tap restore. Undo after a save lasts 8 seconds.
- **A coordinator:** `coord` can suggest a change to any of them. The user sees a card with the exact old and new wording and taps Change, Add or Remove, or Don't. Nothing changes before that. The server enforces this, because these rules include what needs the user's OK. An answer typed in T3 doesn't count, so the line there says to open the app. If the page has changed since, the card says the suggestion no longer fits. After Don't there's no message: `coord` and `status.md` show how the last three ended.
- **After a change** the app rewrites the files and sends each affected coordinator a short, quiet note with the new wording, because an open chat only rereads the file when it's compacted or restarted. The note goes out once nothing has changed for 15 seconds, so several quick saves make one. If the wording is longer than 1,500 characters, it names the files instead.
- **If a file was changed outside the app,** the app keeps that text, puts the approved one back, shows the difference and asks the user which one to keep. It looks every second, and acts once the file has been still for 2 seconds. If the file changes again meanwhile, that is another card, and a tap on the old one does nothing. A changed `status.md` or `decisions.md`, or a file that lost its shape, is kept in `kept/` in the same folder under an ID such as `k1`, and the coordinator is told. `coord remove k1` marks it as dealt with, and the file stays.
- Text that isn't saved stays on that device. If the page got a newer version meanwhile, saving never overwrites it: the person sees both and picks.

**A coordinator that was there before** keeps working as it is. `npm run instructions` gives it these files. Its own files with the same names move into `kept/`, and `--undo` brings them back.

**Not in this folder:** how to run and test the project, and its code rules. Builders need those, so they go in the project's own `AGENTS.md`. Nor secrets, nor what a coordinator learns along the way, because Claude Code already keeps such notes per folder.

## Notes from the app

What the app tells a coordinator by itself never looks like the user. Only what the user types or taps goes over the live connection. Notes go through T3's own command, `t3 thread send`, which marks them as not from the user.

- **That command has full access for itself,** for about a quarter of a second, because it runs as the Mac's user. The coordinator's thread and the turn stay in `auto`. It sits behind `src/gate.ts`, which allows it only for a coordinator's own thread on the list.
- **A note goes out only while the coordinator rests and nothing waits for an answer.** T3 would take it as the answer to an open question of its own. If a running turn failed, a note behind it would stay held. What the user has waiting in that chat goes first, also after a Stop.
- **The command takes no ID,** so the app looks in the thread for the note before it sends it again. After a long break it reads further back first, because T3 sends only the last part of a chat.
- `src/notes.ts` sends every note, one at a time per coordinator. What there is to say comes from its sources: `src/changes.ts`, `src/messages.ts` and `src/stuck.ts`.

## Coordinators that ask each other

"Ask Postcard which day the January issue goes out", said in Juniper's chat, brings the answer into the same chat. It's allowed by default, without a card or a tap.

- **`coord tell <project> "<message>"`** writes the message down, up to 2,000 characters. `coord` alone shows a coordinator whom it can reach, and whether its messages have arrived.
- **Only between coordinators on the list.** T3 gives every thread's shell the thread's ID (`T3CODE_THREAD_ID`). That's how a coordinator is told apart from a worker in the same folder, and why none can speak as another. So `tell` has no `--project`. Outside T3 only a coordinator's own folder counts.
- **The app brings it** as a note: once, in order, and only while the other one rests. While the app is off, it waits. The gate checks both ends.
- **What the other one gets** says who it's from, and that it's a request and not the user's OK: [`texts/message.md`](../texts/message.md).
- **Six messages** may go between the same two until the user writes in either chat. Then `coord` says to ask the user, and the server brings no more either. The app has to run to notice that the user wrote.
- **On the page** it stands in the chat of the one that got it, as "From Juniper" with that project's small robot, and the text in grey. It shows even if the coordinator has nothing for the user. The app goes by T3's ID for the message, so text that only looks like one is never shown that way. A long one folds.
- A project that was renamed or removed keeps the name it had. What hasn't arrived when one of the two is taken off the list is dropped.
- Someone who doesn't want this for a project writes it on that project's page.

## Teams

A project has either a coordinator or a team of [agent-team](../team/README.md). The app makes teams, shows them, starts and stops them, and the user can talk to them and answer them.

```text
 page ◄── src/web.ts ◄── src/team-view.ts ◄── src/teams.ts ◄─ lines of JSON ─► team/src/show.ts ─► a team's files
          sends what's    plain words and      checks the                       agent-team's own,
          new             safe HTML            list                             only reads

 page ──► src/web.ts ──► src/team-answers.ts ──► src/teams.ts ── with person.key ──► the team's own program
          a tap waits    for Undo                a message, an answer, a goal        decides, and wakes the agent
                                                                                               │
 page ◄── src/team-chat.ts ◄── src/talks.ts ◄── src/gate.ts ◄── the agent's thread in T3 ◄─────┘
          puts what the user wrote              only reads
          between the agent's answers

 page ──► src/web.ts ──► src/team-setup.ts ──► src/teams.ts ─ one line of JSON ─► team/src/act.ts ─► a folder, git,
                         src/team-care.ts       checks the                        ends after each     a team's program,
                         make, start, settings  list                              one                 its settings, T3
```

- **`npm run add -- --name <name> --team <folder>`** puts a team on the list that was started with agent-team, and changes nothing about it. New project does the same for a folder that has one. `remove` takes it off. A folder without a team is refused.
- **What the app keeps of a team** is one row in the table `teams`: an ID of the app's own, its name, its repo, its `place` and its robot. The place is the name of the team's folder where agent-team keeps all of them. Everything else is read from the team each time.
- **One door.** Everything about a team goes through `src/teams.ts`, by the app's own ID. It looks that ID up in the list each time, and refuses a team that isn't there with the same error as `src/gate.ts`. The page never gets the place or the repo.
- **agent-team reads its own files.** The app doesn't know how a team keeps its state, so it runs a small program of agent-team's and asks it. That program takes a place, never a path, opens the database only to read, and gives everything from one moment. It gets no more of the app's environment than it needs, and ends with the app.
- **Looking needs no key.** `person.key` lets someone speak as the user to a team. The app reads it only for one call at a time, after the check of the list, and it's never kept, logged or put into an error. Before that, the program at the team's port has to say that it's this very team: a port left behind by a team that ended can belong to another one by now.
- **A team can't hold up the app.** What hangs or breaks is that other program. After 10 seconds the app ends it, blames the team it was reading, and asks about the others again. A team that can't be read is tried less and less often, up to once a minute, and the page keeps what it last knew.
- **Nothing in a team's or a project's data can end the app.** Agents write it, so it can be anything. What can't be shown costs only that one team or project: it says "Can't be read", all others go on, and it's back once it can be read. What such a team needs, agent-team tells the user. Every timer that goes through all teams, projects or answers goes on past one that makes no sense.
- **Only while someone looks, or wants alerts.** With a page open, each team is looked at once a second. With none open, but a device that has alerts on, it's every 5 seconds. If a team's files haven't changed, nothing is read. Otherwise nothing runs. With ten teams and no page open, the program that reads takes about 0.2% of one core and 100 MB.
- **How a team is:** running, starting, stopped by its person, stopped by itself, or not answering. The file `on` holds the number of the team's program from its start, and "off" from the moment the user stops it. Any other end leaves it as it was, also when the Mac restarts and asks every program to end. So a team that has it without an "off" and doesn't run stopped by itself. A start that fails takes it away, because whoever started the team hears that. The file `port` is there while the team takes calls, and `starting` while it starts. A program from before there was `on` has only `port`, so a restart of the Mac still looks like a stop there. An open port counts only if this team's own program answers there. It's asked with a sign of the team's folder, and says only whether that's the one it runs.
- **Text from agents** becomes HTML in `src/markdown.ts`, without pictures, or goes out as text that the page escapes. A page shows at most 4 MB of a team, and says so if there's more.
- **T3 threads:** the app reads the conversations of a team's agents and does nothing else there. It sends nothing, and never stops, snoozes or settles one. agent-team tidies its own.
- **Alerts** come from the app, and from agent-team when the app can't: [below](#alerts-about-teams).

### Talking to a team

- **A message** goes to the team's own program, for one agent, and never through T3. That wakes the agent, or lets it read the message at its next step while it works. Until then "Waiting to be read" stands below it.
- **The answer** is what the agent says in its own thread in T3, so it shows whether or not the agent posts it on the board. That was the reason for this chat: agent-team's office shows only what is on the board. An agent is told with each message, answer, goal and changed brief where the user reads what it says to it, also when a long one is repeated after a summary.
- **Whose thread it is** comes from the team, and `src/gate.ts` checks it again with every item: the team is on the list, the thread is that agent's, and it sits in the T3 project of the team's folder. A coordinator's thread, a linked one, and one that two agents name are never shown, whatever the team says. One that's on the screen goes as soon as that's true of it. A thread that T3 has archived can be read too. The coordinator's is followed while a page is open, and another agent's from the moment someone opens it.
- **What shows as the user's words** is what they sent through the team, with the time the agent read it, and what they wrote in T3 itself. What the team's program and other agents send into a thread is left out, because T3 marks it as not from the user.
- **A goal comes with its plan.** The user writes what they want, as a message. The coordinator reads it, and if it's new work, it says so to the team (`team plan --begin`) and sends a plan with the goal on it. The chat shows both: "The coordinator is reading your message" and "The coordinator is writing a plan". A question or a thank-you gets only an answer. That's the coordinator's to tell apart.
- **Start is one step.** It sets the goal that the card shows, makes its branch and sends the briefs out, or does none of it. Without that tap no goal is set, whatever the coordinator sends and whatever the user writes.
- **Where the work begins** is what the user has when they tap. If the last result isn't merged into that, the card says whether the plan leaves it out or builds on it, which the coordinator proposes. agent-team looks again all the time, so the card changes when the user merges something. A tap carries what the card said (`says`), and if that's not true any more, it does nothing and the page says so. If a plan builds on the last result and git can't put it together with what the user has, a first brief does that.
- **If the user set a goal and the plan brings another one,** the card says so in the box with its goal, right below the goal's words: "This replaces the goal you set." That's only while no work for theirs has begun, because after that no plan can change it. The same goal in other spacing isn't another one. The app compares the two itself, so the team's program needs nothing new for it.
- **A team whose program doesn't know that yet** keeps the old way until it's started again. That's the one place where a goal is still set by itself: the box sets the first one, and after a met goal "Set the next goal" does, whatever else waits for the user. It stands in the report if the chat ends with that, and otherwise below the last message. Such a goal goes along with the one that stood on the page, so it can't replace another one that was set meanwhile. The app knows it by `goal` in what the program says it takes (`TAKES`).
- **Words for a card or a goal** have a draft of their own. When that card or goal is gone, they go back to the message box, below what's there already, and a line says that nothing was sent. That happens on every page, also while another project is open.

- **Whoever works looks like it,** also while something waits for the user or the goal is met. Beside "Asks you" the row, the room's sign and the phone's home say who is at work. In the chat the dots show while the coordinator is at it, unless its own session waits for the user. In the office it then sits at its desk, and its question still stands at yours.
- **A session that waits holds something up only if its agent has an open brief.** Without one, "waits for you in T3" stands on that agent's own page only: no card in the chat, no "Needs you" and no alert from the app. The coordinator's own session always counts.

### What agents tell the user to do

- **On the page everything is a button,** and the user may have no Terminal open. So agents name the button, and agent-team's own commands only for someone who doesn't use the app.
- **How a team knows:** every call of the app has an ID or says which team it's for, and agent-team's command and office send neither. Whoever spoke last counts (`onPage` in `team/src/core/team.ts`). If the app tells the user what the team has for them, it says so every few minutes, and that counts too.
- **Where it says so:** at the end of what an agent is told first, below each message from the user, in what the team refuses, and in what its program asks the user or has the coordinator pass on. The names of the buttons are in `team/src/core/page.ts`, and a test looks for them on the page.
- **A wish while no goal is set** needs a plan that brings its goal. The coordinator is told so with each message, and that it doesn't ask the user to set one first. A team that never had a goal says at the end of its chat what the user can do: "The team has no goal yet. Write what you want, and you get a plan." Only the first sentence stands there if that's not what would come of it: in a team with an earlier program, or while its coordinator can't go on or something else is wrong.
- **A team whose program is from an earlier version** still says some of it with commands. The app takes those out of cards, the board and the lines in the chat. What its coordinator writes itself stays as it is, until the team is stopped and started again.

### Answering a team

- **A tap** is written down and held for 5 seconds, so Undo can take it back. Then it goes to the team once. Only while Undo is there does the page say "You approved the plan". After that it's on its way, and once the team has it, that stands in the chat. Words of one's own go at once, as a message does.
- **Only the button approves.** The app says with each answer whether it's a yes. The words "ok" or "yes" under "Ask for changes" are changes, and in the chat they're a message. agent-team's own command and office and Openboard's page still read them as a yes to a plan.
- **A plan that can't be shown can't be approved.** agent-team refuses a plan with a part of the wrong kind, such as a list where text belongs, and tells the coordinator which. For one from before that, the card says that it can't be shown, and has only "Ask for changes".
- **It counts for one card.** The tap names the plan or question by its number and the moment it was asked, and the team by an ID that it got when it was set up. So a team that was started over in the same folder, and counts from 1 again, never takes an answer that was meant for the one before. If the question was answered elsewhere or replaced, the team refuses it, and the page says that nothing was sent. While a new plan is on its way to the board, the one before can't be approved any more, because both can hold the same work.
- **A call that fails changes nothing.** Whatever a command changes, the team writes down in one step, together with the call's ID. If something goes wrong before that, none of it is there, a branch that was made on the way is gone again, and one that work was brought into is back where it was. What others hear of it on the board comes afterwards, and can't fail it any more. One thing can stay: work in a branch that someone has open, because their files wouldn't go back with it. Then the team says that the work is in already, and the same call again writes down the rest.
- **When a tap doesn't get there,** the page says so after three tries, and the app goes on with the same ID. If the team answers that it couldn't do it, the app stops after three tries. The card comes back and says why.
- **A tap that waited while the app was away** goes out if it's less than a minute late. Later the user may have moved on, so it isn't sent. The card comes back and says so. The same goes for one that was on its way when the app ended or the Mac fell asleep, but the app first looks whether the team has it, by its ID. If so, it counts. While nobody can say, the app keeps looking and sends nothing.
- **A team's program from an earlier version** doesn't know all of this, and could read "ok" under "Ask for changes" as a yes. So a program says what it understands in a call, and the app sends nothing to one that lacks a part. The page offers to start the team again.
- **Nothing goes twice.** Every message, answer and goal has an ID of its own. The team gives the same answer to the same ID again. So after a lost connection the app just asks again. Two taps, two windows and a restart of either side end up as one.
- **A team that's stopped** takes nothing new. Words stay in the box, and its cards say that they can be answered once it runs again. A tap that was on its way when the team stopped waits, and the page says so. If the team may have it already, the app looks by its ID first. Once the team runs, Undo has its 5 seconds again, and then it goes out, but only if that very question is still open and it's still the same team. If the app was off or the Mac slept for more than a minute meanwhile, it isn't sent, as above.
- **Short answers.** A coordinator can send two to four along with a question: `team ask "Save both recipes?" --answer "Both" --answer "Only the first"`. They become buttons. A question without any is answered in words.
- **What else a team asks,** each with its button: work the user checks, an agent that failed, working hours that are over, a thread on the board that rests, and a limit that was reached. An agent that waits in its own session gets a link to T3.
- **Without T3** all of this works. The chat keeps what it had, and says that new answers don't show until T3 is back.

### The team's board

The board on the wall of a team's room opens what its agents say to each other. It's the same board that agent-team's own command and Openboard's page show, and the app keeps no copy.

```text
 page ◄── src/team-board.ts ◄── src/teams.ts ◄─ one line of JSON ─ team/src/show.ts ◄── the team's files
          titles, safe HTML                     only while it's on the screen

 page ──► src/web.ts ──► src/teams.ts ── "write", with person.key ──► the team's own program ──► Openboard
          with an ID                                                  notes its login first       as the user
```

- **Reading** works on what the team itself has read from the board. So it works while the team is stopped, and needs no sign-in to Openboard. The page asks only while the board is on the screen, and only if the live data says that there are more posts than it has. It gets 50 threads or posts at a time, and 300 at most.
- **Writing** goes through the team's program, which posts on Openboard as the user. Every post has an ID, and Openboard takes the same ID once. So a double tap, a lost connection or a restart in between ends up as one post. Openboard takes 10,000 characters at a time, so a longer message becomes several posts in one thread, and each of them has an ID of its own, so a second try adds only what's missing.
- **It approves and answers nothing,** whatever it says. Openboard keeps with each post which sign-in it came from. The team signs in by itself for what the app sends, and writes that sign-in's ID down before it posts anything (`logins-here.json`, only IDs and no key). So it knows for certain what came from here, also after a crash or a lost answer, and never goes by the words. If that file is damaged or gone, the team finds the IDs again in Openboard's own list of sign-ins, where its own last a day and the ones for Openboard's page 30. It never takes such a file for an empty one. If it can't get the list, it reads and posts nothing on the board, says why in the app and in `team status`, and keeps trying. If Openboard doesn't say which sign-in a post came from, it counts as one from here. If it doesn't give the ID on signing in, nothing is posted. On Openboard's own page, "approve" in a plan's thread still approves it, and an answer there still counts. In the app, a thread where something waits says that writing there approves nothing. agent-team's own words there, such as 'Reply "approve" in this thread', are left out.
- **Who hears it:** the agents it names with @, else whoever began the thread, else the coordinator. They're told that it approves nothing if something waits. Before the first goal nobody is at work, and what's for the coordinator starts it. A thread that rests goes on resting, and its card has the button for that.
- **A title** is the first sentence of a thread's first post. Words that agents begin a post with, such as "Finding:" or "Done:", become "Finding from Researcher 1" or "Result from Engineer 2".
- **A program from an earlier version** would take a post for an answer, so it gets none. The board can be read, and its page offers to start the team again. Everything else about that team works as before.
- **Something on it that makes no sense,** such as a post that isn't text, costs only the board of that team, or only the one thread it's in. The page says that it can't be read and tries again, and the team, its cards and all other boards go on.
- **No alerts** come from posts. What needs the user still comes as a card.

### Making a team

New project asks who should do it: just a coordinator, or a team. Each way has its own code, and a project never changes from one to the other.

- **First a look.** Whenever the folder changes, the app asks `team/src/act.ts` what a team there would mean. That changes nothing. The page then says it in plain words: which files are added and committed on which branch, which of the user's changes aren't committed, or what's in the way. All of it gets a mark, and Create sends that mark along. If something about the folder changed since, nothing is made, and the page shows the new state.
- **What goes into the folder:** one commit, "Set up the agent team", with `.claude/settings.json` (the hooks and deny rules) and `.team/config.json`. Nothing else is in it, whatever was staged. None of the repo's own hooks run for it, and nothing is signed. It goes into the repo and on the branch that the page named: both are sent along, kept with the set-up for a later try, and compared again right before the commit. If the user switched branches after a try broke off, the page also says that the two files are in the folder already. Names in the app's environment, such as `GIT_DIR`, lead git nowhere else. A new folder, or one without git, first becomes a repo. Nothing is pushed, and no remote is added.
- **What's refused, each with a line that says what to do:** the home folder or one above it, a folder with other repos in it, a new folder inside a repo, one that belongs to another copy of agent-team, no branch, and no name in git. **The team's two files:** one with a mistake in it, one that git ignores or was told not to look at, one with something in it in a folder without git, one that differs between the last commit, the index and the folder, and a link in the place of a file or its folder. **Odd repos:** a bare one, a submodule (but not a repo of its own that just stands inside another one), one whose history is somewhere else (a separate git folder, or a place to work of a bare repo), and a sparse checkout. **Git in the middle of something:** a merge, also a squashed one while something of it is there, a rebase, a cherry-pick or a revert, also between two of several, files that clash, and a lock. Also a folder where a project already works, whichever path leads there.
- **A folder inside a repo** means the whole repo, and the page says so. **A folder with a team already** only puts that team on the list.
- **Three steps:** the folder, the safety rules, and the coordinator, which gets the goal if there is one. They're written down in the table `teamSetups`, and each can be repeated. So after a crash the app goes on where it was. That holds inside a step too: each file is written in one go, and one that has exactly what the app would write is known as its own, not as a change of the user's. The goal has one ID, so the team takes it once. If the user left it empty, nothing is sent: the team runs, no agent of it starts, and what the user then writes in the chat is [a wish](#talking-to-a-team) like any other. A step that failed waits for "Try again" or "Take it off the list". The second one leaves the folder and the team as they are.

### Starting, stopping and settings

- **Whose tap.** Only a signed-in page can do any of this. `coord`, a chat and a coordinator have no way there. `team/src/act.ts` refuses all but the look inside an agent's session, as the `team` command does. If the app itself was started from one, the page says so, and nothing is worked around.
- **For exactly that team.** Each tap names the team that was on the screen. If another one was started over in the same folder since, nothing happens, and the page says so. The app checks it, and so does the team's program or `act.ts`.
- **Start** runs the team's program on its own, so it goes on when the app ends. The program holds a lock for as long as it lives, and that says whether a team runs: the port of one that crashed can be another program's by now. A program from before there was a lock doesn't hold it. So if the port takes calls and doesn't answer in time, the app also looks whether the program there has this team's file open, and then starts no second one. On a very busy Mac the system may not say that in time. Then the start asks for longer, and if there's still no answer, nothing is started and the page says that the team may still be running and to try again. Until it's known, nothing on the page says that the team runs. However many start it, one stays. If it doesn't start, the page says why, and where the team's log is. The log's own text isn't shown, because agents' words can be in it.
- **Stop** goes out at once, and Undo starts the team again. The last tap counts, from any window. The team starts nothing new, but ends what it's in the middle of: a message on its way, work being handed in, a session being made. Agents that work finish their turn. If the team doesn't answer, the app writes the stop down at once, so it counts however that program ends, and the program follows it as soon as it can. The app also asks again with the same ID for 30 seconds, and then says that it may still be running. A stop is never kept for later.
- **Nothing is lost.** What agents hand in while the team is off waits in their branches. Messages, a plan and questions stand in the team's file. An agent whose session was being made at that moment gets a new one. The time a team is off doesn't count toward the hours of its goal.
- **An older program,** one that doesn't say which team it is, never gets a call or a key. `act.ts` finds the program that listens on the team's port and also has that team's file open, and ends it as Ctrl+C would. "Start again" does that first. The one that starts then also makes the commands of the agents that are already there lead to itself, so the older version's folder can go.
- **Pause** is a call to the team, as `team pause` is.
- **Upper limits, models and pull requests** are written into `.team/config.json` with agent-team's own code, also while the team is off. A running team reads them within seconds. The file stays uncommitted, as with the command. For models the page tells apart the user's pick, the coordinator's and the usual one. Pull requests are off until the user allows them. GitHub's command can hold several accounts and takes the active one, so the page names it first, and the switch can't be turned on before that. The name is asked for on each visit and kept nowhere. A repo can name any host, and GitHub's command would send a key from the environment there. So it's asked only about github.com, a host it's signed in to by itself, or the one in `GH_HOST`. If there's such a key and `GH_HOST` doesn't name the repo's host, the page says to start the app again with it, or without the key. If the command is missing or not signed in, the page says so.

### The teams' access to T3

All teams share one access to T3, apart from the app's own. With it they settle and archive their agents' threads, so T3 lists only coordinators.

- **One tap on a signed-in page starts it,** and nothing else. The page first says what teams can then do, that it lasts 30 days, and how to end it. T3's command makes a code that works once and for 20 seconds. `act.ts` reads it from that command's output and sends it to that T3. It's never in the arguments of a program, a file, a log, an error or the page. Code and access carry the two rights that `team connect` asks for, to read and to run threads.
- **`team connect` stays as it is,** with a yes on T3's own page. Both give the same access. To go back to T3's page, only `connectT3` in `team/src/connectors/engine/t3-access.ts` has to change.
- **It isn't renewed by itself.** From 7 days before the end, the list and the settings say so, and "Connect again" gets a new one and ends the old one.
- **Disconnect** is done once T3 itself refuses the old access. The app ends an access by its own ID, through T3's command, which goes by T3's data folder. So it also works after T3 came back at another port. Teams can't use an access from another port, and the page says that T3 still has it.
- **If it breaks off halfway,** the file `t3-connecting.json` is still there. It also stays if T3 doesn't end the old access after a renewal. The page says that T3 may still have an access nobody uses, and the next Connect or Disconnect ends it, along with a code that wasn't used. The access that's in use is never ended by that, so a Connect that fails leaves it as it was.

**The office** draws only what the team keeps. Whoever works sits at a desk, whoever rests is in the lounge, whoever checks something is at the review table, whoever asks a colleague stands beside the desks, and a coordinator with something for the user stands at the user's desk, unless it's at work. Someone walks only when that changes. With less motion asked for, they're just there.

**The list** has whoever needs the user first: coordinators, then teams. On a computer it holds still while it's pointed at or used with the keyboard, and sorts itself a moment later. The red marks show at once. [Archived projects](#an-archived-project) are in a closed group after all of it.

## New project

1. **Folder.** Make it if it doesn't exist, as a local git repo, so workers can get their own copies. T3 makes no worktree from a repo without a commit, so a new one starts with one empty commit. An existing folder is used as it is, and nothing is written there.
2. **T3 project.** Make it, or use the one T3 already has for that folder. T3 compares paths as they're written and would make a second project for a link or other capitals, so the app compares the folder itself (its device and inode).
3. **Coordinator.** Make its own folder with its files, and register that in T3 as "<name> (coordinator)". Start it there in `auto` mode, with the model that the user picked in the form. The form begins with the one under "Default model" in the ways of working: the first name there that starts with `claude-`, and the effort beside it, also if T3's catalog doesn't know that model. If there's none, or Claude can't be used in T3, it's the first one there that T3 offers from another provider. If nothing there can be used, the field is empty, the app doesn't pick one by itself, and the user does. A choice in the form is for this coordinator only. Its first message only asks it to say hello, and its reply is the hello.

The page shows these three steps. Each can be repeated safely, also after a restart or a lost reply. If one fails, the page says which and offers to try again or to take it off the list. Either way, nothing that was made gets deleted.

The app refuses the user's home folder itself and any folder above it, one that's a coordinator's or the app's own, and one that another project on the list already works in.

## Alerts

**The app sends its own,** with the reason: "Juniper: When should reminders go out?" `src/alerts.ts` decides, and `src/push.ts` sends.

| Reason | What it says, under the project's name |
|---|---|
| A question from `coord ask`, or one asked through T3 | The question |
| A suggested change, or a file changed outside | The card's question |
| A permission request, of the coordinator or a linked thread | The card's question. Never the command itself |
| The coordinator's own turn failed | "This turn ended with an error." |
| The coordinator ended a turn with text, whoever started it | The first 120 characters, unless it is exactly one of the three texts that hide a turn |
| A linked thread answered what the user wrote to it in the app, or that turn failed | The thread's title and the beginning of its answer. One for each message at most, and nothing for what the thread says later |

T3 0.1.18 can add the end of a thread to a running turn, and then marks the answer that came before. Such an answer counts as a reply of its own, at once. The page goes by the same rules, so the two never disagree.

**Each reason goes out once** to each device with alerts on, 5 seconds after it came up. It doesn't:

- if it was answered or taken back by then
- if someone was looking at it: a page said within the last 45 seconds that it's visible and in use, on that project or, for a card, on the list. A question that has left the chat counts only where the page says that its words can be read. One that another question replaced within 5 seconds still alerts. On the Mac that also needs a key or the mouse within the last minute. Once a device has no page connected any more, such as after a crash, nobody looks there
- if the chat was opened in T3 after it came up. For a thread's answer, only that thread's own page counts, here and in T3
- for a reply, if the same turn also has a card or failed, or if it's more than an hour old when the app notices it, such as after a night. A team's goal that's met still alerts then, if nobody has said it yet
- for what was already there when alerts are turned on for the first time. What comes up right after that is news, also if its chat or team couldn't be read yet

If a push service doesn't answer, the app tries again after 5 seconds, 30 seconds and 2 minutes. A question that's still open is tried every 10 minutes for 12 hours. A question that steps aside takes its alert along, and doesn't alert again when it needs the user again, unless the coordinator brings it back. A device that its alert hadn't reached by then still gets it.

**A tap that came to nothing** leaves its question open, although the user thinks they answered. So the question alerts once more on each device, whatever the reason: the Mac slept, or the team or T3 said no. An Undo doesn't, because that was the user.

**What can't be made sense of** in one project or team costs only that one's alerts, and agent-team speaks for such a team.

**How it gets there:** a hidden page gets no updates, so the server sends them: [Web Push](https://www.rfc-editor.org/rfc/rfc8030), encrypted with Node's own crypto, through the push service of each browser. It calls only the known hosts of Apple, Google, Mozilla and Microsoft, only over `https`, and follows no redirects. On the iPhone this needs the app on the home screen. The alert is written so that iOS shows and opens it by itself ([Declarative Web Push](https://webkit.org/blog/16535/meet-declarative-web-push/)), because a tap on the older kind [sometimes gets lost there](https://bugs.webkit.org/show_bug.cgi?id=268797).

**After a tap** the page is there at once, and what's new comes a moment later:

- **The page was open:** it goes to the project right away with what it already has, and to the card if that's here too. Meanwhile it says "Not connected. Reconnecting." The first news lead the rest of the way: to a new card, to one that has moved under its task, or to the list if the project was archived. A card that's settled is gone then.
- **What's here from before counts for nothing:** until the news are there, no chat is marked as read and nobody counts as looking at it. An answer that's tapped on such a card is handled as always, so one that came too late says so.
- **Whoever does something first stays where they are.** If the user scrolls, types or goes elsewhere before the news are there, nothing leads them on.
- **New files of the page can wait.** After a tap, a newer version is loaded the next time the page comes to the front, because loading takes longer than the way to the card. Only if this version can't show the news is the new one loaded at once, and it goes on to the card.
- **One tap makes one connection,** although it reaches the page twice: as a message where to go, and because the page comes to the front.
- **The page wasn't open:** the phone keeps the page's files, so only the data has to come.

**The live data to a phone is packed** (gzip), which makes the first line about a fifth as long. Each line is packed by itself, without a look at the ones before, and sent at once. So its length never tells anyone who sees only sizes how much a new line is like an earlier one, and what the page sends, such as its sign-in, is in no answer.

**How quick it is** goes in the app's log, one line for each time a phone comes back to the page: for how long it was away, how long the news took, whether they came on [the second road](#the-second-road), and whether it was put away before that without any. Only these times, and only on this Mac.

**Once it's answered,** the alert goes from the phone when the app is opened there, because iOS allows no silent removal. On the Mac an open page clears it within a minute.

### Alerts about teams

A team that needs the user alerts as a coordinator does. `src/team-alerts.ts` says what there is, and `src/alerts.ts` decides and sends as above, so all of its rules hold here too.

| Reason | What it says, under the project's name |
|---|---|
| Anything on a card: a plan, a question, work to check, an agent that failed or waits in its session, hours that are over, a limit, a thread that rests | What the card asks |
| The goal is met, once for each goal | "The goal is met." and the start of the report. `GOAL_MET` in `src/team-alerts.ts` turns it off |
| The team stopped by itself | "The team stopped by itself. Nothing is lost." |
| The app couldn't make, start or stop it | "The team didn't start.", for example |
| Something agent-team tells the user that isn't a question, such as that the Claude plan may be used up | agent-team's own words |
| The teams' access to T3 ends in a week, or has ended while a team runs | That, under the app's name. Once each. A tap opens the place to connect again |

Nothing comes for an agent that's done, progress, notes, posts between agents or what the user wrote.

**Who speaks when.** agent-team has notifications of its own on the Mac. Only one of the two should speak, and never none:

```text
 a device gets alerts ─► the app tells each running team, with person.key: "I tell them, for 3 minutes"
                         and says it again after half of that
 something comes up ───► agent-team writes it down with the end of those 3 minutes, and waits
      ├─ a device got it, or the user saw it ─► the app names it to the team, which stays quiet
      ├─ it was answered ─► nobody has to say it any more
      └─ nobody named it in time ─► agent-team says it itself
```

- **The app is closed, crashes or hangs:** nobody has to notice. The 3 minutes run out, and agent-team says what's still open. From then on it speaks at once.
- **The last device turns alerts off, or none gets through any more:** the app says so, and agent-team speaks at once. If all pushes failed, the app tries the next alert again after an hour, with agent-team still behind it.
- **They can't both speak at once.** In the last 15 seconds before agent-team would, the app holds an alert back and looks who said it. What agent-team said on the Mac doesn't go to the Mac's devices again, but a phone still gets it while it's open.
- **Sleep doesn't count,** and neither does a clock that was set. The wait goes on where it was. An end that's more than 5 minutes ahead has passed, because nobody may ask for longer.
- **What nobody got is never named.** An alert can be over in the app without that, for example when a tap hides its card or it got too old. agent-team then says it.
- **Only the user's own key can say that.** An agent's key is refused, and it holds for 5 minutes at most. So no agent can hide that it needs the user.
- **`"alerts": false` in `.team/config.json`** keeps agent-team's own quiet, as before. The app's alerts go by the devices.
- **A team whose program is from before this** doesn't know the call. It speaks as it always did, so both can, until it's started again.
- **A Mac whose browser was quit counts as reached,** because the push service takes the alert and brings it later. The app can't see that.

**What T3 itself still says** ([findings.md](findings.md#what-t3-still-says-about-a-team)):

| | With the teams' access to T3 | Without it |
|---|---|---|
| An agent's turn ends and nobody needs to know | Nothing | An alert, for each agent and each turn |
| An agent asks, a plan waits, the goal is met | Nothing if a phone gets the app's alerts, otherwise one | One, beside the app's |
| An agent answers what the user wrote or tapped | One. The app sends none, so it's not twice | One |
| A permission request, a question asked through T3, a failure | One, as for coordinators | One |

Only agent-team snoozes and tidies its agents' threads. The app doesn't, because two programs doing it would undo each other's snoozes.

### Keeping T3 quiet

T3 sends an alert of its own for each finished thread. `src/quiet.ts` snoozes the coordinators' threads and their linked ones in T3 while they work. T3 then skips that alert, and the thread returns to T3's list by itself.

- **A snooze only runs out.** Ending it early, or setting a shorter one, could bring the alert back ([findings.md](findings.md#snoozing-let-it-run-out)). So each is for 5 minutes, renewed once less than 2.5 minutes are left, and a new one follows after a message, because that ends it.
- **Only while a phone gets the app's alerts:** they're on, the last push was accepted, and the app was used there within the last 14 days. A push that fails for good, or three failed tries in a row, end that. Alerts on the Mac alone don't count.
- **Otherwise T3 has its voice back within 5 minutes.** The same if the app stops or crashes.
- **A longer snooze that the user set** is left alone.
- **T3 still sends its own alert** for a permission request, a question asked through T3, or a failure. So those can arrive twice.

### Settling checked and done threads

Once a thread's work is checked, or its task is done, `src/settle.ts` settles the thread in T3, so T3's lists show only what's still going on. A turn that ended or a thread's own report isn't enough, because the thread may still get more work.

- **Its coordinator says that it's checked,** with `coord checked <thread>`, as its instructions tell it to. That's about one thread, so a builder can go while its reviewer still works. The task stays as it is, for the user to approve. Only a coordinator can say it, told apart from a worker as for `coord tell`. It's written down (`checked`), so it counts also if the app is off at that moment.
- **More work needs a new check.** Before the app settles a checked thread, it reads the thread's messages. If one came after the check, that check no longer counts, whoever wrote it. That goes also for what T3 itself wakes a thread for, such as tests that failed, a task it had handed on, or news of a pull request, because the thread may then work on. Only a background command that ended well leaves the check standing. T3 marks who a message is from and what ended ([findings.md](findings.md#settling-a-thread)). What the app can't tell apart needs a new check too, and until then the thread just stays in the list.
- **A turn that failed after the check needs a new one too,** so the failure stays in T3's list. If the thread had failed before that, its coordinator knew, and it's settled.
- **A check that no longer counts is taken away,** so `coord`, `status.md` and the reminder in `coord ask` treat the thread as not checked. The app follows the threads of open tasks anyway, so it sees more work within a second or so, or once it runs again. `coord` itself never asks T3, so it can't know of a message sent just before the check. Its help says to send more work only after it.
- **Every task that has the thread has to agree.** In one project a thread belongs to one task, and moving it to another one takes its check away. Two projects can each have it under a task of their own. Then each of those tasks has to be done, or have the thread checked, or it would vanish while one still needs it. If more work came in between, whoever checked before that has to check again, because the app can't tell whose work it was.
- **A task that gets done or is opened again starts over.** What was checked before that no longer counts.
- **If a coordinator forgets it,** the thread stays until its task is done. `coord ask` reminds of the task's threads that aren't checked, because that costs no turn. It leaves out those that T3 no longer has in the project. `coord` and `status.md` say when a thread of an open task was checked. The page shows nothing of it.
- **Without a check, all of its tasks have to be done,** in every project on the list. A coordinator's own thread is never settled, and neither is one that isn't linked.
- **Nothing may be open in it.** Settling ends what an agent left running there, and drops waiting messages from other agents, without a word ([findings.md](findings.md#settling-a-thread)). So the app waits for a turn, a waiting message, a request, any background command, a watched pull request, and a restart after a usage limit. T3 decides about that restart soon after the turn ended, so the app gives it 5 minutes, and then waits only if T3 will restart that very turn. A thread with a dev server stays in the list until that ends.
- **What runs in T3's own terminals isn't seen.** The app's access doesn't cover them, and T3's list doesn't name them. Settling leaves such a program running, but the thread leaves the list. Only a project action that the user set to stop when its thread is settled is ended.
- **A message that comes in at that moment isn't lost.** The app names the newest run it saw, and T3 refuses if there's a newer one. T3's list can leave that run out, for example when a waiting message was taken back. So the app reads it from the thread, and then looks at the list once more.
- **The app's own snooze runs out first.** A longer one doesn't hold a thread back, so checked and done threads leave "Snoozed".
- **Pinned and archived threads** stay as they are, and so do ones for which the user turned off T3's automatic settling.
- **Once for each time a task gets done or a thread is checked.** A thread that comes out of "settled" again stays out, whether the user took it out or a message did. That can also be T3's own, when a thread it had launched has ended. The same goes for one the user wrote in after the task was done. After that, a message from an agent only puts it off until that's answered. If the task is opened and done again, it counts anew.
- **Only with a T3 version the app was tested with.** Another one may end things the app doesn't know of. Its threads are settled once the app knows that version.
- **Only what's done or checked from now on.** The database notes when a task gets done (`finished`), also from `coord` while the app is off. Tasks that an earlier version saw done have no such note, so an update settles nothing old.
- **If T3's answer gets lost,** the app doesn't guess. It looks at T3's list again, which shows whether the thread was settled or came out since.

It looks every 10 seconds, and asks T3 again once a minute while a thread has to wait. It needs no phone.

## Stuck work

The server sees every linked thread live, so it tells the coordinator about these (`src/stuck.ts`). A scheduled check would cost a turn every half hour even when nothing happened.

| What | When |
|---|---|
| A thread failed | After 2 minutes, unless T3 told the coordinator already or it's working again |
| It waits for an answer | After 2 minutes, if it still does |
| Its turn ended, and neither T3 nor the thread told the coordinator | After 2 minutes |
| It's working, but nothing changed | After 30 minutes in which the Mac was awake and connected to T3 |

- **Each thing once.** What's open at the same time goes in one note. If the coordinator has looked by then, it gets nothing.
- **A thread that waits for something of its own in the background,** such as a command, a subagent or the checks of its pull request, still works, as T3 sees it. The 30 minutes apply to it too.
- **Coordinators from before** get one note that asks them to pause a scheduled task that only looks for stuck work.
- While the app is off, workers still report to their coordinators, but nobody looks for silent ones. It catches up when it starts.

## Starting with the Mac

`npm run autostart -- on` writes a small script, `~/.coordinator/app`, and one file that runs it, `~/Library/LaunchAgents/app.coordinator-ui.plist` (`src/autostart.ts`). `off` takes both back.

- **The script holds the full path of Node** and of the folders with `t3` and `tailscale`, because macOS starts it with a very small `PATH`. If that Node is gone or too old, it looks for another that can run the app.
- **After a crash** macOS starts it again after 30 seconds. After 5 crashes in 10 minutes it stays off until the next login or `npm start`. If the app isn't paired or already runs, it ends without a failure, so nothing starts it again.
- **After an update** `npm start` compares the running app with the files, and restarts it if they differ. An open page loads the new files the next time it comes to the front, never while someone types or a new task is half typed.
- **The log** is `~/.coordinator/app.log`. At 1 MB it becomes `app.log.1`, and the one before is deleted. It holds no chat text, key or sign-in link. How long the news took when a phone came back is in there too, without what they were about. A crash is logged with the kind of error and the place in the code, without its message.
- **Not in Desktop, Documents or Downloads,** because macOS may block the app there in the background. `on` says so.

## Security

- **The app pairs with T3 once,** like a phone does, with permission to read and to run threads, and nothing more. T3's tokens last an hour and renew themselves. By T3's source, they can still be renewed for 30 days. After a longer break, the user pairs again. They can end it in T3 under Settings → Sharing & access.
- **That access is powerful:** T3 can't limit it to a few projects, and whoever holds it can run commands on the Mac. So it stays in a file only the user can read, never reaches the page, and is never logged.
- Chat text comes from agents and sometimes from the web, so the page treats it as text and loads nothing from outside.
- The page can't give any thread full access. A new coordinator's mode is fixed to `auto` in `src/gate.ts`, and no request from the page has a field for it.
- **A sign-in link** carries its code after the `#`, so it's in no log, and the code leaves the address bar once it's used. A sign-in ends 30 days after its last use.
- **A lost answer costs no code.** Before a page asks, it makes the token it will have, 32 random bytes, and sends it along with the code or the digits. The app takes the code once and lets that token in. If the answer comes too late or never, the page asks again with the same token, and the app knows it: same device, no wrong guess, also after the page was loaded again or the app restarted. Anyone else with the used code would need that token too, and it's never shown and in no address. The page keeps it in its own storage until it's in, and then it's the page's sign-in. The app keeps only its hash, like that of every sign-in. A device that was signed out doesn't get back in this way.
- **A "not signed in" counts only for the sign-in it was asked with.** It can come after the page has signed in again, and then it's as if no answer came. If it's about the one the page has now, the page is out at once.

### Two doors

The server listens on this Mac only. A phone comes in through [Tailscale Serve](https://tailscale.com/kb/1242/tailscale-serve), never the public internet. Tailscale passes on the address the sender wrote, so a device could claim to be the Mac's own browser. That's why phones have a port of their own, and the port decides which rules apply.

| | Mac | Phone |
|---|---|---|
| Listens on | `127.0.0.1:4747` | `127.0.0.1:4748` |
| `Host` has to be | `127.0.0.1:4747` | This Mac's name in Tailscale and the port, as Tailscale says it now |
| `Origin`, if there is one | `http://127.0.0.1:4747` | `https://` and the same |
| Codes and sign-ins | Only those made for the Mac | Only those made for a phone |
| Refused as well | | Anything that came from the public internet, and everything while Tailscale's entry isn't exactly the app's own |

| Who tries to get in from the tailnet | What stops it |
|---|---|
| A device that isn't signed in | It gets the empty page, its icon and fonts. Everything else needs a token, and tokens come only from a code shown on the Mac |
| Someone guessing the 8 digits | 5 wrong tries end the digits and the QR code. Without an open "Add a phone" there's nothing to guess |
| A photo of the QR code | It works once and for 10 minutes. If someone else was faster, the phone isn't let in, and the Mac shows a device the user doesn't know, with "Sign out" next to it |
| Someone who opens [the second road](#the-second-road) | It's the same as for any other request, and without a sign-in it ends after 5 seconds |
| Another web page on the phone | The token is in this address's own storage and sent as a header, which another page can't read or add. The second road refuses another page's origin. The page can't be put in a frame |
| A lost phone | "Sign out" on the Mac cuts the open connection at once and deletes the phone's push address |
| Someone on the internet | Serve is reachable only in the tailnet. If the entry is public after all, the phone's door refuses everything, and the Mac's page says why |

### The second road

A phone that slept can be left with a connection that's dead and doesn't say so. The browser sends everything over it until it finds out by itself, which takes [up to half a minute](findings.md#from-a-tap-on-an-alert-to-the-right-screen), and only a WebSocket gets a new connection. So the page has a second road (`page/road.js`, `src/road.ts`):

```text
 page: asks for the news ──► the usual way ─────────────────────────► app
          │ no answer after 0.6 s                                      ▲
          └──────────► a WebSocket ──► src/road.ts ── same request ───┘
```

- **The first answer counts,** and the other request ends. Until then what the user taps waits, also over several tries, and then goes out once, on the way that answered. After 20 seconds it says that it didn't work.
- **It's only the way out.** The page keeps asking on the usual way, and goes back to it as soon as an answer comes through there. If the news then don't, it stays on the second road for longer each time, from 5 seconds up to 5 minutes. Each time the page comes to the front, the usual way has its 0.6 seconds first.
- **Files on their way to T3 don't use it.** Their upload waits until the usual way works.
- **The files of a newer version don't either,** because the browser gets those itself. After a dead connection they're there [about a minute later](findings.md#from-a-tap-on-an-alert-to-the-right-screen), and they're loaded only when the page next comes to the front.
- **It carries requests and nothing else.** Each one goes to the phone's own port on this Mac, like one from Tailscale, and through the same checks: address, sign-in, the list, sizes. `src/road.ts` knows nothing about projects.
- **It opens only at the phone's door,** for the exact address and origin, and never for what came from the public internet. Those are the same checks as for each other request. A browser always says which page opens a WebSocket, so one that doesn't say it is refused.
- **First comes the sign-in,** as its first message and never in an address. Until it's there, nothing is answered. It's one text of 1,000 bytes at most, and anything else before it ends the road, also a ping. Without it the road ends after 5 seconds. Later a message can have 4 MB, also in pieces. 10 can wait for their sign-in at once, and a device can have 10 open. One more, and the oldest makes room, so nobody is kept out by what was left behind. Of those that wait, it's one of whoever has the most, by the address that Tailscale gives for them, so opening many only pushes out one's own.
- **A phone that's signed out hears so there too.** Its road ends with a word why (the code 4401), and so does a new one with a sign-in that's no good. The page takes it as the 401 of the usual way, so it shows nothing of a chat any more, also while the usual way is dead. It has to come at that moment, because with the last phone the app gives up the address too. As on the usual way, a no counts only for the sign-in it was asked with.
- **It ends at once** when the device is signed out, when phones are shut out, at anything that isn't a request, when more than 8 MB wait for a page that doesn't read, and after 5 seconds with nothing under way.

### The entry in Tailscale

| When | Command |
|---|---|
| "Add a phone", if the app has no entry | `tailscale serve --bg --yes --https=8444 http://127.0.0.1:4748` |
| No phone is signed in and no code is open any more, or `npm run phone -- off` | `tailscale serve --yes --https=8444 --set-path=/ off` |

- **The port** is the first free one from 8444 to 8460. It's remembered, so the address stays the same.
- **The app touches only an entry that is exactly its own:** this Mac's name and port, only the path `/`, leading to `http://127.0.0.1:4748`, and not public. It never makes anything public and changes no other setting of Tailscale.
- **If the entry is gone or taken,** the app doesn't put it back by itself. "Devices and alerts" on the Mac says that phones can't reach it, and why. "Add a phone" brings it back.
- If another program has port 4748 when the app starts, the app removes its entry, so the tailnet never reaches that program.
- A new name for the Mac in Tailscale means adding the phone again.

### On the phone

- **An iPhone app on the home screen starts signed out,** because it shares nothing with Safari. So Safari doesn't use up the code from the QR. It hands it on in two places, the page's own address and a cookie for 10 minutes, and the home-screen app signs in with it. If neither arrives, the app asks for the 8 digits.
- **Without the Mac** it still opens: the phone keeps the page itself, and no chat. If the app was already open, the content stays, with one line above the message box.

## T3 updates

At startup and on reconnecting, the server compares T3's version with those it was tested with (`TESTED` in `src/t3.ts`). If it's another one, one line says so, and **everything keeps working** as long as T3 still accepts the connection. If T3 refuses it, the page points to T3 until the app is updated.

[`vendor/t3-client/README.md`](../vendor/t3-client/README.md) says how to test a new version and rebuild the client file.

## When something is off

- **T3 not running, or the connection drops:** the page keeps showing what it has, says it's not connected, and reconnects by itself. An unsent message stays in the box.
- **The Mac is asleep:** the phone can't reach it, and says so. Nothing sends alerts then, because T3's own come from the same Mac.
- **The app is off:** coordinators and T3 work as before, with T3's own alerts.

## How it's checked

- **The parts, `coord` and the server:** `npm test`. A run fails if its tests leave a file or a program behind (`test/run.ts`), and such a program is stopped.
- **The page:** `npm run test:browser` clicks through it in Chrome against a stand-in for T3, at the seven sizes in `test/look.ts`. It runs every `test/browser*.ts`.
- **On GitHub:** eight jobs on Linux share the fast tests and the page's (`--test-shard`). Those that need a Mac run before each push on the user's own, and on GitHub only by hand, because GitHub has few and a job that gets none makes its run fail. A test says in its name that it needs a Mac (`On a Mac: …`, `team/test/on-a-mac.ts`): starting at login, whose port it is, macOS's own notifications, reading a QR code, folders in other letters, scripts that macOS's `sh` runs, its git, and ⌘Z. On Linux the runners leave out exactly these.
- **On a slow computer:** `npm run test:slow` runs all of it in Docker with few cores, other work and late answers, because no test may fail for want of speed. In the tests a look at a team's program also waits up to a minute instead of a second, except at a port that a test calls silent (`team/test/apart.mjs`, `team/test/silent.ts`).
- **Teams:** the fast and the browser tests write files as a team does (`test/stand-teams.ts`) and read them with the real `team/src/show.ts`. What the user sends there is taken with agent-team's own rules. `test/real-team.test.ts` runs the real `team` with scripted agents: a goal, a message, changes and an approval from the app, and the team going on while the app is closed or cut off from T3. `test/real-team-alerts.test.ts` checks with such a team who tells the user: with the page closed, T3 away, the app closed, killed and back, and a phone and a Mac at once. `test/real-team-made.test.ts` makes a team from the app in a new and an existing folder, stops it while a plan waits and again in the middle of work, and lets it finish. Both are skipped without `openboard`. `test/real-team-board.test.ts` writes in the app and on Openboard's own page, and sees both in both. It's skipped too. `test/live/teams.ts` reads agents' conversations from a throwaway T3, and `test/live/connect.ts` gives teams their access to one and takes it back.
- **The connection:** `test/live/`, on a throwaway T3 server with its own data folder and port. Tests never use the real T3 or other projects.
- **Starting a T3 for a test:** Claude Code loads no `CLAUDE.md` inside its own scratch folder (`/private/tmp/claude-…`), so the live checks refuse to run there.
- **How fast a tap on an alert is:** `node test/run.ts test/speed/how-fast.ts` measures it with a slow connection in between (`test/speed/slow-line.ts`). It says numbers and never fails for one, so it's no test. The order of things is tested in `test/browser-quick.ts`, without a stopwatch.
- **The iPhone:** the keyboard, safe areas, swiping back and alerts can't be checked on a Mac. [findings.md](findings.md#on-a-real-iphone-five-minutes) has the list to go through.

## Where it differs from the mockups

- On the phone, the red dot is only on the tab where a card is: Chat, or Tasks for a question that has left the chat. In the mockup one question marks two tabs. On a computer the button "Tasks" has it too while the panel is closed. For a team it's Briefs instead of Tasks.
- Undo after an answer lasts 5 seconds. In the mockup it stays.
- A chat opens at the first unread message, not always at the end.
- The box on a thread's page writes to the thread. In the mockup it writes to the coordinator. The line above it says who it's for, and turns it.
- Swiping back on the phone goes back one screen.
- The "Mockup" entries in the "…" menu are gone. On the project list it holds "Add a phone" and "Devices and alerts" instead.
- **Added since, with pictures in [`look/screens/`](look/screens/):**
  - the permission card, pairing with T3, signing in a phone, devices and alerts, and the "not connected" line
  - Stop beside the working dots, and "Stopped." or "This turn ended with an error."
  - a failed setup step with "Try again" and "Take it off the list", and its place in the project list
  - the Back arrow on the phone during a setup, so nobody is stuck on a failed one
  - the "Newer / Yours" card, and "Remove" for a suggestion that takes a line out
  - a first message of more than a few words as normal text in its bubble
  - one quiet line on an instructions page while a coordinator can't be told about it, such as "Juniper hasn't heard about this yet."
  - "From Juniper" in the chat
  - the paperclip in the message box, what was added above the text, and pictures and files in a message
  - "Archive" in the "…" menu, and "Archived" at the end of the list
  - "You and the coordinator" on a thread's page
  - the ring beside Send that shows how full the session is, and its numbers
- **A thread as a whole,** from [its own mockup](look/thread.png), with pictures in [`look/screens/`](look/screens/) too:
  - The present step stands there only if the thread keeps a to-do list in T3. Without one there are the dots.
  - The line of a turn has an arrow if remarks stand behind it.
- **The model of a coordinator,** from [its own mockup](look/model.png), with pictures in [`look/screens/`](look/screens/) too:
  - What a choice does stands above the list, not below it, so no row moves when it appears.
  - For another provider it says "Juniper gets your chat first, shortened if it's long", because T3 passes on the chat and no summary.
  - The list has what T3 offers, so it can have more rows than the picture.
  - In the narrow menu on a computer the present model stands below "Juniper's model".

From [the mockup with teams](../mockup/index.html), with pictures in [`look/screens/`](look/screens/) too:

- **A team's folder** can be typed under "Another folder", because the list shows only folders beside the last project's. Below it stands what a team there would mean.
- **"What should be done?"** may stay empty, and the empty box says so, as in the approved picture.
- **Connecting to T3** has no yes in T3 itself, so it works from the phone. The page says beforehand what it allows. When the access is about to end, the list has a line about it.
- **Team settings** say why a start or stop didn't work, have three more limits behind "More limits", and say how many can be at work at once when the limits don't fit together. For models they say "Effort" and use the provider's own words, such as "Opus 5.6 · low". The mockup has words of its own there.
- **A team whose files are gone** can be taken off the list on its page.
- **An answer in one's own words** goes at once, as every message does. In the mockup it has Undo.
- **Labels over the user's words** say what they were for: "Goal", "Changes to the plan", "Answer to: …". An approval stays in the chat as the line "You approved the plan". So does a question that was put away.
- **A long goal** is cut with "…": in the phone's room after as many lines as fit above the coordinator's desk, and under Briefs after four, with "All of it" below. In the office who's at work meanwhile stands beside what the team needs, and is left out if there's no room for both. On a computer a long team name ends at the board there.
- **One line at the end of the chat** says how far the team is.
- **Reports of earlier goals** stay in the chat. "Set the next goal" is there only for a team with an earlier program, and once: in the report if that's the last thing in the chat, and otherwise at its end.
- **On a plan's card** the goal stands above the plan, and one more sentence below it if the last result isn't merged. Its button is "Start", as in the approved picture.
- **More to answer,** because it happens: work the user checks, an agent that failed, hours that are over, a resting thread, a limit, and a session that waits in T3.
- **"Waiting to be read"** under a message, until the agent has it.
- **A tap that isn't through yet** says so in place of its card. One that wasn't sent says why on the card.
- **A team whose program is from an earlier version** can't be answered, and its page has "Start again".
- **A stopped team has no message box,** unless something typed for it is still there.
- **No pictures or files for teams,** because agent-team can't pass them on.
- **The whole plan** also has each brief's own words and files, behind "All of it", and the branches and models below.
- **A brief** also shows its own words and who checks it.
- **The board on the floor of the office** shows how many threads it has. The way to it is the board in the team's own room.
- **A thread on the board** says above its title who began it, and doesn't repeat the title below it. A long one opens at its end.
- **More on the board,** because it happens: "Older threads", a line where something waits for the user, and "Start again" for a team that's stopped or whose program is from an earlier version. Its box has no paperclip, as with all of a team's.
- **More states,** because they happen: "Can't be read", "Can't be found", "Doesn't answer", "Stopped by itself", "Paused", "Starting" and "No goal yet".
