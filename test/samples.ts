// Made-up conversations for the browser checks and the demo.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Board } from "../src/board.ts";
import { idOf } from "../src/home.ts";
import { tell } from "../src/changes.ts";
import { projectBody } from "../src/render.ts";
import type { Store } from "../src/store.ts";
import type { Standin } from "./standin.ts";
import { Thread } from "./threads.ts";

export const words = (n: number, start = "Line") => Array.from({ length: n }, (_, i) => `${start} ${i + 1}. A sentence that is long enough to look like a real one.`).join("\n\n");

/** About what a real project looks like after some months. */
export function months(dir: string) {
  const thread = new Thread();
  for (let i = 1; i <= 400; i++) {
    if (i % 5 === 0) thread.ask(`The worker for part ${i} is done.`, { from: "agent" }).tool().says(i % 10 === 0 ? "Nothing for you." : `Part ${i} is in. It took less than expected.`).end();
    else if (i % 7 === 0) thread.ask(`Every morning, check part ${i}.`, { from: "schedule" }).says("Nothing for you.").end();
    else {
      thread.ask(i % 11 === 0 ? `Two things about part ${i}:\n- it’s slow on old phones\n- the colours look off, see https://example.com/a/very/long/address/that/does/not/break/anywhere/at/all/part-${i}` : `How is part ${i} going?`);
      thread.thinks().tool();
      if (i % 9 === 0) thread.says(`I looked at part ${i} first.\n\nThe order matters here, so I’ll do the list before the form.`).tool();
      if (i % 13 === 0) thread.sendToUser(`A short note while part ${i} is still running.`).tool();
      thread.says(
        i % 6 === 0 ? `Here is how it compares:\n\n| Part | Before | After | Notes |\n|---|---:|---:|---|\n| List | 2.4 s | 0.3 s | Loads only what is on the screen |\n| Search | 5.1 s | 0.4 s | Shows results as you type |\n\n1. The list is done.\n2. The form is next.`
        : i % 4 === 0 ? `Done. These lines do most of the work:\n\n\`\`\`js\nconst first = results.slice(0, 40); // a long comment that has to wrap somewhere because it goes on and on\nawait loadPhotos(first);\n\`\`\`\n\nThe rest is in \`search.js\` and [the change](https://example.com/change/${i}).`
        : `Part ${i} works now. I tried it on a new and an old phone.`,
      ).end(i % 97 === 0 ? "failed" : "completed");
    }
  }
  thread.ask("Search feels slow with all my photos. Can you show me the page too?").tool();
  thread.says(`Found it. Search was opening every photo before it showed the first result, so a big library felt stuck.\n\n![The new page](<${dir}/work/the new page.png>)\n\n## What changed\n\n- Results show up as you type.\n- Photos load only when you scroll to them.\n\n${words(30, "Detail")}`).end();
  thread.ask("So much better already.").says("Good. I’m trying it on a big library now and will tell you here when it’s done.").end();
  thread.from = thread.items.length - 200;
  return thread;
}

/** The four projects of the mockup, so the pictures can be compared. */
export const mockup = () => ({
  juniper: new Thread().ask("How’s the checkout going?").says("The new layout is in, and the tests are running now. The sign-in link works again too.").end()
    .ask("Lovely. Reminder emails next.").needs("user_input_request", { questions: [{ question: "When should reminders go out?" }] }),
  postcard: new Thread().ask("Search feels slow with all my photos.")
    .says("Found it. Search was opening every photo before it showed the first result, so a big library felt stuck.\n\nThree things are different now:\n\n- Results show up as you type.\n- Photos load only when you scroll to them.\n- Your last searches are remembered, so going back is instant.\n\nThe fix itself is small. These lines in `search.js` do most of the work:\n\n```\nconst first = results.slice(0, 40);\nawait loadPhotos(first);\n```\n\nIf you’re curious, here is [the full change](https://example.com/change). I’m trying it on a big library now and will tell you here when it’s done.").end()
    .ask("So much better already.").tool(),
  "coordinator-ui": new Thread().ask("The first mockups were too busy.").says("Agreed. I’m drawing simpler ones. Nothing gets built until you’ve picked.").end().ask("Good.", { from: "agent" }).tool(),
  lantern: new Thread().ask("Can you put up a simple page for now?").says("It’s up. Nothing else is planned, so this can rest until you need it.").end(),
});

export const NAMES: Record<string, string> = { juniper: "Juniper", postcard: "Postcard", lantern: "Lantern" };

/** The question Juniper's coordinator ended its reply with, so its card and its line can be compared. */
export const REMIND = { text: "When should reminders go out?", why: "Most people book a week ahead, so I’d go with the day before.", answers: ["The day before", "That morning"] };

