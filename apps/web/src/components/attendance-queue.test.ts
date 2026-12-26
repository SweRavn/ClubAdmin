// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from "vitest";

import { AttendanceQueue, type Mark } from "./attendance-queue.ts";

/** A queue whose requests are answered by hand. */
function setup() {
  const sent: { marks: readonly Mark[]; answer: (ok: boolean) => void }[] = [];
  const onUndo = vi.fn();
  const onIdle = vi.fn();
  const queue = new AttendanceQueue({
    send: (marks) => new Promise((answer) => sent.push({ marks, answer })),
    onUndo,
    onIdle,
  });
  const answer = async (i: number, ok: boolean) => {
    sent[i]?.answer(ok);
    await new Promise((done) => setTimeout(done, 0));
  };
  return { queue, sent, answer, onUndo, onIdle };
}

const mark = (personId: string, status: string): Mark => ({ personId, status });

describe("attendance queue", () => {
  it("sends the first tap at once and the rest after it, in order", async () => {
    const { queue, sent, answer, onIdle } = setup();
    queue.add([mark("a", "present")]);
    queue.add([mark("b", "present")]);
    queue.add([mark("b", "absent")]);
    queue.add([mark("a", "excused")]);
    expect(sent.map((s) => s.marks)).toEqual([[mark("a", "present")]]);
    await answer(0, true);
    // Only the last mark for each person, and never two requests at a time.
    expect(sent).toHaveLength(2);
    expect(sent[1]?.marks).toEqual([mark("b", "absent"), mark("a", "excused")]);
    expect(onIdle).not.toHaveBeenCalled();
    await answer(1, true);
    expect(onIdle).toHaveBeenCalledExactlyOnceWith(false);
    expect(queue.busy).toBe(false);
  });

  it("goes back to the mark that was saved last when one is not saved", async () => {
    const { queue, answer, onUndo, onIdle } = setup();
    queue.add([mark("a", "present"), mark("b", "present")]);
    await answer(0, false);
    expect(onUndo).toHaveBeenCalledExactlyOnceWith([
      { personId: "a", status: null },
      { personId: "b", status: null },
    ]);
    expect(onIdle).toHaveBeenCalledExactlyOnceWith(true);
    queue.add([mark("a", "present")]);
    await answer(1, true);
    queue.add([mark("a", "excused")]);
    await answer(2, false);
    expect(onUndo).toHaveBeenLastCalledWith([{ personId: "a", status: "present" }]);
  });

  it("does not undo a mark that a newer tap replaces", async () => {
    const { queue, sent, answer, onUndo } = setup();
    queue.add([mark("a", "present")]);
    queue.add([mark("a", "absent")]);
    await answer(0, false);
    expect(onUndo).not.toHaveBeenCalled();
    expect(sent[1]?.marks).toEqual([mark("a", "absent")]);
    await answer(1, true);
  });

  it("gives out what waits when the page is left", () => {
    const { queue } = setup();
    queue.add([mark("a", "present")]);
    queue.add([mark("b", "absent")]);
    expect(queue.takeWaiting()).toEqual([mark("b", "absent")]);
    expect(queue.takeWaiting()).toEqual([]);
  });
});
