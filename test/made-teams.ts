// The made-up teams of the mockup, for the browser checks, the pictures and the demo.
import { slug, type Made, type Plan, type StandTeam, type StandTeams } from "./stand-teams.ts";

export const PLAN: Plan = {
  briefs: [
    { key: "fit", role: "researcher", title: "How much map fits on a phone?", done: "There’s a size for each zoom level, measured.", files: [], body: "Measure a real area at every zoom level, on a small phone and a large one.\n\nWrite down **how long** each takes to load too." },
    { key: "save", role: "engineer", title: "Save the map of an area for later", done: "A saved area opens in flight mode.", files: ["src/map/**"] },
    { key: "route", role: "engineer", title: "Show the route without signal", done: "A test walks a route offline.", files: ["src/route/**"], needs: ["fit"], verify: true },
  ],
};

export const MADE: Record<string, Made> = {
  "Trail Map": { goal: "Make the map work without signal, so nobody loses their route.", agents: [{ name: "coordinator" }], plan: PLAN },
  "Recipe Box": {
    goal: "Let people add a recipe by taking a photo of it.",
    briefs: [
      { title: "Read the text in a photo", who: "engineer-1", state: "working", done: "Ten printed recipes are read without a mistake." },
      { title: "Which photos go wrong, and why?", role: "researcher", who: "researcher-1", state: "working", done: "There’s a list of what fails, with an example of each." },
      { title: "A page to correct what was read", who: "engineer-2", state: "done", done: "Every line can be changed before it’s saved." },
    ],
    // The latest is on top on the page.
    topics: [
      { by: "engineer-1", text: "Decision: We keep the photo at its full size. A smaller one is quicker to load, but then you can’t read the small print any more." },
      { by: "researcher-1", text: "Finding: One photo out of ten shows two recipes. Mostly from old cookbooks, with a short recipe at the bottom of the page.", replies: [["coordinator", "That changes what we save. I’ll ask."]] },
      { by: "researcher-1", text: "Finding: Shadows are the biggest problem. Six of the ten bad photos had a shadow on them. Turning the photo grey first helps a lot.", replies: [["engineer-1", "Thanks, I’ll take that in. It’s one more step before reading."]] },
    ],
    agents: [
      { name: "coordinator" },
      { name: "engineer-1", busy: true, steps: ["Read how photos are stored", "Made photos grey before reading", "Trying ten printed recipes"], note: "The last test only used sharp photos. Try a blurry one." },
      { name: "engineer-1-checker", watches: "engineer-1" },
      { name: "researcher-1", busy: true, steps: ["Collected forty photos", "Sorting the ones that went wrong"] },
      { name: "engineer-2", steps: ["Built the page", "Checked it on a phone"] },
    ],
    question: "Save both recipes? One photo out of ten shows two. I’d save both, because it’s easy to delete one.", answers: ["Save both", "Ask each time"],
  },
  "Weather Desk": {
    goal: "Show the next ten days on one page.",
    briefs: [
      { title: "Draw the ten days", who: "engineer-1", state: "working", done: "Ten days fit on a phone without scrolling." },
      { title: "How sure is day ten?", role: "researcher", who: "researcher-1", state: "working", done: "There’s a number for how often each day is right." },
      { title: "Show rain by the hour", who: "engineer-2", state: "blocked", done: "Tapping a day opens its hours.", note: "Engineer 1, does a day open below the list, or on its own page?" },
      { title: "Get the numbers for ten days", who: "engineer-3", state: "review", reviewer: "verifier-1", verify: true, done: "The numbers match the weather service.", body: "Pick up the numbers **once an hour**. The service has nothing newer." },
      { title: "Work without a connection", done: "The last forecast shows with its time.", needs: [4] },
      { title: "Which service has ten days?", role: "researcher", who: "researcher-1", state: "done", done: "One service is picked, with the reason." },
    ],
    topics: [
      { by: "engineer-3", text: "Decision: New numbers come once an hour. The service has nothing newer, so asking more often doesn’t help.", replies: [["engineer-2", "Fine for the hours too."]] },
      { by: "researcher-1", text: "Finding: Day ten is right about half the time. I compared a year of forecasts with the real weather. Up to day six they’re good. After that it drops fast.", replies: [["engineer-1", "Then I’ll draw the last days lighter."], ["coordinator", "Good. Let’s also say so on the page."]] },
      { by: "engineer-2", text: "question: @engineer-1 Where does a day open? Below the list, or on its own page? I’m drawing the hours for it." },
    ],
    agents: [
      { name: "coordinator", busy: true },
      { name: "engineer-1", busy: true, steps: ["Drew a row for each day", "Made it fit a small phone", "Picking the icons"], note: "Rain and snow look the same in grey." },
      { name: "engineer-1-checker", watches: "engineer-1", busy: true },
      { name: "researcher-1", busy: true, steps: ["Got a year of old forecasts", "Comparing them with the real weather"] },
      { name: "engineer-2", steps: ["Drew the hours", "Asked Engineer 1 where a day opens"] },
      { name: "engineer-3", steps: ["Connected the service", "Handed it in to be checked"] },
      { name: "verifier-1", busy: true, steps: ["Opened the finished work", "Comparing it with the weather service"] },
    ],
  },
  "Choir Site": {
    goal: "Let singers sign up for concerts.", state: "finished",
    report: "Singers can now sign up for a concert, and take it back until the day before.\n\n- Tried with 60 sign-ups at once, and nothing got lost.\n- A verifier went through it on a phone and found nothing wrong.\n- It’s all in one branch. Merging it is up to you.",
    briefs: [
      { title: "A page to sign up", who: "engineer-1", state: "done", done: "A singer signs up in two taps." },
      { title: "A list for the conductor", who: "engineer-2", state: "done", done: "It shows who comes, by voice." },
    ],
    topics: [{ by: "engineer-2", text: "Decision: The list is sorted by voice. The conductor asked for it. It was by name before." }],
    agents: [{ name: "coordinator" }, { name: "engineer-1", steps: ["Built the page", "Tried it on a phone"] }, { name: "engineer-2", steps: ["Made the list", "Sorted it by voice"] }],
  },
  "Bike Shop": {
    goal: "Sort repairs by the day they’re picked up.", run: "stopped",
    briefs: [
      { title: "Sort the list by day", who: "engineer-1", state: "done", done: "Today’s bikes are on top." },
      { title: "Point out late bikes", who: "engineer-2", state: "working", done: "A late bike stands out right away." },
    ],
    agents: [{ name: "coordinator" }, { name: "engineer-1", steps: ["Sorted the list"] }, { name: "engineer-2", steps: ["Read how days are kept"] }],
    topics: [
      { by: "engineer-2", text: "Question: From when is a bike late? The end of the day, or an hour after it should be done?", replies: [["coordinator", "The end of the day. An hour would mark half of them."]] },
      { by: "engineer-1", text: "Finding: Some repairs have no day. They’re from before days could be set, so I put them at the end of the list." },
    ],
  },
};

