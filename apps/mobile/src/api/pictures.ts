// SPDX-License-Identifier: AGPL-3.0-only
// Profile pictures (P3.3, ADR 0061): one's own or a ward's picture (the
// common one, or with a club the club's own), setting it from the library
// or the camera, removing it, and a leader taking a member's picture away.
// The picture is made square and at most 1024 px as JPEG on the phone (HEIC
// never leaves it), PUT to the pre-signed link and confirmed; the worker
// then checks and resizes it, so the state is polled while it processes.
// Afterwards every cached view may show the person differently: the
// person queries are refetched.

import type { PictureRemovalReason } from "@clubadmin/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { File, UploadType } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

import { useSession } from "../state/session.tsx";
import { data, type Schemas } from "./queries.ts";

export type PictureState = Schemas["PictureState"];

/** The longest side sent to the server (the worker makes 512 px at most). */
const UPLOAD_SIDE = 1024;

export function usePictureState(personId: string, clubId: string | null = null) {
  const { api } = useSession();
  return useQuery({
    queryKey: ["picture", personId, clubId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/people/{personId}/picture", {
          params: { path: { personId }, query: clubId ? { clubId } : {} },
        }),
      ),
    // While the worker processes an upload: look again every few seconds.
    refetchInterval: (query) => {
      const status = query.state.data?.upload?.status;
      return status === "uploading" || status === "processing" ? 4000 : false;
    },
  });
}

/** After a change every view may show the person differently. */
function refetchPeople(queryClient: ReturnType<typeof useQueryClient>) {
  return queryClient.invalidateQueries();
}

/** A square JPEG of at most UPLOAD_SIDE px from what the picker returned. */
async function prepared(uri: string, width: number, height: number): Promise<File> {
  const context = ImageManipulator.manipulate(uri);
  const side = Math.min(width, height);
  if (width !== height && side > 0) {
    context.crop({
      originX: Math.round((width - side) / 2),
      originY: Math.round((height - side) / 2),
      width: side,
      height: side,
    });
  }
  if (side > UPLOAD_SIDE) context.resize({ width: UPLOAD_SIDE, height: UPLOAD_SIDE });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
  return new File(saved.uri);
}

export function useSetPicture(personId: string, clubId: string | null = null) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { uri: string; width: number; height: number }) => {
      const file = await prepared(input.uri, input.width, input.height);
      const started = data(
        await api.POST("/api/v1/people/{personId}/picture/uploads", {
          params: { path: { personId } },
          body: { contentType: "image/jpeg", size: file.size, ...(clubId ? { clubId } : {}) },
        }),
      );
      // The link is signed for exactly this content type and length. React
      // Native's fetch with a Blob body may send another content type
      // (Garage then refuses the signature), so the file is sent as it is
      // from disk with only the signed content type; the length is the file's.
      const put = await file
        .createUploadTask(started.uploadUrl, {
          httpMethod: "PUT",
          uploadType: UploadType.BINARY_CONTENT,
          headers: { "content-type": started.headers["content-type"] ?? "image/jpeg" },
          sessionType: "foreground",
        })
        .uploadAsync();
      if (put.status < 200 || put.status >= 300) throw new Error(`upload failed: ${put.status}`);
      await api.POST("/api/v1/people/{personId}/picture/uploads/{pictureId}/complete", {
        params: { path: { personId, pictureId: started.pictureId } },
      });
    },
    onSettled: () => refetchPeople(queryClient),
  });
}

export function useRemovePicture(personId: string, clubId: string | null = null) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.DELETE("/api/v1/people/{personId}/picture", {
        params: { path: { personId }, query: clubId ? { clubId } : {} },
      });
    },
    onSettled: () => refetchPeople(queryClient),
  });
}

/** A leader takes the picture away: in the club, or (groupId) as a leader of the person's group. */
export function useTakeAwayPicture(personId: string) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      via: { clubId: string } | { groupId: string };
      reason: PictureRemovalReason;
    }) => {
      if ("groupId" in input.via) {
        await api.POST("/api/v1/groups/{groupId}/members/{personId}/picture/remove", {
          params: { path: { groupId: input.via.groupId, personId } },
          body: { reason: input.reason },
        });
      } else {
        await api.POST("/api/v1/clubs/{clubId}/people/{personId}/picture/remove", {
          params: { path: { clubId: input.via.clubId, personId } },
          body: { reason: input.reason },
        });
      }
    },
    onSettled: () => refetchPeople(queryClient),
  });
}
