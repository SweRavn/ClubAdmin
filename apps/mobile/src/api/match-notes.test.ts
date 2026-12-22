// SPDX-License-Identifier: AGPL-3.0-only
// Notes on the phone (P3.22 part B): kept without coverage, sent once,
// nothing left of a recording that is sent or deleted, and one refused note
// does not stop the others.
import { type ApiClient, ApiError } from "@laganda/api-client";
import type { MatchNote } from "@laganda/shared";
import { QueryClient } from "@tanstack/react-query";

import {
  dropRecording,
  keepRecording,
  keptRecording,
  keptRecordings,
  openAccountCache,
} from "../cache/account-cache.ts";
import { allNotes } from "./match-notes.ts";
import {
  EMPTY_NOTES,
  flushAllNotes,
  type LocalNotes,
  localNotesKey,
  notesKey,
  registerMatchNotes,
  sendNotes,
  type UnsentNote,
} from "./match-notes-outbox.ts";

const mockFiles = new Map<string, number>();
const mockUploads: string[] = [];
let mockUploadStatus = 200;
jest.mock("expo-crypto", () => ({
  getRandomBytes: (n: number) => Uint8Array.from({ length: n }, () => Math.random() * 256),
}));
jest.mock("../state/session.tsx", () => ({ useSession: () => ({}) }));
jest.mock("expo-file-system", () => ({
  UploadType: { BINARY_CONTENT: 0 },
  Paths: { cache: { uri: "file:///cache/" } },
  Directory: class {
    create() {}
  },
  File: class {
    uri: string;
    constructor(_dir: unknown, name: string) {
      this.uri = name;
    }
    create() {
      mockFiles.set(this.uri, 0);
    }
    write(bytes: Uint8Array) {
      mockFiles.set(this.uri, bytes.byteLength);
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    delete() {
      mockFiles.delete(this.uri);
    }
    createUploadTask(url: string) {
      mockUploads.push(`${url} ${mockFiles.get(this.uri)}`);
      return { uploadAsync: () => Promise.resolve({ status: mockUploadStatus }) };
    }
  },
}));

const ACTIVITY = "0199d2a0-0000-7000-8000-00000000000a";
const ME = "0199d2a0-0000-7000-8000-00000000000b";
const T0 = Date.parse("2026-12-20T13:00:00.000Z");
const vars = { activityId: ACTIVITY, personId: ME };
const id = (n: number) => `0199d2a0-0000-7000-8000-00000000010${n}`;
const unsent = (n: number, over: Partial<UnsentNote> = {}): UnsentNote => ({
  id: id(n),
  text: `note ${n}`,
  shared: false,
  occurredAt: T0 + n * 1000,
  audio: null,
  refused: false,
  ...over,
});
const stored = (n: number, over: Partial<MatchNote> = {}): MatchNote => ({
  id: id(n),
  mine: true,
  author: null,
  shared: false,
  text: `note ${n}`,
  occurredAt: new Date(T0 + n * 1000).toISOString(),
  audio: null,
  ...over,
});
const problem = (status: number) =>
  Object.assign(Object.create(ApiError.prototype) as ApiError, { status, message: "problem" });

let client: QueryClient;
const local = () => client.getQueryData<LocalNotes>(localNotesKey(ME, ACTIVITY))!;
const items = () =>
  client.getQueryData<{ items: MatchNote[] }>(notesKey(ME, ACTIVITY))!.items.map((n) => n.id);
/** A server that stores; `fail` is thrown by the PUTs in turn. */
function fakeApi(fail: (Error | null)[] = [], during?: () => void) {
  const calls: string[] = [];
  const note = (o: { params: { path: { noteId: string } } }) => o.params.path.noteId;
  const api = {
    PUT: (_url: string, o: never) => {
      const { body } = o as { body: { audio: { seconds: number } | null } };
      calls.push(`PUT ${note(o)}`);
      const error = fail.shift();
      if (error) return Promise.reject(error);
      during?.();
      during = undefined;
      return Promise.resolve({
        data: {
          note: {
            ...stored(1),
            id: note(o),
            audio: body.audio && { status: "uploading", seconds: body.audio.seconds },
          },
          upload: body.audio && { url: "https://s3/upload", headers: {} },
        },
      });
    },
    POST: (_url: string, o: never) => {
      calls.push(`uploaded ${note(o)}`);
      return Promise.resolve({});
    },
    DELETE: (_url: string, o: never) => {
      calls.push(`DELETE ${note(o)}`);
      return Promise.resolve({});
    },
  } as unknown as ApiClient;
  return { api, calls };
}

beforeEach(async () => {
  mockFiles.clear();
  mockUploads.length = 0;
  mockUploadStatus = 200;
  client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  client.setQueryData(notesKey(ME, ACTIVITY), { items: [] });
  await openAccountCache(ME, {
    get: () => Promise.resolve(null),
    set: () => Promise.resolve(),
    delete: () => Promise.resolve(),
  });
  for (const kept of keptRecordings()) dropRecording(kept);
});
afterEach(() => client.clear());
const waiting = (notes: Partial<LocalNotes>) =>
  client.setQueryData<LocalNotes>(localNotesKey(ME, ACTIVITY), { ...EMPTY_NOTES, ...notes });

describe("sending notes", () => {
  it("sends a recording, and keeps nothing of it on the phone", async () => {
    keepRecording(id(1), new Uint8Array([1, 2, 3]).buffer);
    waiting({ unsent: [unsent(1, { text: null, audio: { seconds: 4, size: 3 } }), unsent(2)] });
    const { api, calls } = fakeApi();
    await sendNotes(client, api, vars);
    expect(calls).toEqual([`PUT ${id(1)}`, `uploaded ${id(1)}`, `PUT ${id(2)}`]);
    expect(mockUploads).toEqual(["https://s3/upload 3"]);
    expect(mockFiles.size).toBe(0);
    expect(keptRecording(id(1))).toBeNull();
    expect(local()).toEqual(EMPTY_NOTES);
    expect(items()).toEqual([id(1), id(2)]);
  });

  it("keeps the recording until it has arrived", async () => {
    keepRecording(id(1), new Uint8Array([1]).buffer);
    waiting({ unsent: [unsent(1, { audio: { seconds: 1, size: 1 } })] });
    mockUploadStatus = 500;
    await expect(sendNotes(client, fakeApi().api, vars)).rejects.toThrow("upload failed");
    expect(keptRecording(id(1))).not.toBeNull();
    expect(mockFiles.size).toBe(0);
    expect(local().unsent).toHaveLength(1);
  });

  it("leaves a refused note here and goes on with the next; waits when the server is away", async () => {
    waiting({ unsent: [unsent(1), unsent(2)] });
    await sendNotes(client, fakeApi([problem(403)]).api, vars);
    expect(local().unsent).toMatchObject([{ id: id(1), refused: true }]);
    expect(items()).toEqual([id(2)]);
    waiting({ unsent: [unsent(3)] });
    await expect(sendNotes(client, fakeApi([problem(503)]).api, vars)).rejects.toMatchObject({
      status: 503,
    });
    expect(local().unsent).toHaveLength(1);
  });

  it("sends a note again that was changed while it was sent, and deletes", async () => {
    waiting({ unsent: [unsent(1)], deleted: [id(5)] });
    const { api, calls } = fakeApi([], () => waiting({ unsent: [unsent(1, { shared: true })] }));
    await sendNotes(client, api, vars);
    expect(calls).toEqual([`DELETE ${id(5)}`, `PUT ${id(1)}`, `PUT ${id(1)}`]);
    expect(local()).toEqual(EMPTY_NOTES);
  });

  it("drops a recording no note refers to", () => {
    registerMatchNotes(client, fakeApi().api);
    keepRecording(id(1), new Uint8Array([1]).buffer);
    keepRecording(id(9), new Uint8Array([1]).buffer);
    waiting({ unsent: [unsent(1, { refused: true, audio: { seconds: 1, size: 1 } })] });
    flushAllNotes(client, ME);
    expect(keptRecordings()).toEqual([id(1)]);
  });
});

it("shows what the server has with what this phone has changed", () => {
  const shown = allNotes(
    [stored(1), stored(2), stored(4, { mine: false, shared: true })],
    { unsent: [unsent(1, { text: "changed" }), unsent(3, { occurredAt: T0 })], deleted: [id(2)] },
    60_000,
  );
  expect(shown.map((n) => [n.id, n.text, n.unsent])).toEqual([
    [id(1), "changed", true],
    [id(4), "note 4", false],
    [id(3), "note 3", true],
  ]);
  // The server's time for one that only this phone has.
  expect(shown[2]!.at).toBe(T0 + 60_000);
});
