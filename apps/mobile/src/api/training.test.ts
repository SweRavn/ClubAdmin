// SPDX-License-Identifier: AGPL-3.0-only
// Writing an exercise from the app (P3.13 part B): a photo that cannot be
// sent does not lose the text, and a plan that could not be saved does not
// write the exercise twice.
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import { createElement, type ReactNode } from "react";

import { type ActivityTrainingPlans, planPictures, useWriteExercise } from "./training.ts";

type Call = [path: string, init: { body: Record<string, unknown> }];
const mockPost = jest.fn<Promise<unknown>, Call>();
const mockPut = jest.fn<Promise<unknown>, Call>();
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ api: { POST: mockPost, PUT: mockPut } }),
}));
jest.mock("./queries.ts", () => ({
  data: (r: { data: unknown }) => r.data,
  useScope: () => ["erik", "self"],
}));
jest.mock("../cache/training-pictures.ts", () => ({}));
let mockStatus = 200;
jest.mock("expo-file-system", () => ({
  UploadType: { BINARY_CONTENT: 0 },
  File: class {
    size = 10;
    exists = false;
    createUploadTask = () => ({ uploadAsync: () => Promise.resolve({ status: mockStatus }) });
  },
}));
jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: {
    manipulate: () => ({
      resize: jest.fn(),
      renderAsync: () =>
        Promise.resolve({ saveAsync: () => Promise.resolve({ uri: "file:///small.jpg" }) }),
    }),
  },
}));

const plans = {
  source: "series",
  seriesHasPlan: true,
  items: [
    { version: { id: "v1", pictures: [], blocks: [] }, note: "Västar", newerVersionId: null },
  ],
} as unknown as ActivityTrainingPlans;
const PHOTO = { uri: "file:///p.jpg", width: 4000, height: 3000 };
const EXERCISE = { title: "Triangeln", instructions: "", minutes: 15, photo: PHOTO };

// At once, inside the test's act().
notifyManager.setScheduler((callback) => callback());
const writer = () => {
  const client = new QueryClient({
    defaultOptions: { mutations: { gcTime: 0 }, queries: { gcTime: 0 } },
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useWriteExercise("club", "activity", "sv-SE", plans), { wrapper }).result;
};
const created = () => mockPost.mock.calls.filter(([path]) => path.endsWith("/training-items"));

beforeEach(() => {
  jest.clearAllMocks();
  mockStatus = 200;
  mockPost.mockImplementation((path: string) =>
    Promise.resolve({
      data: path.endsWith("/training-items")
        ? { versionId: "v9" }
        : { pictureId: "p1", uploadUrl: "https://storage/up", headers: {} },
    }),
  );
  mockPut.mockResolvedValue({ data: plans });
});

it("the exercise is written with its photo and put last in the plan", async () => {
  const result = writer();
  let answer: unknown;
  await act(async () => {
    answer = await result.current.mutateAsync(EXERCISE);
  });
  expect(answer).toEqual({ photoLost: false });
  expect(created()[0]![1].body).toMatchObject({
    title: "Triangeln",
    language: "sv",
    instructions: null,
    pictures: [{ id: "p1", alt: null }],
  });
  expect(mockPut.mock.calls[0]![1].body.items).toEqual([
    { versionId: "v1", note: "Västar" },
    { versionId: "v9", note: null },
  ]);
});

it("a photo that cannot be sent does not lose the text", async () => {
  mockStatus = 403;
  const result = writer();
  let answer: unknown;
  await act(async () => {
    answer = await result.current.mutateAsync(EXERCISE);
  });
  expect(answer).toEqual({ photoLost: true });
  expect(created()[0]![1].body.pictures).toEqual([]);
  expect(mockPut).toHaveBeenCalledTimes(1);
});

it("trying again after the plan failed does not write the exercise twice", async () => {
  mockPut.mockRejectedValueOnce(new Error("offline"));
  const result = writer();
  await act(async () => {
    await expect(result.current.mutateAsync(EXERCISE)).rejects.toThrow("offline");
  });
  await act(async () => {
    await result.current.mutateAsync(EXERCISE);
  });
  expect(created()).toHaveLength(1);
  expect(mockPut).toHaveBeenCalledTimes(2);
});

it("pictures are taken from the plan's exercises once each, those that are ready", () => {
  const picture = (id: string, ready = true) => ({
    id,
    images: ready ? { small: `s/${id}`, large: `l/${id}` } : null,
  });
  const found = planPictures({
    items: [
      {
        version: {
          pictures: [picture("a")],
          blocks: [
            { exercise: { pictures: [picture("a"), picture("b"), picture("c", false)] } },
            { exercise: null },
          ],
        },
      },
    ],
  } as unknown as ActivityTrainingPlans);
  expect(found).toEqual([
    { id: "a", url: "l/a" },
    { id: "b", url: "l/b" },
  ]);
});
