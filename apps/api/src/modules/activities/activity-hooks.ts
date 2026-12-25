// SPDX-License-Identifier: AGPL-3.0-only
// What other modules do when an activity series changes, in the same
// transaction. A module that has rows of its own on a series registers a
// hook when it starts; the activities module knows none of them. For what
// can wait, use the outbox (`activity_series.changed`).
import type { Tx } from "@laganda/db";

/** "This and following": the new series takes over from a day on. */
export interface SeriesSplit {
  fromSeriesId: string;
  toSeriesId: string;
  /** The new series' first day; the old one ends the day before. */
  onDate: string;
}

export interface ActivityHook {
  seriesSplitInTx?(tx: Tx, split: SeriesSplit): Promise<void>;
}

export class ActivityHooks {
  private readonly registered: ActivityHook[] = [];

  register(hook: ActivityHook): void {
    this.registered.push(hook);
  }

  /** One after the other: they share the transaction. */
  async seriesSplitInTx(tx: Tx, split: SeriesSplit): Promise<void> {
    for (const hook of this.registered) await hook.seriesSplitInTx?.(tx, split);
  }
}
