# Using it

[Installing and updating](../README.md#start) is on the front page. This page is everything after that.

- [Start a project](#start-a-project)
- [Read a thread, and write to it](#read-a-thread-and-write-to-it)
- [Pictures and files](#pictures-and-files)
- [Change what coordinators are told](#change-what-coordinators-are-told)
- [Add a coordinator you already have](#add-a-coordinator-you-already-have)
- [Your teams](#your-teams), [your first one](#your-first-team), and [if you used agent-team by itself](#if-you-used-agent-team-by-itself)
- [Archive a project](#archive-a-project)
- [Coordinators can ask each other](#coordinators-can-ask-each-other)
- [On your phone](#on-your-phone)
- [Alerts](#alerts)
- [Done threads](#done-threads)
- [Stuck work](#stuck-work)
- [Start with the Mac](#start-with-the-mac)
- [The `coord` command](#the-coord-command)
- [When something is off](#when-something-is-off)
- [What it keeps](#what-it-keeps)
- [Take it off your Mac](#take-it-off-your-mac)

`npm start` opens a link that signs your browser in for 30 days. The page is at http://127.0.0.1:4747. All `npm` commands below run in the folder with the app, and `npm start help` lists them.

## Start a project

Tap **New project** and choose who should do it: [a team](#your-teams), or just a coordinator.

For a coordinator, type a name and what it's for, and tap Create. The app makes the project's folder with a local git repo (or uses the one you name, as it is), its project in T3, and a coordinator with a folder of its own in `~/Coordinators/`. Then the coordinator says hello. If a step fails, the page says which one. Try again goes on from there, and nothing is made twice.

T3 lists two entries for it: the project, where the work happens, and "<name> (coordinator)", where its coordinator runs.

Coordinators run in T3's `auto` mode: they can run commands by themselves, and Claude's own check asks you about the ones it isn't sure of.

## Read a thread, and write to it

Open a thread under **Threads**. It opens at its newest message, and you can scroll up through everything the thread, its coordinator and you wrote there, back to the first message. Commands and file edits stay out. A line such as "Worked for 14 minutes" stands for the work in between, and a tap on one with an arrow shows what the thread said meanwhile. Next time it opens where you left it, or at the first message you haven't seen.

Write in the box, and it goes straight to that thread, as if you had typed it in T3.

The line above the box always says who it's for: To and the thread's name, in quotes. **Write to the coordinator** turns it, for a word to the coordinator about this thread.

- **Your coordinator sees what you wrote** the next time it looks at its tasks. It isn't woken for that. If it had checked the thread's work before, it has to check it again.
- **When the thread has answered,** you get one alert if you aren't looking.
- **If the thread waits for an answer,** tap its card first. A thread you archived in T3 has to be brought back there.
- **Pictures and files** can't go to a thread from here. Use T3 for that, or send them to the coordinator.

## Pictures and files

Tap the paperclip in the message box. On the Mac you can also drag files onto the chat, or paste a picture such as a screenshot. On the phone it opens the phone's own choice of photos, camera and files. What you added shows in the box, and ✕ takes it off again. A message can also be only files.

They upload while you type. If you tap Send before that's done, the message goes out as soon as they're there. If you change it after that, it waits for another Send. Without a connection it goes on by itself once there is one again.

- **What fits:** 100 files per message, 50 MB each, and 80 MB for all pictures together. What doesn't fit is said at once, and the rest stays. Each file has 5 minutes to upload, so 50 MB needs about 1.5 Mbit/s.
- **Large photos** are made smaller first, to 2000 pixels at most, as in T3's own window.
- **iPhone photos (HEIC)** become JPEG by themselves in Safari and in the app on an iPhone. Chrome on the Mac can't open them and says so.
- **In the chat,** pictures show small, and large with a tap. Other files show by name, with a link to T3.

## Change a coordinator's model

The button below the text in the message box shows the model and effort, such as "Opus 5.6 · high". Tap it to pick another one. It's also in the project's **…** menu. The list has what your T3 offers, from the providers you're signed in to there, such as Claude and Codex.

- **It starts with the next reply.** One that's being written isn't disturbed.
- **With another provider,** the coordinator gets your chat first, shortened if it's long, and uses your plan there.
- **If you change it in T3,** the app shows that.

This is for that one coordinator. The threads it starts go by "Default model", below. **Codex loads only the main one of the coordinator's files by itself,** and that one tells it to read the others at the start.

## Change what coordinators are told

Under **… → Instructions**: "Ways of working" and "Checklists" are for all projects, and each project has a page of its own. Every save is a version you can go back to. A coordinator can suggest a change, which counts only after you tap it. After a change, each coordinator it concerns gets one short note.

The app keeps these texts in files in each coordinator's folder. If such a file is changed outside the app, the app puts the approved text back and asks you which one to keep.

New coordinators run with the model and effort under "Default model" in "Ways of working", and start their threads with it. At first that's Claude Opus 5.6 with high effort, which counts toward your Claude plan. If several are named there, the first Claude model is used. Under "New project" you can pick another one for that coordinator.

## Add a coordinator you already have

```sh
npm run add -- --name <name> --thread <the coordinator's thread ID or link>
npm run instructions -- --name <name> --for "<what the project is for>"
```

`add` puts it on the app's list. Every other thread stays closed to the app. If the coordinator's builders work in another T3 project than its own thread, add `--project <T3 project ID>`. Running it again for the same thread corrects the name or the project. `npm run remove -- --name <name>` takes a project off the list and leaves its thread in T3 alone.

`instructions` is optional. It gives that coordinator its files from the app, in the folder it runs in. Files with the same names, such as your own `AGENTS.md`, move into `kept/` in that folder first, and the command says which. `npm run instructions -- --name <name> --undo` brings them back.

## Your teams

A team is a coordinator with agents of its own for each kind of work. It's run by [agent-team](../team/README.md), which is part of this app.

**To make one,** tap **New project → A team**, type a name, and choose a new folder or one you have. Say what should be done, or leave that empty and write it in the chat once the team is there. The page says what goes into the folder before you tap Create:

- One commit with two files, `.claude/settings.json` and `.team/config.json`. They're the team's settings and safety rules. A folder without git becomes a git repo first.
- Your own files stay as they are, and nothing is put online. Agents get only what's committed, so the page tells you if some of your changes aren't.
- If something is missing on your Mac or in the way in that folder, the page says what to do. It doesn't work in some unusual repos, such as a bare one or a submodule. Choose a normal clone for those.

The team's coordinator then looks at the folder and comes back with a plan. Without a goal, no agent starts before you write what you want. If a step fails or the Mac turns off in between, the app goes on from there, and nothing is made twice.

It needs [Openboard](../README.md#teams), where the agents talk to each other, and T3's own command. In T3's settings, the default permission mode for new threads has to be auto or something stricter. An agent with full access gets no work.

A team stands in the list with three robots, and has a room under **Office**. Its page shows the goal, the briefs, the agents, and what it needs from you, such as a plan or a question. All of it changes by itself.

- **Talk to it.** Write to its coordinator in the chat, or open any agent and write to that one. The answers show there too. An agent in the middle of something reads your message at its next step, and "Waiting to be read" stands below it until then.
- **Give it a goal by writing what you want,** for a new team and whenever a goal is met. The coordinator answers with one card that has the goal and the plan on it. **Start** sets the goal and starts the work. A question or a thank-you only gets an answer. A team that has run since before an update still shows **Set the next goal**, until you tap **Start again**.
- **See on the card where the work begins.** That's what you have when you tap. If you haven't merged the last result, the card says whether the new work builds on it. Your own branch is never changed.
- **Start a plan with its button.** Undo is there for a few seconds. Nothing you write approves a plan, not even "yes". **Ask for changes** sends your words back, and a new plan comes.
- **Answer a question** with one tap if it came with answers, or in your own words. If you write something else instead, it leaves the chat and waits under **Briefs**, with a red dot. There **Not needed any more** puts it away. The team goes on without an answer, and hears that you decided nothing. A plan stays in the chat until you've decided.
- **Read what they say to each other, and join in.** Click the board on the wall of a team's room, under **Office** or on the phone under **Room**. Open a thread to reply, or write below the list to begin one. The agents see it as yours, on the same board as before. Nothing you write there approves a plan or answers a question. That's still the button.

**Team settings** are at the top of a team's page, or on the phone under **…**:

- **Stop** a team with one tap. Whoever is in the middle of something finishes that, and nothing new starts. T3 itself may still alert you when each of them is done, because the team's program is off by then and no longer keeps T3 quiet. Undo or **Start again** lets it go on where it was. A team doesn't stop when the app does.
- **Pause** lets everyone rest while the team stays on.
- **T3.** Without an access of their own, T3 lists every agent of your teams and alerts you each time one pauses. **Connect to T3** changes that for all your teams at once. The page says what they can do with it. It ends after 30 days. The app shows that a week before, and sends an alert if you have them on.
- **Upper limits:** how many agents work at once, how many there are, and for how long. The coordinator never goes above them.
- **Models:** the coordinator picks one for each kind of work. If you pick one, yours counts. You can also choose which ones it may pick.
- **Pull requests** are off until you turn them on. The page says which GitHub account they'd come from. To use another one, run `gh auth switch` in Terminal, then open the page again.

Only you can change these, start or stop a team, or approve a plan. No agent can.

### Your first team

Take something small, in a new folder. For example, name it "Hello page" and give it this goal:

> One file, index.html, that says hello and shows today's date. No libraries. Keep the team as small as you can: one engineer.

- **What it costs:** the coordinator and the engineer each have a checker that reads along, so even this takes four sessions of your Claude plan, and one more if somebody checks the result. Under **Team settings → Upper limits** you can keep it from growing. [More about costs](../team/docs/settings.md#what-it-costs).
- **Connect it to T3** in Team settings while the coordinator makes its plan. Without that, T3 alerts you each time an agent pauses.
- **If the plan is more than one or two briefs,** tap **Ask for changes** and say "smaller".
- **Finished work is in a branch of its own,** so your folder doesn't show it yet. The team's report names the branch, usually `team/result`: run `git switch team/result` in the folder. Merging it is up to you.

**To take a team away,** stop it, and run `npm run remove -- --name <name>`. Then delete its project in T3 with its threads. The agents worked in copies of the folder, which are in a folder with its name in `~/.t3/worktrees`. What the team kept is in a folder with its name in `~/.agent-team/projects`.

### If you used agent-team by itself

It's part of this app now, in the folder `team`. Your teams, their boards, their access to T3 and your office stay as they are, because all of that is in `~/.agent-team` and in your repos.

1. **[Install or update this app](../README.md#start).**
2. **Let the `team` command come from here.** In this app's folder: `npm install -g ./team`. Without this, `team up` goes on starting the old version. If you only use the page, you don't need the command: `npm uninstall -g agent-team`.
3. **Put each team on the page:** make a project with its folder, or run `npm run add -- --name <name> --team <the folder of its repo>`. This changes nothing about the team. Only teams you make here or add are shown.
4. **A team that runs goes on with the old version** and says "It can't hear you yet". **Start again** stops it and starts the new one, which goes on where it was, also in the middle of work. `team down` and `team up` in its repo do the same.

**Keep the old agent-team folder until each team that was running has been started again,** and agent-team's own office too, if it's open (`team office` does that). After that nothing needs the folder, and you can delete it.

The command, the board and agent-team's own office work as before, next to the page. `npm run remove -- --name <name>` takes a team off the list and leaves the team and its files alone.

#### To go back

Take the teams back first and the app second. The teams' agents call their command in this app's folder, and the version before teams doesn't have it.

1. **Stop each team** on its page, and wait until it says "Stopped". Only then has its program ended.
2. **Let their agents call the old version.** Put the full paths of your own two folders into the first line:

   ```sh
   new=/path/to/this/app/team; old=/path/to/agent-team
   cd ~/.agent-team/projects
   for f in */agents/*/team; do sed -i '' "s#$new/bin/team#$old/bin/team#" "$f"; done
   ```

3. **Start them there:** `npm install -g .` in the old agent-team folder, and then `team up` in the repo of each team. They go on where they were. If the old folder is gone, `git clone https://github.com/DiegoZertuche/agent-team` gets it again.
4. **Take the app back,** if you want that too. If it runs in a terminal, stop it there with Ctrl+C first. In this app's folder, without the two `autostart` lines if it doesn't start with your Mac:

   ```sh
   npm run autostart -- off
   git switch --detach f62409e
   npm ci
   npm run autostart -- on
   npm start
   ```

   `f62409e` is the last version without teams. It goes on with your projects and tasks as they are now, and leaves the teams out.

**To update again later,** run `git switch main` before `git pull`. Otherwise git says that you aren't on a branch.

### When something is off with a team

- **"Can't be read":** what the team keeps is broken, or was written by another version of agent-team. The app tries again by itself.
- **"Can't be found":** what the team keeps is gone, for example because it was deleted.
- **"Stopped by itself":** the team's program ended without being told to. Tap **Start again**.
- **"It can't hear you yet":** the team's program is from before an update. It works, but takes no messages. **Start again** stops it and starts the new one. If only its board takes nothing, the board's page says so and has the same button.
- **"This app was started by an agent":** then it can't start or change a team for you. Start the app in your own terminal.
- **If your teams are kept in a folder of your own,** start the app and run `add` with the same `AGENT_TEAM_HOME`.

## Archive a project

Open the project and tap **… → Archive**, on the Mac or the phone. On the Mac the **…** is above the list, and the line there names the project. It moves to **Archived** at the end of the list, leaves the office and sends no alerts from this app. Undo is there for a few seconds, and then all is as before, also an alert that was about to come.

Nothing is deleted: the chat, the tasks, the instructions, the files, the threads in T3, and a team's folder and records all stay. To get it back, open **Archived** and tap **Bring back**.

- **A team that runs is stopped first.** The menu says so. Whoever is in the middle of something finishes that first, and T3 itself may still alert you when each of them is done. The team stays in the list until it has stopped. If it can't be stopped, or you tap Stop or Start in another window meanwhile, it isn't archived, and the page where you tapped Archive says so. **Bring back** doesn't start it. **Start again** does, and so does Undo right after you archived a team that ran.
- **A coordinator's work isn't stopped.** What's running goes on in T3, and the menu says so. Use Stop in the chat first if you don't want that. T3 itself may still tell you about a permission request, a question asked in T3 or an error there.
- **What waits for you stays as it is,** without a mark or an alert, and is there again once the project is back. **Archived** shows who waits for you, or still works. If you tap an alert from before, the list opens and says that the project is archived.
- **The app starts nothing there.** The coordinator gets no notes from the app and no messages from other coordinators. What changed or got stuck meanwhile, it hears once it's back.
- **Its name and folder stay taken,** so a new project needs another name.
- **If you start an archived team in Terminal,** it stays archived and says "Running". agent-team then tells you by itself what it needs from you, within 3 minutes.

Only you can archive a project or bring it back, on the page. No coordinator or agent can. `npm run remove` takes an archived project off the list like any other.

## Coordinators can ask each other

Tell one coordinator "Ask Postcard which day the January issue goes out", and the answer comes back in the same chat, under "From Postcard". They can do this without asking you first, but only with other coordinators on the list. A message from one of them never counts as your OK. After six messages between the same two, one of them has to ask you before they go on.

If you don't want this for a project, write that on its page under Instructions.

## On your phone

You need [Tailscale](https://tailscale.com/download) on the Mac and the phone, signed in to the same account. In Tailscale's settings, MagicDNS and HTTPS certificates have to be on.

1. On the Mac: **… → Add a phone**. It shows a QR code and 8 digits, for 10 minutes and one phone.
2. Scan the code with the phone's camera and open the link.
3. On an iPhone, follow the four steps it shows to put the app on the home screen, and open it from there. If it asks for a code, type the 8 digits.

Only devices in your tailnet can reach the app, and only a phone you added gets in. "Add a phone" adds one entry to Tailscale Serve, on port 8444 or the next free one. The app removes it once no phone is signed in.

**… → Devices and alerts** lists what is signed in, and signs one or all of it out. A phone that isn't used for 30 days is signed out. `npm run phone -- off` signs out every phone and removes the entry, also while the app is off.

The Mac has to be on and awake.

## Alerts

Under **… → Devices and alerts**, tap **Turn on**, on each device. On an iPhone that works only in the app on the home screen.

An alert comes for a question, a suggested change, a permission request, a turn that ended with an error, a reply you haven't seen, and a thread's answer to what you wrote it here. A tap on it opens the right place. Nothing comes for work that needs nothing from you.

**A team** alerts you for what's on its cards, such as a plan or a question, when its goal is met, when it stopped by itself or couldn't start, and when your Claude plan may be used up. You also hear when your teams' access to T3 is about to end.

- **On the Mac, agent-team can speak instead,** as a notification from "Script Editor". It does so when no device has the app's alerts on. When the app is closed or crashes, it takes over within 3 minutes.
- **[Connect your teams to T3](#your-teams), or you hear most things twice.** Without that, T3 alerts you each time any agent pauses. With it, T3 still speaks up when an agent answers what you wrote or tapped, for a permission request, and for an error. If no phone gets the app's alerts, T3 also tells you about a plan, a question and a goal that's met.
- **After the Mac restarts,** each team that was running tells you that it stopped by itself. Tap **Start again**.

**With a phone that gets alerts,** the app keeps T3 quiet about its projects: T3 no longer sends an alert for each finished thread. For a permission request, a question asked through T3 or an error, T3 still sends its own, so those can come twice.

**Without such a phone, T3 sends its own alert for each finished thread,** as it does without this app. Alerts on the Mac alone don't change that.

Alerts can show the project's name and the question on the lock screen. On an iPhone you can hide that under Settings → Notifications → Show Previews.

## Done threads

Once a coordinator has checked a thread's work, the app settles that thread in T3, so T3's lists show only what's still going on. It doesn't wait for you: the task stays open on your page until you approve it. When a task is done, the rest of its threads follow. That also takes them out of "Snoozed". A new message brings a thread back. If it worked on or failed after the check, it stays until that's checked too. One you take out of "settled" yourself stays out, unless its coordinator sends it more work later and checks that. The app leaves pinned threads alone, and everything that was done before you had this version. After an update of T3 it settles nothing until there's a version of the app that was tested with it.

**A thread whose dev server still runs stays in the list until that ends,** because settling would end it. The same goes for anything else an agent left open there. What you started yourself in T3's terminal doesn't hold a thread back: it keeps running, unless it's a project action that you set to stop when its thread is settled.

**If you turned on “Delete settled worktrees” in T3's storage settings,** T3 also deletes the worktrees of threads the app settled, once the days you set there are over. The files that git ignores go with it, and the branch stays. A worktree with uncommitted files stays too, unless you chose otherwise. The days count from when the thread was settled, which can be before you've approved the task. T3 has this off at first.

## Stuck work

The app watches the threads a coordinator has linked, and tells the coordinator when one fails, waits for an answer, hasn't changed for 30 minutes, or ends without a report. It doesn't need a scheduled task for that.

The app itself never calls a model. A note like this one does start a short turn of the coordinator, and so does the note after you change its instructions.

## Start with the Mac

```sh
npm run autostart -- on
```

The app then runs in the background from each login on, and starts again after a crash. `npm start` still opens a sign-in link, and after an update it restarts the app with the new code. `npm run autostart -- off` stops it and takes everything back. If you move this folder, run `on` again there. macOS says once that a background item was added.

It doesn't work if the app's folder is in Desktop, Documents or Downloads, because macOS may block it there.

## The `coord` command

A coordinator keeps the tasks up to date with a small command, `coord`, that works in its own folder and also while the app is off. It also writes to other coordinators with it. `npm run add` and `npm start` put it in the app's data folder, and `add` prints its path. A coordinator with files from the app knows it already. Give any other one that path once, for example:

> Keep my page up to date with `<path>`. Run it without anything to see where things stand, and `<path> help` to see how.

If a thread it links doesn't show up on the page, running `coord` says why.

## When something is off

- **Stop the app:** press Ctrl+C in its terminal. In the background: `npm run autostart -- off`.
- **Another browser, or the link has expired:** run `npm start` again while the app runs. It opens a new link.
- **"This app needs Node 22 from 22.20 on, or Node 24.7 or newer":** your Node is too old, so nothing was started. Install a newer one from [nodejs.org](https://nodejs.org) and run the command again. `npm install` says it too, between npm's own lines. If the app starts with the Mac, the line is in its log, and `npm run autostart -- on` sets it right after you've installed a newer one.
- **"The t3 command isn't installed":** open T3 Code, and set up the command under Settings → About.
- **A line about the version of T3:** the app was tested with T3 0.1.16 and 0.1.18. With any other one it says so, and keeps working as long as T3 accepts the connection. If T3 doesn't, use T3 itself until there's an update here.
- **T3 signed the app out:** run `npm run pair`. The app picks it up by itself.
- **End the connection:** in T3, under Settings → Sharing & access, revoke "Coordinator".

## What it keeps

What the app keeps is in `~/.coordinator/`, readable only by you: the key for T3 (`t3-device.json`), the `coord` command, and one file (`coordinator.db`) with the allowed projects and teams, which of them are archived, the projects' tasks, questions, answers and decisions, what coordinators told each other, what you wrote to their threads from the app, every version of the instructions, the signed-in browsers and phones, and which alerts were sent, with their text. In the background it also keeps a log (`app.log`), without any chat text or key. Apart from those messages and alerts, chats and what a thread is doing are never stored. They always come from T3.

Of a team, it keeps only its name, its robot and where it is, and while it's being made its goal, if you gave it one. The rest is read from the team while you look, and never stored.

The files you send go straight on to T3, which keeps them with the chat. The app never writes them to its folder. One that you uploaded but never sent is deleted by T3 after a day.

Your browser keeps a few things too: its sign-in, which project was open, and messages and instructions you wrote but haven't sent or saved. With an unsent message it keeps its files, so they're still there after a reload or when you open the page again, on that device only. They're deleted there once the message is sent, or you take them off, or sign out on that page. On a phone that you sign out from the Mac, they go the next time the app is open there.

**An update of the app** goes on with this data as it is. The new parts are added to the same file, so an older version can still open it afterwards. A version from before projects could be archived shows the archived ones in the list again. For a copy, stop the app and copy the whole folder. It holds the key for T3, so keep the copy as safe as the original.

A project taken off the list keeps its tasks on file. They come back when you add it again.

The app only reads and writes the projects on its own list, and refuses everything else in T3. A thread the coordinator links is followed only while T3 says it sits in that project. The app can read it, answer its requests, pass on what you write to it, keep T3 quiet about it and settle it once its work is checked or its task is done, nothing more. It listens on this Mac only, and Tailscale brings the phone there. The page loads nothing from the internet. The app sends alerts, encrypted, through the push service of your browser: Apple, Google, Mozilla or Microsoft.

Outside that folder, the app writes only a few files in coordinators' folders: the ones it made, and the ones you gave it with `npm run instructions`. With autostart on, there's also one file in `~/Library/LaunchAgents/`. In a project's folder it writes nothing, except the new git repo when it makes the folder. For a team, agent-team puts its two files there and commits them.

## Take it off your Mac

1. If you have teams, stop each one and disconnect them from T3, both under **Team settings**. If you opened agent-team's own office, close it with `team office stop`.
2. `npm run phone -- off` and `npm run autostart -- off`, if you used them. Otherwise stop the app with Ctrl+C.
3. In T3, under Settings → Sharing & access, revoke "Coordinator".
4. Delete `~/.coordinator`, `~/.agent-team` and the folder you cloned. If you installed the `team` command, run `npm uninstall -g agent-team`.

Your projects, their coordinators' folders in `~/Coordinators` and their chats in T3 stay. The coordinators' files still mention `coord`, which is gone then. In a team's repo, `.team/` and `.claude/settings.json` stay too, and the rules in the second one hold for your own Claude sessions there until you take them out.
