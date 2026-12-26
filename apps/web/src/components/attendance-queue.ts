// SPDX-License-Identifier: AGPL-3.0-only
// Marks in attendance on their way to the server (P3.33). One request at a
// time, so that they arrive in the order they were tapped (the newest wins
// there); what is tapped meanwhile is sent together after it, only the last
// mark for each person. A mark that is not saved goes back to the last one
// that was, unless a newer one is waiting.

export interface Mark {
  personId: string;
  status: string;
}

export interface QueueOptions {
  /** Sends the marks; resolves true when they are saved, false when not (never rejects). */
  send: (marks: readonly Mark[]) => Promise<boolean>;
  /** Marks that were not saved: the status saved here last (null: none, as the page came). */
  onUndo: (marks: readonly { personId: string; status: string | null }[]) => void;
  /** Everything is sent; `failed`: something in it was not saved. */
  onIdle: (failed: boolean) => void;
}

export class AttendanceQueue {
  private readonly options: QueueOptions;
  private readonly saved = new Map<string, string>();
  private readonly waiting = new Map<string, string>();
  private sending = false;
  private failed = false;

  constructor(options: QueueOptions) {
    this.options = options;
  }

  get busy(): boolean {
    return this.sending || this.waiting.size > 0;
  }

  add(marks: readonly Mark[]): void {
    for (const { personId, status } of marks) this.waiting.set(personId, status);
    if (!this.sending) void this.run();
  }

  /** What has not been sent yet, taken out: the page is being left. */
  takeWaiting(): Mark[] {
    const marks = [...this.waiting].map(([personId, status]) => ({ personId, status }));
    this.waiting.clear();
    return marks;
  }

  private async run(): Promise<void> {
    this.sending = true;
    this.failed = false;
    while (this.waiting.size > 0) {
      const marks = this.takeWaiting();
      if (await this.options.send(marks)) {
        for (const { personId, status } of marks) this.saved.set(personId, status);
        continue;
      }
      const undone = marks.filter((m) => !this.waiting.has(m.personId));
      if (undone.length === 0) continue;
      this.failed = true;
      this.options.onUndo(
        undone.map(({ personId }) => ({ personId, status: this.saved.get(personId) ?? null })),
      );
    }
    this.sending = false;
    this.options.onIdle(this.failed);
  }
}
