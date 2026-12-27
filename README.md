<p align="center">
  <img src="docs/images/banner.png" alt="agent-coordinator. One page for all your projects in T3 Code. See who needs you, and answer with one tap." width="100%">
</p>

<p align="center">
  <a href="https://github.com/DiegoZertuche/agent-coordinator/actions/workflows/test.yml"><img src="https://github.com/DiegoZertuche/agent-coordinator/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2f5bd0" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/runs%20on-macOS-1f2a44" alt="Runs on macOS">
  <img src="https://img.shields.io/badge/node-22.20%2B%20or%2024.7%2B-1f7a55" alt="Node 22 from 22.20 on, or Node 24.7 or newer">
  <img src="https://img.shields.io/badge/tested%20with%20T3-0.1.16%20and%200.1.18-a86a00" alt="Tested with T3 0.1.16 and 0.1.18">
</p>

<p align="center">
  <a href="#start">Start</a> ·
  <a href="#what-it-can-do">What it can do</a> ·
  <a href="#what-it-reads-and-keeps">What it reads and keeps</a> ·
  <a href="docs/using-it.md">Using it</a> ·
  <a href="docs/how-it-works.md">How it works</a> ·
  <a href="docs/SECURITY.md">Security</a>
</p>

You run several projects with Claude in [T3 Code](https://github.com/pingdotgg/t3code). Each one has a **coordinator**: the one agent you talk to, which plans the work, starts other agents and checks what they did. T3 shows all of that as a list of chats. This is one page on your Mac that shows **which projects need you**, and lets you answer with one tap.

<p align="center">
  <img src="docs/images/in-use.webp" alt="The page on a computer: a coordinator asks a question, one tap answers it, the work goes on, and you can write to any of the others" width="100%">
  <br>
  <sub>The real page, with made-up projects.</sub>
</p>

- **It's the same conversation as in T3.** Write here or there, whichever is closer. If you turn this app off, T3 goes on as before.
- **You see who needs you.** Red is "needs you", green is "working", grey is resting.
- **It works on your phone,** and sends an alert when a project needs you or has an answer for you, not each time a thread finishes.
- **It stays on your Mac.** There's no account and no server of ours.

> [!NOTE]
> This is an early version, made for one person per copy. It uses a connection that T3 Code keeps for its own apps, so an update of T3 can break it for a while. It isn't made by T3 or Anthropic, and has no connection to them.

## Start

**Only want to look?** You need git and Node (Node 22 from 22.20 on, or Node 24.7 or newer), and no T3. If your Node is too old, the app says so and doesn't start:

```sh
git clone https://github.com/DiegoZertuche/agent-coordinator.git
cd agent-coordinator
npm install
npm run demo
```

It starts the real app with made-up projects and prints links that open it.

**To use it,** you also need a Mac and [Claude Code](https://code.claude.com/docs), signed in.

**1. Install [T3 Code](https://github.com/pingdotgg/t3code).** Open it once, so that it sets up its `t3` command (Settings → About), and leave it open.

```sh
brew install --cask t3-code
```

**2. Get this app,** if you haven't yet. Keep the folder, because the app runs from there.

```sh
git clone https://github.com/DiegoZertuche/agent-coordinator.git
cd agent-coordinator
npm install
```

**3. Start it.** The first time, it asks before it connects to T3. Then it opens the page in your browser.

```sh
npm start
```

**4. Tap "New project",** type a name and what it's for. The app makes a folder, a project in T3 and a coordinator, which then says hello. If you have a coordinator already, [add it instead](docs/using-it.md#add-a-coordinator-you-already-have).

A coordinator is a Claude agent. It runs commands by itself, in T3's `auto` mode, and uses your Claude plan, by default with Claude Opus 5.6 at high effort. The threads it starts use your plan too. You can change the model under **… → Instructions**.

[Using it](docs/using-it.md) goes on from there: the phone, alerts, starting with the Mac, and what to do when something is off.

### Update

```sh
git pull
npm install
npm start
```

If the app runs in a terminal, stop it there with Ctrl+C first. In the background, `npm start` restarts it with the new code. Your projects, tasks and instructions stay: they're in `~/.coordinator`, not in this folder, and a newer version goes on with them as they are.

## What it can do

<p align="center">
  <img src="docs/images/devices.png" alt="The page on a computer, with a question as a card in the chat and the tasks beside it, and the list of projects on a phone" width="100%">
</p>

- **Questions and permission requests are cards.** You see the question, why it's asked and what the coordinator would do. One tap answers it, and you can undo that for 5 seconds.
- **Tasks and threads stand beside the chat.** The coordinator keeps them up to date with a small command. You can add a task and start it with a tap, and write to a thread yourself.
- **New projects start here,** with a folder, a project in T3 and a coordinator that knows its job.
- **You decide what coordinators are told.** One page of rules for all projects, one for each project, and every earlier version. A coordinator can suggest a change, but only your tap makes it.
- **Coordinators can ask each other.** "Ask Postcard which day the January issue goes out", and the answer comes back in the same chat.
- **It looks out for stuck work.** If a thread fails, waits or goes silent, its coordinator is told.
- **Pictures and files go along with a message,** from the Mac and from the phone, just as in T3.
- **Give bigger work to a team.** [A team of agents](docs/using-it.md#your-teams) plans it, does it and checks itself, run by [agent-team](team/README.md). Make one, start and stop it on the page, chat with any agent, approve a plan or answer with one tap, and see in the office who's doing what.
- **On your phone** it's an app on the home screen. It reaches your Mac through [Tailscale](https://tailscale.com/download), never over the public internet.

## What it reads and keeps

- **To connect to T3, it needs a powerful key.** T3 can't limit it to a few projects, and whoever has it can run commands on your Mac. The app keeps it in a file only you can read, and itself touches only the projects on its list.
- **Chats and the files in them aren't stored.** They always come from T3. What the app does keep is in `~/.coordinator`: the list of projects, their tasks, questions, answers and decisions, your instructions, what coordinators told each other, the signed-in devices and the alerts it sent.
- **The page loads nothing from the internet.** Only if you turn alerts on, they go encrypted through the push service of your browser, from Apple, Google, Mozilla or Microsoft.
- **You can end it any time:** in T3, under Settings → Sharing & access, revoke "Coordinator".

[All of it, file by file](docs/using-it.md#what-it-keeps), and [what the app can't protect you from](docs/SECURITY.md#risks-that-are-fine).

## What it can't do

- **Replace T3.** Commands, file edits and some requests show only there. Each thread has a link to it.
- **Run a coordinator that isn't Claude.** Other models can work as threads.
- **Work while your Mac is off or asleep.**
- **Serve several people,** or be opened from the public internet.
- **Run on Linux or Windows.** Nobody has tried it there.
- **Go dark.**

## The other one

[agent-team](https://github.com/DiegoZertuche/agent-team) gives one goal in one repo to a whole team of agents that work on it together and check each other, while this app gives you one page for the coordinators of all your projects.

## Help build it

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) says how to start. Please report a security problem [in private](SECURITY.md).

## License

[MIT](LICENSE). The app comes with code and fonts by others, under [their own licenses](docs/licenses.md).
