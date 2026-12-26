// SPDX-License-Identifier: AGPL-3.0-only
// Training plans in the app (P3.13 part B, ADR 0078): an activity's plan,
// cached whole like the rest (ADR 0040) with its pictures on the phone, and
// for whoever leads it: choosing from the club's library and writing a
// simple exercise with a photo. Changing a plan needs a connection; sessions
// are put together on the web.

import type { ApiClient } from "@laganda/api-client";
import { TRAINING_LANGUAGES } from "@laganda/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { File, UploadType } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useEffect, useRef, useState } from "react";

import { keepTrainingPictures, keptPicture, type PictureFile } from "../cache/training-pictures.ts";
import { useSession } from "../state/session.tsx";
import { receiptSize } from "./cash-desk-receipts.ts";
import { data, type Schemas, type Scope, useScope } from "./queries.ts";

export type ActivityTrainingPlans = Schemas["ActivityTrainingPlans"];
export type TrainingPicture = Schemas["TrainingPicture"];
type PlanItems = Schemas["PutActivityTrainingPlans"]["items"];

export const trainingPlansQuery = (api: ApiClient, scope: Scope, activityId: string) => ({
  queryKey: ["trainingPlans", activityId, ...scope] as const,
  queryFn: async () =>
    data(
      await api.GET("/api/v1/activities/{activityId}/training-plans", {
        params: { path: { activityId } },
      }),
    ),
});

const allPictures = (plans: ActivityTrainingPlans): TrainingPicture[] =>
  plans.items.flatMap(({ version }) => [
    ...version.pictures,
    ...version.blocks.flatMap((b) => b.exercise?.pictures ?? []),
  ]);

/** The plan's pictures that can be fetched, once each. */
export const planPictures = (plans: ActivityTrainingPlans): PictureFile[] => [
  ...new Map(
    allPictures(plans).flatMap((p) =>
      p.images ? [[p.id, { id: p.id, url: p.images.large }]] : [],
    ),
  ).values(),
];

export function useTrainingPlans(activityId: string, enabled = true) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    ...trainingPlansQuery(api, scope, activityId),
    enabled,
    // A picture just taken is shown once the server has checked it.
    refetchInterval: (query) =>
      query.state.data && allPictures(query.state.data).some((p) => p.status === "processing")
        ? 5000
        : false,
  });
}

/** Where a picture of the plan is on the phone; all of them are fetched when the plan is shown. */
export function usePlanPictures(plans: ActivityTrainingPlans | undefined) {
  const [personId] = useScope();
  const [, setChanged] = useState(0);
  const pictures = plans ? planPictures(plans) : [];
  // The links are new every day: what could not be fetched with the old ones is tried again.
  const wanted = pictures.map((p) => p.url).join("\n");
  useEffect(() => {
    if (!personId || pictures.length === 0) return;
    let shown = true;
    void keepTrainingPictures(personId, pictures).then(() => {
      if (shown) setChanged((n) => n + 1);
    });
    return () => {
      shown = false;
    };
    // `pictures` is new at every render; `wanted` is what it says.
  }, [personId, wanted]);
  return (id: string): string | null => (personId ? keptPicture(personId, id) : null);
}

export function usePutTrainingPlans(activityId: string) {
  const { api } = useSession();
  const scope = useScope();
  const client = useQueryClient();
  const { queryKey } = trainingPlansQuery(api, scope, activityId);
  return useMutation({
    mutationFn: async (items: PlanItems) =>
      data(
        await api.PUT("/api/v1/activities/{activityId}/training-plans", {
          params: { path: { activityId } },
          body: { items },
        }),
      ),
    onSuccess: (plans) => client.setQueryData(queryKey, plans),
    onError: () => client.invalidateQueries({ queryKey }),
  });
}

