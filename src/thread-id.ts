/** A plain ID, one of T3's links, or such a link as Markdown. T3 names threads that an agent started with colons. */
const THREAD = /^(?:\[[^\]]*\]\((?=.*\)$))?(?:(?:t3-thread:\/\/v2|t3code:\/\/threads)\/(?<environmentId>[^\s/?#]+)\/|t3-thread:\/\/v1\/)?(?<threadId>[^\s/?#()]+)(?:[?#][^\s)]*)?\)?$/;

/** The thread's ID, with the ID of the T3 it belongs to if the link has one. */
export function readThreadId(text: string): { threadId: string; environmentId?: string } | null {
  const found = THREAD.exec(text.trim())?.groups;
  if (!found) return null;
  try {
    return { threadId: decodeURIComponent(found.threadId), environmentId: found.environmentId && decodeURIComponent(found.environmentId) };
  } catch {
    return null;
  }
}
