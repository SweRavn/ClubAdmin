// SPDX-License-Identifier: AGPL-3.0-only
// The training library (P3.13, ADR 0078; docs/seed-data.md): Erik has
// written six exercises for Strandvikens Volleybollklubb and a session of
// them, "Volleyboll 9 år — hösttermin", that the club's leaders see, and an
// exercise that is still his draft. "Fingerslag i trianglar" has a drawing
// inside its instructions (docs/demodata/training/, made for the demo) when
// the seed has object storage, and a link to a film. Part C: SVK shares the
// session under CC BY; Ahmed in IK Norrbacka has made a copy of it for older
// players, and Fjordvik Idrettslag shares a session to read only.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sql } from "@laganda/db";
import {
  type CreateTrainingItemInput,
  localDate,
  sharedTrainingPictureObjectKey,
  TRAINING_PICTURE_SIZES,
  trainingPictureObjectKey,
  type TrainingPictureSize,
} from "@laganda/shared";

import { demoDataDir } from "../demodata.ts";
import type { DemoStep, SeedEnvironment } from "../environment.ts";
import { DEMO_ACTIVITY_IDS } from "./activities.ts";

/** Titles the request budgets and the e2e tests find. */
export const DEMO_TRAINING = {
  session: "Volleyboll 9 år — hösttermin",
  exercise: "Fingerslag i trianglar",
  draft: "Hoppserve steg för steg",
  copy: "Volleyboll 14 år — prova på",
  viewOnly: "Håndball 12 år: finter og skudd",
  report: "Bilden i Fingerslag i trianglar liknar en i min bok. Kan ni titta på det?",
} as const;

const EXERCISES: (Partial<CreateTrainingItemInput> & { title: string; planned?: number })[] = [
  {
    title: "Kull med boll",
    planned: 10,
    purpose: "Bli varm och vänja sig vid bollen.",
    instructions:
      "Två spelare är kullare och har varsin boll. De kullar genom att röra vid någon med bollen, utan att kasta. Den som blir kullad tar över bollen.",
    variations: "- Fler kullare\n- Alla måste studsa en egen boll",
    minutes: 10,
    playersFrom: 6,
    playersTo: 20,
    area: "Halva planen",
    equipment: "2 bollar",
    tags: ["warm_up", "game"],
  },
  {
    title: DEMO_TRAINING.exercise,
    planned: 15,
    purpose: "Fingerslag med riktning och förflyttning efter slaget.",
    instructions:
      "Tre spelare står i en triangel med tre meter mellan sig.\n\n1. Slå fingerslag till nästa spelare.\n2. Följ bollen och ta den platsen.\n3. Räkna hur många slag ni klarar i rad.",
    variations: "- Kasta och fånga först\n- Byt håll på signal\n- Lägg till ett bagger",
    coachingPoints: "- Händerna i **trekant** över pannan\n- Böj benen före slaget",
    minutes: 15,
    playersFrom: 3,
    playersTo: 18,
    area: "En triangel med tre meters sida per lag",
    equipment: "1 boll per tre spelare",
    tags: ["technique"],
    videos: [{ url: "https://www.youtube.com/watch?v=fingerslag", caption: "Så ser det ut" }],
  },
  {
    title: "Bagger mot vägg",
    planned: 10,
    purpose: "Känna rätt träffyta på underarmarna.",
    instructions: "Stå två meter från väggen. Slå bagger mot väggen och räkna slagen.",
    variations: "- Varannan bagger, varannat fingerslag",
    coachingPoints: "- Raka armar\n- Lyft med benen, inte med armarna",
    minutes: 10,
    playersFrom: 1,
    equipment: "1 boll per spelare",
    tags: ["technique"],
  },
  {
    title: "Underhandsserve till mattor",
    planned: 15,
    purpose: "Serva över nätet mot ett mål.",
    instructions: "Lägg ut fyra mattor på andra sidan nätet. Varje träff ger laget en poäng.",
    variations: "- Serva närmare nätet\n- Olika poäng för olika mattor",
    minutes: 15,
    playersFrom: 4,
    playersTo: 16,
    equipment: "Nät, 4 mattor, många bollar",
    tags: ["technique", "game"],
  },
  {
    title: "Kidsvolley nivå 2, tre mot tre",
    planned: 20,
    purpose: "Spela match med det vi har övat på.",
    instructions: "Spela tre mot tre på små planer. Byt motståndare var femte minut.",
    minutes: 20,
    playersFrom: 6,
    playersTo: 24,
    area: "Små planer med lågt nät",
    tags: ["game"],
  },
  {
    title: "Lugn stretch i ring",
    planned: 5,
    purpose: "Varva ner och prata om vad som gick bra.",
    instructions: "Sitt i ring. Alla visar varsin övning och säger en sak som gick bra i dag.",
    minutes: 5,
    tags: ["cool_down"],
  },
];

