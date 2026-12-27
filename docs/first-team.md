# A first small team

This starts the app next to the ones you use now, and lets a real team do one small thing in a folder you can throw away. It uses your Claude plan. How long it takes with a real model isn't known yet.

**Only you do this,** in your own terminal. An app that an agent started can't make a team.

Your real app, your real teams and their data aren't touched. This copy has other folders (`~/.coordinator-next`, `~/.agent-team-next`), another address (port 4947), and is called "Next Coordinators". It does work in the T3 you already use, with two new entries there: this app, and its team.

## Start it

1. T3 Code is open. In its settings, the default permission mode for new threads is auto or something stricter.
2. In the folder of this app:

   ```sh
   npm install
   COORDINATOR_T3_HOME="$HOME/.t3" npm start
   ```

   The first part of the second line names your T3. Without it, this copy has none. Type it each time you start the app.
3. It asks before it connects to T3. Say yes. Then the page opens.
4. **… → Devices and alerts → Turn on.** You get "Alerts are on."

## Make the team

1. **New project → A team.** Name it "Hello page". As its goal, take this:

   > One file, index.html, that says hello and shows today's date. No libraries. Keep the team as small as you can: one engineer.

2. Leave the folder at `~/Projects/hello-page`, and tap **Start the team**.
3. While the coordinator makes its plan, open **Team settings**:
   - **T3 → Connect to T3.** Without it, T3 alerts you each time an agent pauses.
   - **Upper limits:** all the way down: 5 at work at once, 5 together, and 4 hours for one goal. It should need less, but then it can't grow. **Pause** and **Stop the team** are in Team settings too.

**What it costs:** the coordinator and the engineer each have a checker that reads along, so expect four sessions, and one more if somebody checks the result. How much of your plan that is, nobody has measured yet.

## What to look at

- **The plan.** Close the page and wait for the alert. A tap on it opens the plan. If it's more than one or two briefs, tap **Ask for changes** and say "smaller". Then **Approve the plan**.
- **Who's working:** in the chat, under **Briefs**, and in the **Office**.
- **Talk to it.** Ask the coordinator how it's going.
- **Close the app** with Ctrl+C while the team works, and start it again a few minutes later. The team has gone on. If it needed you meanwhile, a notification on the Mac said so.
- **Stop it and start it again,** in Team settings.
- **When the goal is met** you get an alert. The page is in a branch of its own, so your folder doesn't show it yet:

  ```sh
  cd ~/Projects/hello-page
  git switch team/result
  open index.html
  ```

**Write down** each alert that came twice, came for nothing, or didn't come. This is how it should be once the team is connected to T3:

- **An agent answers what you wrote or tapped:** only T3 tells you.
- **A plan, a question, a goal that's met:** only the app, if a phone gets its alerts. If only your Mac does, T3 tells you too, because you may not be there.
- **A permission request or an error:** maybe both.

## Stop it

**Team settings → Stop the team.** Then press Ctrl+C where the app runs. In this order, because a team goes on without the app.

## Take it all away

1. In the app: **Team settings → T3 → Disconnect**, then **Stop the team**. Under **… → Devices and alerts**, tap **Turn off**.
2. Press Ctrl+C where the app runs.
3. In T3, under Settings → Sharing & access, revoke "Coordinator (next)". If "agent-team (next)" is still there, revoke that too.
4. In T3, delete the project "hello-page" with its threads.
5. Put what's left in the Trash. **Check that each name is exactly this one:** the first two end in `-next`. Without that, they're your real app and your real teams.

   ```sh
   trash ~/.coordinator-next ~/.agent-team-next
   trash ~/Projects/hello-page
   ```

   If there was no `~/Projects` before, it's empty now and can go too.

   The agents worked in copies of that folder. They're in `hello-page` inside T3's folder for worktrees, `~/.t3/worktrees`. Only that one can go, because the others belong to your real projects.

   If you also made a coordinator, its folder is in `~/Coordinators-next`. If you added a phone or turned on autostart, run `npm run phone -- off` and `npm run autostart -- off` before step 5.

## If something is off

- **"This copy of the app has no T3 of its own":** the name of your T3 is missing in front of `npm start`.
- **"This app was started by an agent":** start it in your own terminal.
- **"Coordinator can't go on":** T3's permission mode is full access, or the folder's safety rules didn't load. The card says which.
- **The team's log** is in `~/.agent-team-next/projects/`, in the team's folder, as `daemon.log`.
- More is in [Using it](using-it.md#when-something-is-off).