/** The club's items and one's own drafts that match; the newest without a search. */
export function useTrainingItems(
  clubId: string,
  search: string,
  enabled: boolean,
  /** Only those of this sport (a shipped profile). */
  profileKey: string | null = null,
) {
  const { api } = useSession();
  const scope = useScope();
  const q = search.trim();
  return useQuery({
    queryKey: ["trainingItems", clubId, q.length >= 2 ? q : "", profileKey, ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/training-items", {
          params: {
            path: { clubId },
            query: {
              limit: 20,
              ...(q.length >= 2 ? { q } : {}),
              ...(profileKey ? { profileKey } : {}),
            },
          },
        }),
      ),
    enabled: enabled && clubId !== "",
    placeholderData: keepPreviousData,
    // Searches are not worth keeping on the phone.
    gcTime: 5 * 60_000,
  });
}

export interface Photo {
  uri: string;
  width: number;
  height: number;
}

/**
 * Uploads a photo as a JPEG drawn anew on the phone (so that where it was
 * taken is not in it); returns its ID.
 */
async function uploadPhoto(api: ApiClient, clubId: string, photo: Photo): Promise<string> {
  const context = ImageManipulator.manipulate(photo.uri);
  const size = receiptSize(photo.width, photo.height);
  if (size.width !== photo.width) context.resize(size);
  const image = await context.renderAsync();
  const file = new File((await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 })).uri);
  try {
    const started = data(
      await api.POST("/api/v1/clubs/{clubId}/training-pictures", {
        params: { path: { clubId } },
        body: { contentType: "image/jpeg", size: file.size },
      }),
    );
    // As for profile pictures: the file as it is on disk, with only the signed content type.
    const put = await file
      .createUploadTask(started.uploadUrl, {
        httpMethod: "PUT",
        uploadType: UploadType.BINARY_CONTENT,
        headers: { "content-type": started.headers["content-type"] ?? "image/jpeg" },
        sessionType: "foreground",
      })
      .uploadAsync();
    if (put.status < 200 || put.status >= 300) throw new Error(`upload failed: ${put.status}`);
    await api.POST("/api/v1/clubs/{clubId}/training-pictures/{pictureId}/uploaded", {
      params: { path: { clubId, pictureId: started.pictureId } },
    });
    return started.pictureId;
  } finally {
    if (file.exists) file.delete();
  }
}

export interface NewExercise {
  title: string;
  instructions: string;
  minutes: number | null;
  photo: Photo | null;
}

/** What the web's editor asks for beyond this. */
const NOT_ASKED = {
  profileKey: null,
  purpose: null,
  variations: null,
  coachingPoints: null,
  ageFrom: null,
  ageTo: null,
  playersFrom: null,
  playersTo: null,
  equipment: null,
  area: null,
  tags: [],
  videos: [],
  blocks: [],
};

/**
 * Writes an exercise and puts it last in the activity's plan, which shows it
 * to the club's leaders. A photo that could not be sent does not lose the
 * text; an exercise that was saved is not written again when only the plan failed.
 */
export function useWriteExercise(
  clubId: string,
  activityId: string,
  locale: string,
  plans: ActivityTrainingPlans | undefined,
) {
  const { api } = useSession();
  const put = usePutTrainingPlans(activityId);
  const written = useRef<{ versionId: string; photoLost: boolean } | null>(null);
  const own = locale.split("-")[0];
  const language = TRAINING_LANGUAGES.find((l) => l === own) ?? "en";
  return useMutation({
    mutationFn: async ({ photo, title, instructions, minutes }: NewExercise) => {
      if (!written.current) {
        const pictureId = photo ? await uploadPhoto(api, clubId, photo).catch(() => null) : null;
        const item = data(
          await api.POST("/api/v1/clubs/{clubId}/training-items", {
            params: { path: { clubId } },
            body: {
              kind: "exercise",
              title,
              language,
              ...NOT_ASKED,
              instructions: instructions || null,
              minutes,
              pictures: pictureId ? [{ id: pictureId, alt: null }] : [],
            },
          }),
        );
        written.current = {
          versionId: item.versionId,
          photoLost: photo !== null && pictureId === null,
        };
      }
      const { versionId, photoLost } = written.current;
      await put.mutateAsync([...planItems(plans), { versionId, note: null }]);
      return { photoLost };
    },
  });
}

export const planItems = (plans: ActivityTrainingPlans | undefined): NonNullable<PlanItems> =>
  (plans?.items ?? []).map((i) => ({ versionId: i.version.id, note: i.note }));
