// SPDX-License-Identifier: AGPL-3.0-only
import { clockOffset, forgetServerTime, noteServerTime, toServerTime } from "./server-clock.ts";

const NOW = Date.parse("2026-10-20T15:00:00.000Z");
const HOUR = 3_600_000;
const header = (ms: number) => new Date(ms).toUTCString();

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  forgetServerTime();
});
afterEach(() => jest.useRealTimers());

it("corrects a clock that is wrong, not the network's delay", () => {
  noteServerTime(header(NOW - 3000), NOW);
  expect(clockOffset()).toBe(0);
  noteServerTime(header(NOW + HOUR), NOW);
  expect(clockOffset()).toBe(HOUR);
  expect(toServerTime("2026-10-20T14:00:00.000Z")).toBe("2026-10-20T15:00:00.000Z");
  // Put right.
  noteServerTime(header(NOW), NOW);
  expect(clockOffset()).toBe(0);
});

it("learns nothing from an answer the app slept through, or one without a time", () => {
  noteServerTime(header(NOW - 10 * 60_000), NOW - 10 * 60_000);
  noteServerTime(null, NOW);
  noteServerTime("yesterday", NOW);
  expect(clockOffset()).toBe(0);
});
