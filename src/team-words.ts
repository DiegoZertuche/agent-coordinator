// What agent-team can say no to, in plain words for the page. Its own text goes nowhere near it.
import { join } from "node:path";
import { names } from "./copy.ts";
import { homedir } from "node:os";
import { SESSION, type Acted, type Seen } from "./teams.ts";

/** What a team needs on this computer, and how to get it. */
const GET: Record<string, string> = {
  git: "Git isn’t installed on this Mac. To install it, run this in Terminal: xcode-select --install",
  openboard: "Openboard isn’t installed on this Mac. The agents talk to each other there. To install it, run this in Terminal: curl -fsSL https://raw.githubusercontent.com/ozten/openboard/main/scripts/install.sh | sh",
  t3: "T3’s own command isn’t set up on this Mac. In T3 Code, open Settings → About and set it up there.",
};
export const missing = (what: string[] = []) => what.map((one) => GET[one] ?? `${one} isn’t installed on this Mac.`).join("\n");
export const NO_T3 = "Teams have no T3 to work in. Say which one when you start this app: COORDINATOR_T3_HOME=<its data folder> npm start";

/** For a tap that was meant for the team before this one. */
export const OVER = "The team in this folder was started over since then, so nothing was done.";

/** Nobody can tell whether it runs, so nothing says that it does. */
export const UNSURE = "The team doesn’t answer, so it may still be running. Try again in a moment.";

const some = (what: string[] = []) => (what.length > 3 ? `${what.slice(0, 3).join(", ")} and ${what.length - 3} more` : what.length > 1 ? `${what.slice(0, -1).join(", ")} and ${what.at(-1)}` : what[0] ?? "");
/** What's in the way of a team in a folder. */
export function inTheWay({ why, what = [] }: NonNullable<Seen["no"]>): string {
  if (why === "home") return "That’s your home folder, or one above it. Choose a folder inside it.";
  if (why === "repos") return `There are other repos in this folder: ${some(what)}. Choose one of those, or make a new folder.`;
  if (why === "other") return `This folder belongs to another copy of agent-team, the one that keeps its teams in ${what[0]}.`;
  if (why === "changed") return `You have changes in ${some(what)} that aren’t committed. The team puts its settings and safety rules there, so commit or undo your changes first.`;
  if (why === "there") return `There’s already ${what.length > 1 ? some(what) : `a ${what[0]}`} in this folder. The team would change and commit ${what.length > 1 ? "them" : "it"}, and there’s no git here to get yours back. Move ${what.length > 1 ? "those files" : "that file"} somewhere else first, or make this folder a git repo and commit your files.`;
  if (why === "json") return `${some(what)} has a mistake in it, so the team can’t add anything there. Correct it first.`;
  if (why === "ignored") return `Git ignores ${some(what)} here, and agents only get what’s committed. Take that out of .gitignore first.`;
  if (why === "midway") return "Git is in the middle of something here, such as a merge. Finish that first.";
  if (why === "lock") return `Another git command is at work in this folder, or one broke off. Wait a moment and try again. If nothing of git runs here any more, delete what it left: ${what[0]}`;
  if (why === "bare") return "This is a bare repo, which has no files to work on. Choose a clone of it, or another folder.";
  if (why === "submodule") return `This folder is a submodule of ${what[0]}, so its history belongs to that repo. Choose a clone of its own, or another folder.`;
  if (why === "apart") return "Git keeps this folder’s history somewhere else, so a team can’t work here. Choose an ordinary clone, or another folder.";
  if (why === "link") return `${some(what)} is a link here, so what the team writes would end up somewhere else. Choose another folder, or put a real one in the link’s place.`;
  if (why === "sparse") return "Git shows only a part of its files in this folder (a sparse checkout), so agents wouldn’t get the rest. Turn that off first with: git sparse-checkout disable";
  if (why === "unseen") return `Git was told not to look at ${some(what)} here, so the team’s rules couldn’t be committed. Undo that first with: git update-index --no-skip-worktree --no-assume-unchanged ${what.join(" ")}`;
  const [told, now, ...left] = what;
  if (why === "branch") return `You read that the commit goes on ${told}, and this folder is ${now ? `on ${now}` : "on no branch"} now. Nothing was committed.${left.length ? ` The team’s ${some(left)} ${left.length > 1 ? "are" : "is"} in this folder already, not committed. Your next commit here could take ${left.length > 1 ? "them" : "it"} along.` : ""} Switch back to ${told} and try again, or take this off the list and make the project again.`;
  if (why === "moved") return "This folder isn’t as it was when you read about it, so nothing was done. Take this off the list, and make the project again.";
  if (why === "detached") return "This folder isn’t on a branch right now, so there’s nothing to commit to. Switch to a branch first.";
  if (why === "name") return "Git doesn’t know your name yet, and it needs one for each commit. Run this in Terminal, with your own: git config --global user.name \"<name>\" && git config --global user.email \"<email>\"";
  return "Git can’t read this folder.";
}

/** Why something of a team didn't work. `place` is the team it was about. */
export function whyNot({ no, what, why }: Acted, doing: string, { place, home }: { place?: string | null; home?: string } = {}): string {
  if (no === "session") return SESSION;
  if (no === "missing") return missing(what);
  if (no === "no-t3") return NO_T3;
  if (no === "t3") return "T3 didn’t take it. Open T3 Code, then try again.";
  if (no === "other") return "This folder belongs to another copy of agent-team.";
  if (no === "over") return OVER;
  if (no === "unsure") return UNSURE;
  if (no === "gone") return "The team’s folder isn’t there any more.";
  if (no === "not-set-up") return "The team’s safety rules aren’t in the latest commit of its folder, so it can’t work there. Put .claude/settings.json and .team/config.json back, and commit them.";
  if (no === "in-the-way" && why) return inTheWay(why);
  return `${doing}${place ? ` What it said last is in ${logOf(place, home)}.` : " Try again."}`;
}
/** Where a team's program writes down what it does. The page only says where, because agents' words can be in there. */
function logOf(place: string, home = join(homedir(), names().teams)) {
  const file = join(home, "projects", place, "daemon.log"), own = homedir();
  return file.startsWith(`${own}/`) ? `~${file.slice(own.length)}` : file;
}
