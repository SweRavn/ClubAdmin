// SPDX-License-Identifier: AGPL-3.0-only
// Sheet music on the phone (P3.23 part B): fetched once, opened without the
// network, deleted when the list no longer has it, when it is old and at logout.
import type { ApiClient } from "@laganda/api-client";
import { startActivityAsync } from "expo-intent-launcher";
import { shareAsync } from "expo-sharing";
import { Platform } from "react-native";

import {
  isKept,
  keepSheetMusic,
  openSheetMusic,
  sheetFiles,
  wipeSheetMusic,
} from "./sheet-music.ts";

/** The phone's files: address → when it was written. */
const mockDisk = new Map<string, number>();
let mockDownloads: string[] = [];
let mockOnline = true;
jest.mock("expo-intent-launcher", () => ({ startActivityAsync: jest.fn() }));
jest.mock("expo-sharing", () => ({ shareAsync: jest.fn() }));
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
      return mockDisk.get(this.uri) ?? null;
    }
    get contentUri() {
      return this.uri.replace("file://", "content://");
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
      mockDisk.set(to.uri, Date.now());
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
      const names = new Set(this.inside.map((k) => k.slice(this.uri.length + 1).split("/")[0]!));
      return [...names].map((n) =>
        mockDisk.has(`${this.uri}/${n}`) ? new File(this, n) : new Directory(this, n),
      );
    }
  }
  return { File, Directory, Paths: { cache: { uri: "file:///cache/" } } };
});

const api = {
  GET: (_path: string, init: { params: { path: { versionId: string } } }) =>
    mockOnline
      ? Promise.resolve({ data: { url: `https://storage/${init.params.path.versionId}` } })
      : Promise.reject(new Error("offline")),
} as unknown as ApiClient;
const CONCERT = { personId: "britt", viewing: "self", listId: "concert" };
const files = sheetFiles([
  { id: "a", versionId: "a1", contentType: "application/pdf" },
  { id: "b", versionId: "b1", contentType: "application/pdf" },
  // Still being scanned: nothing to open.
  { id: "c", versionId: null, contentType: null },
]);
const [aftonen, ave] = files as [(typeof files)[number], (typeof files)[number]];

beforeEach(() => {
  mockDisk.clear();
  mockDownloads = [];
  mockOnline = true;
  jest.clearAllMocks();
});

it("a concert's sheet music is fetched once and opens without coverage", async () => {
  expect(await keepSheetMusic(api, "club", CONCERT, files)).toBe(true);
  expect(await keepSheetMusic(api, "club", CONCERT, files)).toBe(true);
  expect(mockDownloads).toEqual(["https://storage/a1", "https://storage/b1"]);
  mockOnline = false;
  Platform.OS = "android";
  await openSheetMusic(api, "club", CONCERT, aftonen);
  expect(startActivityAsync).toHaveBeenCalledWith("android.intent.action.VIEW", {
    data: "content:///cache/sheet-music/britt/self.concert/a1.pdf",
    flags: 1,
    type: "application/pdf",
  });
  Platform.OS = "ios";
  await openSheetMusic(api, "club", CONCERT, ave);
  expect(shareAsync).toHaveBeenCalledTimes(1);
});

it("without coverage what is missing says so, and is fetched the next time", async () => {
  mockOnline = false;
  expect(await keepSheetMusic(api, "club", CONCERT, files)).toBe(false);
  await expect(openSheetMusic(api, "club", CONCERT, aftonen)).rejects.toThrow("offline");
  mockOnline = true;
  expect(await keepSheetMusic(api, "club", CONCERT, files)).toBe(true);
});

it("a new version replaces the old one, and what was taken away is deleted", async () => {
  await keepSheetMusic(api, "club", CONCERT, files);
  const newer = { ...aftonen, versionId: "a2" };
  await keepSheetMusic(api, "club", CONCERT, [newer]);
  expect(isKept(CONCERT, newer)).toBe(true);
  expect(isKept(CONCERT, aftonen)).toBe(false);
  expect(isKept(CONCERT, ave)).toBe(false);
});

it("old concerts' files go, other accounts' stay, and logging out takes the account's", async () => {
  const spring = { ...CONCERT, listId: "spring" };
  const other = { ...CONCERT, personId: "aron" };
  for (const place of [spring, other]) await keepSheetMusic(api, "club", place, [aftonen]);
  for (const key of mockDisk.keys()) mockDisk.set(key, Date.now() - 61 * 86_400_000);
  await keepSheetMusic(api, "club", CONCERT, [ave]);
  expect(isKept(spring, aftonen)).toBe(false);
  expect(isKept(other, aftonen)).toBe(true);
  wipeSheetMusic("britt");
  expect(isKept(CONCERT, ave)).toBe(false);
  expect(isKept(other, aftonen)).toBe(true);
});
