# For whoever builds here

A page on the user's own computer for talking to the coordinator of each project. It shows the same conversation as T3 Code. [README.md](README.md) says how to use it.

Read first: [docs/PRODUCT.md](docs/PRODUCT.md) for what it's for and what wins when two good things conflict, [docs/SECURITY.md](docs/SECURITY.md) for what must never happen, and [docs/DESIGN.md](docs/DESIGN.md) for how it should look and feel. [docs/how-it-works.md](docs/how-it-works.md) has the whole design and the decisions behind it.

## Run and test

- `npm run demo` starts the app with made-up projects, tasks and a `coord` command. `npm start` connects to the user's real T3, so only the user runs it.
- `npm test` takes about 15 seconds and `npm run test:browser` about 50. The second needs Chrome.
- `test/live/` holds checks against a throwaway T3. [docs/findings.md](docs/findings.md) has what they showed.
- `docs/look/` has the approved mockups and screens. `node docs/pictures/make.ts` makes the pictures in the README again, after a change to how the page looks.

**Run the `verify` skill before you say it's done.**

## Rules for the code

- **`src/gate.ts` is the only way to T3.** Every command and every thread goes through its check of the list. Nothing else may call T3.
- **The key for T3 stays in `src/device.ts` and its file.** Never in a log, an error or anything the page gets.
- **A linked thread can only be read and answered,** and snoozed during its turns, for 5 minutes at most, so that T3 stays quiet. Once all its tasks are done, the app may also settle it, only while T3 shows nothing open or running there. No message, stop or other change, and only while T3 says it sits in the project.
- **What the user answers goes only to what was on their screen.** A tap carries the ID of the exact card, and is sent once.
- **Only the user's tap changes the instructions.** `src/instructions.ts` is reached from a signed-in page and nowhere else. `coord` can only suggest, and a file changed outside is put back and shown.
- **Outside its own folder the app writes only through `src/home.ts`:** seven fixed names in a coordinator's folder it made or was given, never through a link. `src/setup.ts` makes a project's new folder and touches no existing one. `src/autostart.ts` may write its one file in `~/Library/LaunchAgents`.
- **What the app says to a coordinator by itself is a note,** sent with T3's `t3 thread send`, so it never looks like the user. `src/notes.ts` sends all of them, one at a time and only while the coordinator rests. Something new to say is another source for it.
- **Coordinators talk only to coordinators on the list.** `coord tell` speaks as the project whose thread or own folder it runs in, never as another. On the page "From …" hangs on the ID T3 gave the message, never on its text.
- **What a coordinator is told is in `texts/`.** These are the user's words, so don't reword them without their OK.
- **Text from a chat is never trusted.** Replies become HTML only in `src/markdown.ts`. The page loads nothing from outside.
- **This repo is public, and it's the project's only home.** Every pushed commit can be read by anyone at once. So nothing of one person's goes into any file, picture or commit message: no names, folders, IDs, addresses or real projects. The user is "you" or "the user". `test/private.test.ts` looks at every file that's tracked or could be committed next. Words that only this copy knows to be private, such as another project's name, go in `git config --add private.word "<word>"`, never in a file.
- **On the page, change things in place and inside `hold()`,** so nothing being read moves.
- **Write the test first,** and see it fail. Tests never touch the real T3 or `~/.coordinator`.
- **A package has to earn its place.** Pin its exact version. `vendor/t3-client/client.js` is built, so never edit it by hand.
- Nothing is added to an approved screen without the user's OK.