/** The mockup's four projects with its tasks, threads and questions: the threads to open the app with, and what fills its board. */
export function team({ asking = true, two = false } = {}) {
  const threads = mockup();
  threads.juniper = new Thread().ask("How’s the checkout going?").says("The new layout is in, and the tests are running now. The sign-in link works again too.").end().ask("Lovely. Reminder emails next.");
  threads.juniper.says(asking ? "The email is written.\n\nWhen should reminders go out? (The day before / That morning)" : "On it. I’ll ask if I need anything.").end();
  const board = (board: Board, standin: Standin) => {
    const task = (p: string, title: string, state: "working" | "todo" | "done", now: string, steps: string[] = [], stepsDone = 0) => board.addTask(p, { title, state, now, steps, stepsDone }).id;
    const link = (p: string, id: number, name: string, title: string, asked: string, thread: Thread) => board.link(p, id, standin.work(p, name, Object.assign(thread, { title })), asked).id;
    const builder = () => new Thread().ask("SECRET BRIEF", { from: "agent" }).tool();

    const remind = task("juniper", "Reminder emails", "working", "The email is written and ready to go. It only needs a send time.", ["Write the email", "Pick a send time", "Try it on a real booking"], 1);
    const checkout = task("juniper", "Checkout on phones", "working", "The new layout is in. It’s being tested on new and old phones.", ["Move the pay button up", "Shorten the form", "Test it on phones"], 2);
    task("juniper", "Welcome page", "todo", "A short hello for first-time visitors. Not started yet.");
    task("juniper", "Gift cards", "todo", "Let people buy a visit for someone else. Not started yet.");
    const signin = task("juniper", "Sign-in link", "done", "Fixed. The link in the email now signs people in on the first tap.");
    const search = task("postcard", "Faster search", "working", "Results now show up as you type. Checking it still feels quick with a big library.", ["Find what’s slow", "Show results as you type", "Try it on a big library"], 2);
    task("postcard", "Photo captions", "todo", "A line of text under any photo. Not started yet.");
    task("coordinator-ui", "New mockups", "working", "Simpler designs are being drawn. You’ll get to pick one.", ["Cut the clutter", "Draw three directions", "Check them on a phone"], 1);
    task("lantern", "Simple page", "done", "The page is up, with a short line on what’s coming.");

    link("juniper", remind, "remind", "Write the reminder email", "Write a short reminder for people with a booking, and send it at a good time.", builder().says("The email is written, with a link to cancel. It waits for a send time.").end());
    link("juniper", checkout, "layout", "Fit checkout on a phone", "Make checkout easy to finish on a small phone. Keep the total in view.",
      builder().plan(["Moved the pay button up", "completed"], ["Took five fields out of the form", "completed"], ["Running the tests", "running"]));
    link("juniper", checkout, "old", "Try it on old phones", "Go through checkout on three older phones and write down what breaks.", builder().says("Two of three are fine. The oldest one is slow to load, looking into it."));
    link("juniper", signin, "signin", "Fix the sign-in link", "People have to tap the sign-in link twice. Find out why and fix it.", builder().says("The first tap was used up by the mail app’s preview. One tap is enough now.").end());
    link("postcard", search, "search", "Speed up photo search", "Search is slow with a lot of photos. Find out why and make it feel instant.", builder().says("It stays quick so far. The biggest library is still loading."));
    if (asking) board.ask("juniper", remind, REMIND);
    if (two) {
      const photos = task("postcard", "Photo backup", "working", "Backups run every night. The first full copy starts once you choose a size.", ["Connect the drive", "Choose a photo size", "Make the first full copy"], 1);
      board.ask("postcard", photos, { text: "Keep photos at full size?", why: "Full size looks best, but fills the drive much faster.", answers: ["Full size", "Smaller"] });
    }
  };
  return { threads, board };
}

/** Three of the four projects have files from the app. */
export function homes(store: Store, inside: string) {
  for (const [id, purpose] of [["juniper", "A shop for small gardens."], ["postcard", "Send a photo as a real postcard."], ["lantern", "A page for the choir."]]) {
    const folder = join(inside, id);
    mkdirSync(folder, { recursive: true });
    store.pages.setHome({ projectId: id, folder, folderId: idOf(folder), kept: null });
    store.pages.addVersion({ page: "project", projectId: id, name: store.projects().find((project) => project.id === id)!.name, body: projectBody(purpose), by: "start", suggestedBy: null, label: "The text it started with" });
    tell(store, id);
  }
}
