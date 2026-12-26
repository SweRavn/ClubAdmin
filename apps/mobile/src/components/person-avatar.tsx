// SPDX-License-Identifier: AGPL-3.0-only
// A person's picture, or the generated avatar (P3.3, ADR 0061): the picture
// the API put on the PersonSummary (only where the viewer may see it),
// otherwise initials on a colour from the person's ID (avatarFor, shared
// with the web). Cached on disk by the picture's ID (its links change every
// day, the image only with a new ID), so a list shows pictures at once from
// the cache. A link that fails (an image deleted since the list was loaded)
// falls back to the avatar. Decorative: the name is always next to it.

import { avatarFor, type Exactly, type PersonSummary } from "@laganda/shared";
import { Image } from "expo-image";
import { useState } from "react";
import { View } from "react-native";

import { Text } from "./text.tsx";

/** Sizes in points: list rows, headers, the profile. */
const SIZES = { xs: 24, sm: 32, md: 44, lg: 96 } as const;
export type PersonAvatarSize = keyof typeof SIZES;

export function PersonAvatar<P extends PersonSummary>({
  person,
  size = "sm",
}: {
  person: Exactly<PersonSummary, P>;
  size?: PersonAvatarSize;
}) {
  const px = SIZES[size];
  const picture = person.picture;
  const [failed, setFailed] = useState<string | null>(null);
  if (picture && failed !== picture.id) {
    // 64 px for list sizes, 192 for the profile (high-density screens).
    const uri = px <= 44 ? picture.medium : picture.large;
    return (
      <Image
        source={{ uri, cacheKey: `picture:${picture.id}:${px <= 44 ? "m" : "l"}` }}
        recyclingKey={picture.id}
        cachePolicy="disk"
        contentFit="cover"
        transition={0}
        onError={() => setFailed(picture.id)}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={{ width: px, height: px, borderRadius: px / 2 }}
        testID={`avatar-picture-${picture.id}`}
      />
    );
  }
  const avatar = avatarFor(person);
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{
        width: px,
        height: px,
        borderRadius: px / 2,
        backgroundColor: avatar.background,
        alignItems: "center",
        justifyContent: "center",
      }}
      testID={`avatar-generated-${person.id}`}
    >
      <Text
        style={{ color: avatar.foreground, fontSize: Math.round(px * 0.4), fontWeight: "600" }}
        allowFontScaling={false}
      >
        {avatar.initials}
      </Text>
    </View>
  );
}
