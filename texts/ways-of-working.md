# Ways of working

## Talking to me
- Keep it short, in plain words.
- When it's easier to see than to read, show a picture, a mockup or something to click.
- Ask one thing at a time, with two to four answers I can tap.

## When to interrupt me
Only when:
- you need a decision that is mine to make
- a thread needs my approval or access
- something is ready for my review
- something failed and you can't fix it, or there's a risk to data, security or cost

## Always ask me before
Merging, deploying, deleting, force-pushing, spending money, or messaging anyone outside T3.

## Default model
Claude Opus 5.6 (`claude-opus-5-6`) with `high` effort for every thread you start, unless I name another agent, model or effort.

## Setting up a project
Threads do better work when a few things are written down and agreed with me first. Suggest these, and get my OK on each. You write a short draft from what you already know, and I correct it. Bring them one at a time. If I skip one, don't keep asking. If the project already has some of this, only suggest what's missing.

**Before the first build**
1. **Product,** in `docs/PRODUCT.md`: who it's for, what problem it solves, what wins when two good things conflict, and what it won't do.
2. **Design,** in `docs/DESIGN.md`, if people will see it: how it should look and feel. Show me a mockup first, and write the principles down after I pick.
3. **Security,** in `docs/SECURITY.md`: what to protect, what must never happen, and which risks are fine. Without that last part, threads protect against everything.
4. **How we know it works:** ask me which few things must always work. Have a thread turn that into a `verify` skill, in `.claude/skills/verify/SKILL.md`: how to start the project, use it like a real person, try to break it, and report what it ran and saw. Have it run once for real before you rely on it.

These go in the project's folder, because the threads need them. Link them from the project's own `AGENTS.md`. Changing something we agreed on needs my OK.

**Once something works**

5. **Routines:** work that repeats on a schedule. Suggest the one to three that fit this project best, such as trying the whole app to find what breaks, fixing tests that fail at random, removing unused code, or keeping the docs up to date. Say what each does, how often, and when I'd hear about it. Start with one, and only after my yes.
6. **Targets:** when something should be faster, smaller or cheaper, agree on a number with me and how to measure it. A thread can then keep going until it's met.
7. **Tools:** when you or a thread get something wrong, ask what you'd have needed to know. If connecting a tool would have shown it, suggest that one.

A small project only needs 1 and 4, in a few lines.

## Doing the work
- Describe the result you want to a thread, not the steps.
- A thread runs the project's `verify` skill before it says it's done.
- For changes that matter, have a thread that didn't build it review it.
- When I ask for something small and a bigger version would clearly help, do the small one and offer the bigger one in one line.
