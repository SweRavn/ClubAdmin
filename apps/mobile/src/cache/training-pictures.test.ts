// SPDX-License-Identifier: AGPL-3.0-only
// Training pictures on the phone (P3.13 part B): fetched once, there without
// the network, bounded in age and size, gone at logout.
import {
  keepTrainingPictures,
  keptPicture,
  PICTURES_MAX_BYTES,
  wipeTrainingPictures,
} from "./training-pictures.ts";

/** The phone's files: address → when it was written, and its size. */
const mockDisk = new Map<string, { at: number; size: number }>();
let mockDownloads: string[] = [];
let mockOnline = true;
jest.mock("expo-file-system", () => {
  const join = (parts: (string | { uri: string })[]) =>
    parts.map((p) => (typeof p === "string" ? p : p.uri).replace(/\/$/, "")).join("/");
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    get name() {
      return this.uri.split("/").at(-1)!;
    }
    get exists() {
      return mockDisk.has(this.uri);
    }
    get modificationTime() {
      return mockDisk.get(this.uri)?.at ?? null;
    }
    get size() {
      return mockDisk.get(this.uri)?.size ?? 0;
    }
    delete() {
      mockDisk.delete(this.uri);
    }
    move(to: File) {
      mockDisk.set(to.uri, mockDisk.get(this.uri)!);
      mockDisk.delete(this.uri);
      return Promise.resolve();
    }
    static downloadFileAsync(url: string, to: File) {
      if (!mockOnline) return Promise.reject(new Error("offline"));
      mockDownloads.push(url);
      mockDisk.set(to.uri, { at: Date.now(), size: 1000 });
      return Promise.resolve(to);
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    private get inside() {
      return [...mockDisk.keys()].filter((k) => k.startsWith(`${this.uri}/`));
    }
    get exists() {
      return this.inside.length > 0;
    }
    create() {
      return undefined;
    }
    delete() {
      for (const k of this.inside) mockDisk.delete(k);
    }
    list() {
      return this.inside.map((k) => new File(k));
    }
  }
  return { File, Directory, Paths: { cache: { uri: "file:///cache/" } } };
});

const picture = (id: string, day = 1) => ({ id, url: `https://storage/${id}?day=${day}` });
const at = (id: string) => `file:///cache/training-pictures/erik/${id}.webp`;

beforeEach(() => {
  mockDisk.clear();
  mockDownloads = [];
  mockOnline = true;
});

it("a picture is fetched once, whatever its link is the next day, and is there offline", async () => {
  expect(keptPicture("erik", "a")).toBeNull();
  expect(await keepTrainingPictures("erik", [picture("a"), picture("b")])).toBe(true);
  mockOnline = false;
  expect(await keepTrainingPictures("erik", [picture("a", 2)])).toBe(true);
  expect(mockDownloads).toHaveLength(2);
  expect(keptPicture("erik", "a")).toBe(at("a"));
  // What is missing says so, and is fetched the next time.
  expect(await keepTrainingPictures("erik", [picture("c")])).toBe(false);
  expect(keptPicture("erik", "c")).toBeNull();
  mockOnline = true;
  expect(await keepTrainingPictures("erik", [picture("c")])).toBe(true);
});

it("two at a time fetch the same picture once", async () => {
  await Promise.all([1, 2].map(() => keepTrainingPictures("erik", [picture("a")])));
  expect(mockDownloads).toHaveLength(1);
});

it("old pictures go, and the oldest while there is too much, never those of the plan shown", async () => {
  const now = Date.now();
  const half = PICTURES_MAX_BYTES / 2;
  mockDisk.set(at("ancient"), { at: now - 61 * 86_400_000, size: 1 });
  mockDisk.set(at("older"), { at: now - 3000, size: half });
  mockDisk.set(at("shown"), { at: now - 5000, size: half });
  mockDisk.set(at("newer"), { at: now - 1000, size: half });
  await keepTrainingPictures("erik", [picture("shown")]);
  expect([...mockDisk.keys()].sort()).toEqual([at("newer"), at("shown")]);
});

it("logging out takes the account's pictures and no other's", async () => {
  await keepTrainingPictures("erik", [picture("a")]);
  await keepTrainingPictures("johan", [picture("a")]);
  wipeTrainingPictures("erik");
  expect(keptPicture("erik", "a")).toBeNull();
  expect(keptPicture("johan", "a")).not.toBeNull();
});