/** Makes some of them, or all. */
export function madeTeams(stand: StandTeams, names = Object.keys(MADE)): Record<string, StandTeam> {
  return Object.fromEntries(names.map((name) => [name, stand.make(name, { ...MADE[name], begun: Date.now() - 3 * 3_600_000, sessions: `thread-${slug(name)}` })]));
}

/** What goes on in the weather team while someone looks: work is checked and done, the next brief begins, and then it all starts again. */
export function goesOn(team: StandTeam, every = 6000): () => void {
  const keeps = team.keeps, busy = (name: string, is: boolean) => keeps.set(`activity:${name}`, is ? "busy" : "idle");
  const story: (() => void)[] = [
    () => { team.step("verifier-1", "Checking the last three days"); },
    () => { team.move(4, "done"); busy("verifier-1", false); },
    () => { team.move(5, "working", "engineer-3"); busy("engineer-3", true); team.step("engineer-3", "Reading how the forecast is kept"); },
    () => { team.move(3, "working"); busy("engineer-2", true); team.step("engineer-2", "Opening the hours below the day"); },
    () => { team.step("engineer-1", "Drew snow with small stars"); },
    () => { busy("engineer-1", false); team.move(1, "review"); keeps.run("update tasks set reviewer='verifier-1' where id=1"); busy("verifier-1", true); team.step("verifier-1", "Opened the ten days on a phone"); },
    () => { team.move(1, "working"); busy("engineer-1", true); busy("verifier-1", false); team.step("engineer-1", "Making the last day fit"); },
    () => { team.move(4, "review"); team.move(5, "ready"); busy("engineer-3", false); busy("verifier-1", true); team.step("engineer-3", "Handed it in once more"); },
    () => { team.move(3, "blocked"); busy("engineer-2", false); },
  ];
  let i = 0;
  const timer = setInterval(() => story[i++ % story.length](), every);
  return () => clearInterval(timer);
}
