# Security

*Agreed with the user on 2026-12-24, with the lines on phones, alerts and coordinators that talk to each other added on 2026-12-25, those on settled threads, files and teams on 2026-12-26, and archiving a project on 2026-12-27. That checked threads are settled too was added on 2026-12-27. That the user can write to linked threads was added on 2026-12-27. Changing it needs their OK. The rules hold for each person's own copy in the same way.*

**Who uses it:** one person per copy, on their own Mac and later their phone. Nobody else uses that copy.

## What we protect
1. **The access to T3.** Whoever has it can run commands on the Mac. This is the one that matters most.
2. **The user's other projects.** T3's access covers all of them, so the app itself has to refuse everything not on its list.
3. **Speaking as the user.** Only what the user types or taps may count as the user's message.
4. **The chats and project files.**

## What must never happen
- The T3 key reaches the page, a log, a repo or an outside service.
- The app acts on a project or thread that isn't on its list.
- Settling a thread in T3 ends something an agent left running there, or throws away a message.
- Text in a chat, from an agent or the web, runs as code or loads something from outside.
- The app can be reached from the public internet, or by another web page open in the browser.
- An agent changes the instructions, or gives itself more permission, without the user's tap.
- Something is merged, deployed, deleted, paid for or sent to someone without the user's OK.

The app itself enforces the first five. The last two also depend on the agents following their instructions, and on auto mode, which checks their commands.

Files go to T3 only through the gate, which checks their size and number. Only real pictures are shown on the page. Everything else is only a name.

With phones, alerts and coordinators that talk to each other, these must never happen either:
- Someone in the user's Tailscale network who isn't signed in sees or does anything in the app.
- A sign-in code lets in a second device, also when the first one has to ask again.
- An alert leaves the Mac unencrypted, or goes anywhere but to a known push service (Apple, Google, Mozilla, Microsoft).
- A message from another coordinator counts as the user's OK, or is shown as the user's words.
- A worker, or a project that isn't on the list, writes to a coordinator through the app.

With teams, these must never happen either:
- An agent sets a goal, approves a plan, raises a limit, allows pull requests, starts or stops a team, or archives a project or brings one back. Only the user's own tap does.
- A chat message counts as the user's approval.
- The app touches a team that wasn't made or added in it.
- The key that lets the app speak as the user to a team reaches the page, a log or a repo.
- A project mixes the two ways of working, or both sides tidy the same T3 threads.

The user can write to any agent in a team, and to any thread a coordinator has linked. Only the user can, from a signed-in page. The app never writes a message of its own there.

## Risks that are fine
- Everything running as the user on the Mac, all agents included, could read or change the app's files. The app can't prevent that. It does notice a changed instructions file and asks the user about it.
- Someone sitting at the user's unlocked Mac can use the app.
- One tap is enough for any answer, also a risky one. There's Undo for a few seconds.
- The data on the Mac isn't encrypted by the app itself.
- An update of T3 can break the app for a while. T3 keeps working.
- Someone holding the user's unlocked phone can use the app. Alerts can show the project's name and the question on the lock screen.
- Coordinators can message each other without a tap, so a wrong or tricked one can ask another for something. The other one is told that it's a request and not the user's OK, and after six messages the user has to write.
- An agent running as the user on the Mac could pose as a coordinator, or change the app's data by hand.
- To tell a coordinator something, the app uses T3's own command, which has full access for about a quarter of a second. It's only used for coordinators on the list.
- Whoever holds the unlocked phone can do everything the user can, including approving plans and allowing pull requests.
- The user's word outranks the plan, so a message to one agent or thread can pull it away from what its coordinator asked.
- A team's safety rules stop honest mistakes, not an agent that sets out to break them, since all agents run as the user.
- Teams share a T3 key of their own that lasts 30 days, so cutting everything off means ending that access as well as the app's.
- If an agent changes a coordinator's instructions file, another one could read the changed file until the app puts it back, about three seconds later.
- Once its tasks are done, or its coordinator says that its work is checked, a thread is settled in T3 without a tap. So that can be before the user has approved the task. The user's own T3 settings then apply to it, such as deleting settled worktrees after some days or a script for settled threads. The app doesn't see programs in T3's own terminals.

## If something goes wrong
End the app's access in T3 under Settings → Sharing & access. That cuts it off at once. Teams share a T3 key of their own, so to cut everything off, end that access there too. A lost phone is signed out from the Mac.

For phones: `npm run phone -- off` signs out all phones and removes the app's address from Tailscale.