const COMMON = { language: "sv", profileKey: "volleyball", ageFrom: 8, ageTo: 10 } as const;

const drawingImages = () =>
  (Object.entries(TRAINING_PICTURE_SIZES) as [TrainingPictureSize, number][]).map(([size, px]) => ({
    size,
    data: readFileSync(join(demoDataDir(), "training", `triangle-${px}.webp`)),
  }));

/** The drawing as the worker would have made it (the seed runs no worker). */
async function drawing(env: SeedEnvironment, clubId: string, personId: string) {
  const storage = env.storage;
  if (!storage) return [];
  const images = drawingImages();
  const id = await env.db.withSystem("seed:training-library", { clubId }, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(sql`
      INSERT INTO public.training_pictures
        (club_id, content_type, size, status, width, height, uploaded_by_person_id)
      VALUES (${clubId}, 'image/webp', ${images.at(-1)!.data.length}, 'ready', 1600, 1000, ${personId})
      RETURNING id`);
    return rows[0]!.id;
  });
  for (const { size, data } of images)
    await storage.putObject(trainingPictureObjectKey(id, size), data, "image/webp");
  return [{ id, alt: "Tre spelare i en triangel. Pilar visar bollens väg och vart man springer." }];
}

/** The shared snapshot's own copy of the drawing, also as the worker makes it. */
async function sharedDrawing(env: SeedEnvironment, clubId: string) {
  const storage = env.storage;
  if (!storage) return;
  const ids = await env.db.withSystem("seed:training-library", { clubId }, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(sql`
      UPDATE public.shared_training_pictures SET status = 'ready'
      WHERE status = 'processing' RETURNING id`);
    return rows.map((r) => r.id);
  });
  for (const id of ids)
    for (const { size, data } of drawingImages())
      await storage.putObject(sharedTrainingPictureObjectKey(id, size), data, "image/webp");
}

/** The drawing stands in the text, before the steps that it shows (ADR 0088). */
const withDrawing = (
  { instructions }: Partial<CreateTrainingItemInput>,
  pictures: { id: string; alt: string }[],
) => ({
  pictures,
  instructions:
    instructions?.replace(
      "\n\n",
      ["", ...pictures.map((p) => `![${p.alt}](picture:${p.id})`), ""].join("\n\n"),
    ) ?? null,
});

