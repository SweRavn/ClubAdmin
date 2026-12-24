// SPDX-License-Identifier: AGPL-3.0-only
import type { Logger } from "@laganda/server-kit";

/**
 * What the log says about traffic: how many times each update was handed out,
 * every ten minutes. Never a request, an address or a device.
 */
export class Counts {
  private readonly counts = new Map<string, number>();
  private readonly logger: Logger;
  private readonly timer: NodeJS.Timeout;

  constructor(logger: Logger, everyMs = 10 * 60_000) {
    this.logger = logger;
    this.timer = setInterval(() => this.flush(), everyMs);
    this.timer.unref();
  }

  /** `what`: an update's ID, "none" (up to date) or "files". */
  add(what: string): void {
    this.counts.set(what, (this.counts.get(what) ?? 0) + 1);
  }

  flush(): void {
    if (this.counts.size === 0) return;
    this.logger.info({ served: Object.fromEntries(this.counts) }, "update checks");
    this.counts.clear();
  }

  stop(): void {
    clearInterval(this.timer);
    this.flush();
  }
}
