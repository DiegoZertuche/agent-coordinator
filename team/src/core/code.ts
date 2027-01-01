export type Git = (dir: string, ...args: string[]) => string;

/** What the team needs from git. Every agent has its own checkout, and all of them share one history.
 *  Finished work is on one branch or several, and each of them only moves forward. */
export class Code {
  repo: string; git: Git;
  constructor(repo: string, git: Git) { this.repo = repo; this.git = git; }

  /** A branch for a new goal. It starts at what the person has now, or at this commit. */
  begin(at = "HEAD"): string { const b = this.free("team/result"); this.make(b, at); return b; }
  make(branch: string, at: string) { this.git(this.repo, "branch", "--no-track", branch, at); }
  /** Take back a branch that was made at this commit a moment ago. Throws when there is work in it by now, or someone has it open. */
  drop(branch: string, at: string) { this.closed(branch); this.git(this.repo, "update-ref", "-d", `refs/heads/${branch}`, at); }
  /** The folder of whoever has this branch open. */
  private open(branch: string): string | undefined { return this.git(this.repo, "worktree", "list", "--porcelain").split("\n\n").find((w) => w.split("\n").includes(`branch refs/heads/${branch}`))?.match(/^worktree (.*)$/m)![1]; }
  private closed(branch: string) { const dir = this.open(branch); if (dir) throw new Error(`\`${branch}\` is open in ${dir}`); }
  /** Can git have a branch with this name? */
  fine(name: unknown): name is string { try { return typeof name === "string" && this.git(this.repo, "check-ref-format", "--branch", name).trim() === name; } catch { return false; } }
  /** Every branch that is here, or that a remote had when it was last asked. */
  names(): string[] { return this.git(this.repo, "for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes").split("\n").filter(Boolean).map((r) => r.replace(/^refs\/(heads|remotes\/[^/]+)\//, "")); }
  exists(branch: string) { return this.git(this.repo, "branch", "--list", "--format=%(refname:short)", branch).trim() !== ""; }
  /** This name, or with a number behind it when it is taken. */
  free(name: string): string { let b = name; for (let i = 2; this.exists(b); i++) b = `${name}-${i}`; return b; }
  at(ref: string, dir = this.repo) { return this.git(dir, "rev-parse", "--verify", `${ref}^{commit}`).trim(); }
  dirty(dir: string) { return this.git(dir, "status", "--porcelain").trim() !== ""; }
  /** Is the older commit part of this one? */
  has(commit: string, older: string) { return this.git(this.repo, "rev-list", "--count", `${commit}..${older}`).trim() === "0"; }
  /** The same, or as good as that: taking it in would change nothing, as when someone took it over as one commit of their own. */
  holds(commit: string, older: string) { try { return this.has(commit, older) || this.git(this.repo, "merge-tree", "--write-tree", "--no-messages", commit, older).trim() === this.git(this.repo, "rev-parse", `${commit}^{tree}`).trim(); } catch { return false; } }
  /** Where every branch here is, as one text, to see whether anything moved. */
  heads() { return this.git(this.repo, "for-each-ref", "--format=%(objectname) %(refname)", "refs/heads"); }
  /** Every file that differs between two commits. A file that moved counts under both names. */
  changed(from: string, to: string) { return this.git(this.repo, "diff", "--name-only", "--no-renames", "-z", from, to).split("\0").filter(Boolean); }
  /** The files in commits that are in none of the known ones. */
  own(commit: string, known: string[]) { return [...new Set(this.git(this.repo, "log", "--name-only", "--format=", "-z", commit, "--not", ...known).split("\0").filter(Boolean))]; }
  /** The files that two branches change in ways git cannot put together. Undefined when this git is too old to say. */
  clash(a: string, b: string): string[] | undefined {
    try { this.git(this.repo, "merge-tree", "--write-tree", "--name-only", "--no-messages", a, b); return []; }
    catch (e) { const { status, stdout } = e as { status?: number; stdout?: string }; return status === 1 && stdout ? [...new Set(stdout.trim().split("\n").slice(1))] : undefined; }
  }
  /** Two commits put together, as a commit that is in no branch yet. Undefined when git cannot do that by itself. No branch and no file changes. */
  join(a: string, b: string): string | undefined {
    if (this.has(a, b)) return a; if (this.has(b, a)) return b;
    let tree: string; try { tree = this.git(this.repo, "merge-tree", "--write-tree", "--no-messages", a, b).trim(); } catch { return undefined; }
    return this.git(this.repo, "-c", "user.name=agent-team", "-c", "user.email=agent-team@localhost", "commit-tree", tree, "-p", a, "-p", b, "-m", "team: the last result and what came after it").trim();
  }
  /** The files that changed on the way to `b` since the two parted. */
  since(a: string, b: string) { return this.git(this.repo, "diff", "--name-only", "--no-renames", "-z", `${a}...${b}`).split("\0").filter(Boolean); }
  /** Move the branch forward to a commit that contains it. Throws when the branch is not where the caller saw it,
   *  or when someone has it open with changes that are in the way. */
  land(branch: string, commit: string, from: string) {
    const open = this.open(branch);
    if (open) this.git(open, "merge", "-q", "--ff-only", commit); // so that their files follow
    else this.git(this.repo, "update-ref", "-m", "team: landed", `refs/heads/${branch}`, commit, from);
  }
  /** Take that back. Throws when the branch has moved on, or when someone has it open, because their files would not follow. */
  back(branch: string, commit: string, from: string) { this.closed(branch); this.git(this.repo, "update-ref", "-m", "team: taken back", `refs/heads/${branch}`, from, commit); }
  /** Where a branch was before `land` moved it, if nobody has moved it since. Git keeps a list of the moves, so this is known after a crash too. */
  before(branch: string): string | undefined {
    const [last, was] = this.git(this.repo, "reflog", "show", "-n", "2", "--format=%H %gs", `refs/heads/${branch}`).split("\n");
    return was && /^\w+ (team: landed|merge \w{40,64}: Fast-forward)$/.test(last) ? was.split(" ")[0] : undefined;
  }
}