export const trainingLibraryDemoStep: DemoStep = {
  name: "training-library",
  async run(env, _data, core) {
    const id = (key: string) => {
      const found = core.ids.get(key);
      if (!found) throw new Error(`training library seed: unknown key ${key}`);
      return found;
    };
    const library = env.services.trainingLibrary;
    const { trainingSharing: sharing } = env.services;
    const leader = (person: string, club: string) => ({
      tenant: {
        actorKind: "person" as const,
        personId: id(person),
        clubId: id(club),
        requestId: "seed:training-library",
      },
      manages: false,
      shares: true,
    });
    const erik = leader("erik", "svk");
    const pictures = await drawing(env, id("svk"), id("erik"));
    const blocks: { minutes: number; text?: string; exerciseVersionId?: string }[] = [];
    for (const { planned, ...exercise } of EXERCISES) {
      const { version } = await library.create(erik, {
        kind: "exercise",
        ...COMMON,
        ...exercise,
        ...(exercise.title === DEMO_TRAINING.exercise ? withDrawing(exercise, pictures) : {}),
      });
      blocks.push({ minutes: planned ?? 10, exerciseVersionId: version.id });
    }
    blocks.splice(4, 0, { minutes: 5, text: "Vattenpaus. Dela in lagen till spelet." });
    // Shown to the club's leaders, and its exercises with it.
    const session = await library.create(erik, {
      kind: "session",
      ...COMMON,
      title: DEMO_TRAINING.session,
      purpose: "En vanlig tisdag i höst: teknik i små grupper och mycket spel.",
      minutes: 90,
      playersFrom: 6,
      playersTo: 18,
      tags: ["technique", "game"],
      blocks,
    });
    await library.show(erik, session.id);
    // The plan of F2017's trainings from today on (part B).
    await env.services.trainingPlans.setSeriesPlans(
      erik.tenant,
      DEMO_ACTIVITY_IDS.svkF2017Series,
      [id("svk-f2017")],
      {
        fromDate: localDate(env.clock.now, "Europe/Stockholm"),
        items: [{ versionId: session.versionId, note: "Ta med västarna till spelet." }],
      },
    );
    await library.create(erik, {
      kind: "exercise",
      ...COMMON,
      ageFrom: 12,
      ageTo: null,
      title: DEMO_TRAINING.draft,
      instructions: "Börja med ansatsen utan boll.",
      tags: ["technique"],
    });
    // Parts C and D: the session and its exercises are shared with everyone.
    const confirmed = { confirmRights: true, confirmNoNames: true } as const;
    const { publication } = await sharing.share(erik, session.id, {
      ifVersion: session.versionId,
      reach: "public",
      licence: "cc-by-4.0",
      ...confirmed,
      confirmPicturesShowNobody: true,
    });
    // A visitor's report waits for the operator.
    await env.services.sharedContent.report(
      { slug: publication!.slug! },
      { reason: "copyright", text: DEMO_TRAINING.report, locale: "sv" },
    );
    await sharedDrawing(env, id("svk"));
    // Ahmed's copy for older players: without the last exercise, with longer play.
    const ahmed = leader("ahmed", "ikn");
    const { items } = await sharing.list(ahmed.tenant, { kind: "session", limit: 1 });
    const copy = await sharing.copy(ahmed, {
      sharedVersionId: items[0]!.versionId,
      title: DEMO_TRAINING.copy,
    });
    await library.update(ahmed, copy.id, {
      ...copy.version.content,
      ifVersion: copy.versionId,
      purpose: "Prova en annan sport en tisdag: teknik i små grupper och mycket spel.",
      ageFrom: 13,
      ageTo: 15,
      blocks: copy.version.blocks.slice(0, -1).map(({ minutes, text, exercise }, i, all) => ({
        minutes: i === all.length - 1 ? 30 : minutes,
        text,
        exerciseVersionId: exercise?.versionId ?? null,
      })),
    });
    await library.show(ahmed, copy.id);
    // Fjordvik's session can be read and put in a plan, not copied.
    const lars = leader("lars", "fil");
    const norwegian = { language: "nb", ageFrom: 11, ageTo: 13 } as const;
    const feint = await library.create(lars, {
      kind: "exercise",
      ...norwegian,
      title: "Finte i to retninger",
      purpose: "Komme forbi en forsvarer med fart.",
      instructions: "Spill to mot to i en korridor. Bytt roller etter hvert angrep.",
      minutes: 20,
      playersFrom: 4,
      tags: ["technique"],
    });
    const handball = await library.create(lars, {
      kind: "session",
      ...norwegian,
      title: DEMO_TRAINING.viewOnly,
      purpose: "Finter i små grupper og avslutning på mål.",
      minutes: 60,
      tags: ["technique"],
      blocks: [
        { minutes: 10, text: "Oppvarming med ball, to og to." },
        { minutes: 20, exerciseVersionId: feint.versionId },
        { minutes: 30, text: "Skudd fra ni meter. Målvakten bestemmer hvem som begynner." },
      ],
    });
    await sharing.share(lars, handball.id, {
      ifVersion: handball.versionId,
      reach: "clubs",
      licence: "view-only",
      ...confirmed,
    });
  },
};
