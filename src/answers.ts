import { randomUUID } from "node:crypto";
import type { Answer, Board } from "./board.ts";
import { NotAllowed } from "./gate.ts";
import type { Link } from "./link.ts";
import type { Asked } from "./requests.ts";
import { Declined } from "./t3.ts";

/** How long the user can take an answer back. */
export const HOLD = 5000;
/** How long the page says that something wasn't sent. */
export const NOTE = 60_000;
type What = { text: string } | { link: number | null; request: string; reply: Asked["picks"][number]["answer"] };

/**
 * Takes the user's taps and sends each one once. Every step is stored first, so closing the page or the app
 * loses nothing. What T3 may already have goes out again under the same ID, and T3 takes that only once.
 */
export class Answers {
  #board: Board;
  #link: Link;
  #hold: number;
  #every: number;
  #again: number;
  #timer: NodeJS.Timeout | undefined;
  /** Being sent right now, and when to try the others again. */
  #busy = new Set<string>();
  #next = new Map<string, number>();

  constructor({ board, link, hold = HOLD, every = 200, again = 1000 }: { board: Board; link: Link; hold?: number; every?: number; again?: number }) {
    this.#board = board;
    this.#link = link;
    this.#hold = hold;
    this.#every = every;
    this.#again = again;
  }

  start() {
    this.#timer = setInterval(() => { try { this.#look(); } catch {} }, this.#every).unref(); // a locked database can be read at the next look
  }
  stop() {
    clearInterval(this.#timer);
  }

  /** `changed` means that the card on the screen isn't there any more. The page had shown what was there until `saw`. */
  tap(projectId: string, cardId: string, pick: number, saw = Infinity): "held" | "same" | "other" | "changed" {
    const hold = (label: string, what: What) => this.#board.hold({ id: randomUUID(), projectId, target: cardId, what, label, due: Date.now() + this.#hold }, saw);
    if (/^q\d+$/.test(cardId)) {
      const question = this.#board.questions(projectId).find((entry) => `q${entry.id}` === cardId), label = question?.answers[pick];
      if (!question || label === undefined || question.state === "closed") return "changed";
      if (question.state === "answered") return question.answer === label ? "same" : "other";
      const task = this.#board.tasks(projectId).find((entry) => entry.id === question.taskId)!;
      return hold(label, { text: `${task.title}: ${label}` });
    }
    const label = this.#board.taken(projectId, cardId);
    const found = this.#find(projectId, cardId), choice = found?.card.picks[pick];
    if (label !== undefined) return (choice?.label ?? ["Allow once", "Deny"][pick]) === label ? "same" : "other";
    if (!found || !choice) return "changed";
    return hold(choice.label, { link: found.link, request: found.card.requestId, reply: choice.answer });
  }

  /** Only while it waits. What's being sent can't be taken back. */
  undo(projectId: string, answerId: string): boolean {
    return this.#board.answers(projectId).some((answer) => answer.id === answerId) && this.#board.move(answerId, "held", "undone");
  }

  #find(projectId: string, cardId: string): { card: Asked; link: number | null } | undefined {
    try {
      for (const link of [null, ...this.#board.links(projectId).map((entry) => entry.id)]) {
        const card = this.#link.requests(projectId, link).cards.find((entry) => entry.id === cardId);
        if (card) return { card, link };
      }
    } catch (error) {
      // Another program may have taken the project off the list just now, and its cards with it.
      if (!(error instanceof NotAllowed)) throw error;
    }
  }

  #look() {
    const now = Date.now();
    // One that makes no sense holds no other up.
    for (const answer of this.#board.answers()) try { this.#move(answer, now); } catch {}
  }
  #move(answer: Answer, now: number) {
    if ((answer.state !== "held" && answer.state !== "sending") || (answer.state === "held" && answer.due > now)) return;
    if (this.#busy.has(answer.id) || (this.#next.get(answer.id) ?? 0) > now) return;
    const what: What = answer.what, link = "text" in what ? null : what.link;
    if (this.#link.status === "connected" && link !== null && !this.#link.belongs(answer.projectId, link)) this.#drop(answer);
    else if (this.#link.ready(answer.projectId, link)) {
      if (answer.state === "held") {
        // The last look at what the user saw. If it's another request by now, or gone, nothing is sent.
        if (!("text" in what) && !this.#find(answer.projectId, answer.target)) { this.#drop(answer); return; }
        if (!this.#board.move(answer.id, "held", "sending")) return;
      }
      this.#busy.add(answer.id);
      void this.#send(answer, what).catch(() => {}).finally(() => {
        this.#busy.delete(answer.id);
        this.#next.set(answer.id, Date.now() + this.#again);
      });
    }
  }

  async #send(answer: Answer, what: What) {
    const send = () => "text" in what
      ? this.#link.send(answer.projectId, { id: answer.id, text: what.text })
      : this.#link.respond(answer.projectId, what.link, what.request, what.reply, answer.id);
    try {
      // T3 can say no although it took the answer. Asked again with the same ID, it tells which.
      await send().catch((error) => { if (error instanceof Declined) return send(); throw error; });
      this.#board.move(answer.id, "sending", "sent");
    } catch (error) {
      if (error instanceof Declined) {
        if ("text" in what || this.#find(answer.projectId, answer.target)) this.#board.move(answer.id, "sending", "refused", error.message);
        else this.#drop(answer, false);
      } else if (error instanceof NotAllowed && !("text" in what)) this.#drop(answer);
      // Anything else is the connection. It stays on its way and is sent again with the same ID.
    }
  }

  /** The request it was for has ended or changed. */
  #drop(answer: Answer, unsure = answer.state === "sending") {
    // One that was sent before may have arrived, although T3's reply didn't.
    const why = unsure ? "This request has ended. T3 may have your answer." : "Not sent. This request had already ended.";
    if (!this.#board.move(answer.id, answer.state, "dropped", why) && !this.#board.move(answer.id, "sending", "dropped", why)) return;
    setTimeout(() => this.#board.emit("change"), NOTE + 100).unref();
  }
}
