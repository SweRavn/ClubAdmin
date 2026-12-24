// SPDX-License-Identifier: AGPL-3.0-only
// Signs a payload as Zitadel's Actions v2 does (platform/zitadel/signature.ts).

import { createHmac } from "node:crypto";

export const zitadelSignature = (
  body: string,
  key: string,
  timestamp = Math.floor(Date.now() / 1000),
) => `t=${timestamp},v1=${createHmac("sha256", key).update(`${timestamp}.${body}`).digest("hex")}`;
