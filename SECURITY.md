# Security

**Please do not open a public issue for a security problem.** Report it with [a private report on GitHub](https://github.com/DiegoZertuche/agent-coordinator/security/advisories/new). Say what someone could do with it, and how to see it happen.

Only the newest version on `main` gets fixes.

The app holds a key that can run commands on your Mac, through T3 Code. [docs/SECURITY.md](docs/SECURITY.md) says what must never happen with it, and which risks are known and accepted. An agent that runs as your own Mac user and changes the app's files is one of those. These are not, and I want to hear about them:

- the key for T3 gets to the page, a log or anywhere outside your Mac
- the app reads or changes a project or thread that isn't on its list
- someone who isn't signed in, or a web page you have open, sees or does anything in the app
- text in a chat runs as code, or loads something from the internet
- a message or an answer goes out in your name that you didn't write or tap
- the instructions change without your tap

For teams, these aren't either. [team/docs/safety.md](team/docs/safety.md) says what their guardrails don't cover.

- someone who isn't you sets a goal, approves a plan, or answers in your name
- agent-team's own office answers a device or a web page that you didn't let in
- a team pushes, sends or deletes something outside its repo that you didn't allow, or puts a branch online that it didn't make
- an agent gets work while its guardrails aren't running
