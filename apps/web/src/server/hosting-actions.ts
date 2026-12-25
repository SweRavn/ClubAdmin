// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the hosting organisation's page (operators). The footer's
// kept copy is forgotten, so the next page shows the change.
import { UpdateHostingOrganizationSchema } from "@laganda/shared";

import type { FormAction } from "./form-action.ts";
import { forgetHosting } from "./installation.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

export const HOSTING_ACTIONS: Record<string, FormAction> = {
  "ops-hosting-save": {
    call: (form) => {
      const input = {
        name: text(form, "name"),
        url: text(form, "url"),
        // A browser sends line breaks as two characters.
        texts: Object.fromEntries(
          ["sv", "en", "nb"].map((l) => [l, text(form, `text.${l}`).replaceAll("\r\n", "\n")]),
        ),
      };
      const parsed = UpdateHostingOrganizationSchema.safeParse(input);
      if (!parsed.success) {
        const url = parsed.error.issues.some((i) => i.path[0] === "url");
        return url
          ? { invalid: "hosting_url_invalid", fields: { url: "invalid" } }
          : { invalid: "invalid_input", fields: {} };
      }
      return { path: "/api/v1/ops/hosting", method: "PUT", body: parsed.data };
    },
    done: () => {
      forgetHosting();
      return "/ops/hosting?saved=1";
    },
  },
  "ops-hosting-logo-remove": {
    call: () => ({ path: "/api/v1/ops/hosting/logo", method: "DELETE" }),
    done: () => {
      forgetHosting();
      return "/ops/hosting?removed=1";
    },
  },
};
