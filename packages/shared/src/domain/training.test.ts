// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  CreateTrainingItemSchema,
  TrainingItemsQuerySchema,
  trainingPicturesBeside,
  trainingTextPictures,
  videoHost,
} from "./training.ts";

const EXERCISE = { kind: "exercise", title: "Kull", language: "sv" };
const valid = (input: object) =>
  CreateTrainingItemSchema.safeParse({ ...EXERCISE, ...input }).success;

describe("a training item", () => {
  it("needs only a title and a language", () => {
    expect(CreateTrainingItemSchema.parse(EXERCISE)).toMatchObject({
      instructions: null,
      tags: [],
      videos: [],
      pictures: [],
      blocks: [],
    });
  });
  it("takes films by https only, without a user in the address", () => {
    const film = (url: string) => valid({ videos: [{ url }] });
    expect(film("https://www.youtube.com/watch?v=1")).toBe(true);
    expect(film("http://example.org/film")).toBe(false);
    expect(film("javascript:alert(1)")).toBe(false);
    expect(film("https://bank.example@evil.example/")).toBe(false);
    expect(film("https://youtube.com\\@evil.example/")).toBe(false);
    expect(film("https://yоutube.com/")).toBe(false); // A Cyrillic o.
    expect(videoHost("https://Vimeo.com:443?v=1")).toBe("vimeo.com");
    expect(videoHost("https://www.youtube.com/watch?v=1")).toBe("youtube.com");
  });
  it("keeps the kinds apart and the ranges in order", () => {
    expect(valid({ blocks: [{ minutes: 5, text: "Vila" }] })).toBe(false);
    expect(valid({ kind: "session", blocks: [{ minutes: 5, text: "Vila" }] })).toBe(true);
    expect(valid({ kind: "session", blocks: [{ minutes: 5 }] })).toBe(false);
    expect(valid({ kind: "session", instructions: "X" })).toBe(false);
    expect(valid({ ageFrom: 10, ageTo: 9 })).toBe(false);
    expect(valid({ playersFrom: 3, playersTo: 3 })).toBe(true);
    expect(valid({ profileKey: "volleyball" })).toBe(true);
    expect(valid({ profileKey: "own_boule" })).toBe(false);
  });
  it("has only its own pictures in its texts", () => {
    const [A, B] = ["a", "b"].map((x) => `0199a000-0000-7000-8000-0000000000${x}${x}`);
    const text = (id = "") => `Så här:\n![Tre spelare](picture:${id})`;
    expect(valid({ instructions: text(A), pictures: [{ id: A }] })).toBe(true);
    expect(valid({ instructions: text(A), pictures: [{ id: B }] })).toBe(false);
    expect(valid({ kind: "session", purpose: text(A) })).toBe(false);
    const texts = { purpose: `![](picture:${A})`, instructions: text(A) };
    expect(trainingTextPictures(texts)).toEqual([{ id: A, alt: "Tre spelare" }]);
    expect(trainingPicturesBeside(texts, [{ id: A! }, { id: B! }])).toEqual([{ id: B }]);
  });
  it("reads filters from an address", () => {
    expect(TrainingItemsQuerySchema.parse({ players: "12", tag: "game" })).toMatchObject({
      players: 12,
      tag: "game",
    });
  });
});
