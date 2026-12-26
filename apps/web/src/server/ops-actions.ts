// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the operator console (P3.26 part B, ADR 0084). Each does
// one thing and sends the reason the operator typed; the API checks the
// capability, the second factor and, for the serious ones, a recent login.

import { isUuid, OPERATOR_CAPABILITIES, PLATFORM_MESSAGE_LOCALES } from "@laganda/shared";

import type { ApiCall, FormAction } from "./form-action.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const reason = (form: FormData) => text(form, "reason");

/** Both texts of an action on a club: for the operators, and for the club's managers. */
export const clubNote = (form: FormData) => ({
  reason: reason(form),
  explanation: text(form, "explanation"),
});

/** A call to `path` with both texts, when the form has the ID it needs. */
const onClub = (
  form: FormData,
  path: string,
  body: Record<string, unknown> = {},
  method: ApiCall["method"] = "POST",
): ApiCall | null => {
  const clubId = id(form, "clubId");
  return clubId
    ? {
        path: `/api/v1/${path.replace(":clubId", clubId)}`,
        method,
        body: { ...body, ...clubNote(form) },
      }
    : null;
};
const clubPage = (form: FormData, done: string) =>
  `/ops/clubs/${text(form, "clubId")}?done=${done}`;

const capabilities = (form: FormData) =>
  form
    .getAll("capabilities")
    .filter((c) => (OPERATOR_CAPABILITIES as readonly unknown[]).includes(c));

const failedJobs = (form: FormData) => ({
  task: text(form, "task"),
  event: text(form, "event") || null,
  cause: text(form, "cause"),
  reason: reason(form),
});

/** A draft: a language with neither title nor text is left out. */
const message = (form: FormData) => ({
  kind: text(form, "kind"),
  audience: text(form, "audience"),
  allClubs: text(form, "clubs") !== "chosen",
  texts: Object.fromEntries(
    PLATFORM_MESSAGE_LOCALES.flatMap((l) => {
      const written = { title: text(form, `title.${l}`), body: text(form, `body.${l}`) };
      return written.title || written.body ? [[l, written] as const] : [];
    }),
  ),
});
const onMessage = (
  form: FormData,
  path: string,
  method: ApiCall["method"],
  body?: unknown,
): ApiCall | null => {
  const messageId = id(form, "messageId");
  return messageId
    ? { path: `/api/v1/ops/platform-messages/${messageId}${path}`, method, body }
    : null;
};
const messagePage = (form: FormData, done: string) =>
  `/ops/messages/${text(form, "messageId")}?done=${done}`;
/** What the button said: the version, and how many it goes to. */
const confirmed = (form: FormData) => ({
  version: Number(text(form, "version")),
  clubs: Number(text(form, "clubs")),
  people: Number(text(form, "people")),
  concernsMembers: text(form, "concernsMembers") === "on",
  reason: reason(form),
});

/** An operator's action on a support case, and back to it. */
const onCase = (
  path: string,
  done: string,
  body: (form: FormData) => Record<string, unknown>,
): FormAction => ({
  call: (form) => {
    const caseId = id(form, "caseId");
    return caseId
      ? { path: `/api/v1/ops/support/cases/${caseId}/${path}`, method: "POST", body: body(form) }
      : null;
  },
  done: (form) => `/ops/support/${text(form, "caseId")}?done=${done}`,
});

export const OPS_ACTIONS: Record<string, FormAction> = {
  // Support cases (part D).
  "ops-support-take": onCase("take", "taken", clubNote),
  "ops-support-answer": onCase("messages", "answered", (form) => ({
    body: text(form, "body"),
    ...clubNote(form),
  })),
  "ops-support-note": onCase("notes", "noted", (form) => ({ body: text(form, "body") })),
  "ops-support-close": onCase("close", "closed", clubNote),
  "ops-suspension-confirm": {
    call: (form) => {
      const suspensionId = id(form, "suspensionId");
      return suspensionId
        ? onClub(form, `ops/clubs/:clubId/administrator-suspensions/${suspensionId}/confirm`)
        : null;
    },
    done: () => "/ops/suspensions?done=1",
  },
  "ops-club-request": {
    call: (form) => {
      const requestId = id(form, "requestId");
      return requestId
        ? {
            path: `/api/v1/ops/club-creation-requests/${requestId}/decision`,
            method: "POST",
            body: {
              decision: text(form, "decision"),
              reason: reason(form),
              message: text(form, "message"),
            },
          }
        : null;
    },
    done: () => "/ops/creation-requests?decided=1",
  },
  "ops-club-access": {
    call: (form) =>
      onClub(form, "clubs/:clubId/access-state", { accessState: text(form, "accessState") }, "PUT"),
    done: (form) => clubPage(form, "access"),
  },
  "ops-club-manager": {
    call: (form) =>
      onClub(form, "ops/clubs/:clubId/manager-invitations", { email: text(form, "email") }),
    done: (form) => clubPage(form, "invited"),
  },
  "ops-club-manager-resend": {
    call: (form) => {
      const invitationId = id(form, "invitationId");
      return invitationId
        ? onClub(form, `ops/clubs/:clubId/manager-invitations/${invitationId}/resend`)
        : null;
    },
    done: (form) => clubPage(form, "resent"),
  },
  "ops-club-grace": {
    call: (form) => onClub(form, "ops/clubs/:clubId/administrators/grace-extension"),
    done: (form) => clubPage(form, "grace"),
  },
  "ops-sessions-end": {
    call: (form) => ({
      path: "/api/v1/ops/sessions/end",
      method: "POST",
      body: { email: text(form, "email"), reason: reason(form) },
    }),
    done: () => "/ops/sessions?ended=1",
  },
  "ops-jobs": {
    // Two buttons in one form: run again, or drop.
    call: (form) => ({
      path: `/api/v1/ops/jobs/${text(form, "do") === "drop" ? "drop" : "retry"}`,
      method: "POST",
      body: failedJobs(form),
    }),
    done: (form) => `/ops/jobs?done=${text(form, "do") === "drop" ? "dropped" : "retried"}`,
  },
  "ops-messages-retry": {
    call: (form) => ({
      path: "/api/v1/ops/messages/retry",
      method: "POST",
      body: { channel: text(form, "channel"), code: text(form, "code"), reason: reason(form) },
    }),
    done: () => "/ops/jobs?done=sent",
  },
  "ops-applet-pause": {
    call: (form) => {
      const appletId = id(form, "appletId");
      return appletId
        ? {
            path: `/api/v1/ops/applet-reviews/${appletId}/decision`,
            method: "POST",
            body: {
              decision: text(form, "decision") === "unblock" ? "unblock" : "block",
              note: reason(form),
            },
          }
        : null;
    },
    done: () => "/ops/applets?saved=1",
  },
  "ops-operator-appoint": {
    call: (form) => {
      const volunteer = text(form, "volunteer") === "on";
      return {
        path: "/api/v1/ops/operators",
        method: "POST",
        body: {
          email: text(form, "email"),
          label: text(form, "label"),
          volunteer,
          agreementSignedOn: volunteer ? text(form, "agreementSignedOn") || null : null,
          capabilities: volunteer ? ["support"] : capabilities(form),
          reason: reason(form),
        },
      };
    },
    done: () => "/ops/operators?added=1",
  },
  "ops-operator-capabilities": {
    call: (form) => {
      const operatorId = id(form, "operatorId");
      return operatorId
        ? {
            path: `/api/v1/ops/operators/${operatorId}/capabilities`,
            method: "PUT",
            body: { capabilities: capabilities(form), reason: reason(form) },
          }
        : null;
    },
    done: () => "/ops/operators?saved=1",
  },
  "ops-operator-end": {
    call: (form) => {
      const operatorId = id(form, "operatorId");
      return operatorId
        ? {
            path: `/api/v1/ops/operators/${operatorId}/end`,
            method: "POST",
            body: { reason: reason(form) },
          }
        : null;
    },
    done: () => "/ops/operators?ended=1",
  },
  // Who may switch the app to the test server (S.4).
  "ops-test-user-add": {
    call: (form) => ({
      path: "/api/v1/ops/test-users",
      method: "POST",
      body: { email: text(form, "email"), label: text(form, "label"), reason: reason(form) },
    }),
    done: () => "/ops/test-users?added=1",
  },
  "ops-test-user-end": {
    call: (form) => {
      const testUserId = id(form, "testUserId");
      return testUserId
        ? {
            path: `/api/v1/ops/test-users/${testUserId}/end`,
            method: "POST",
            body: { reason: reason(form) },
          }
        : null;
    },
    done: () => "/ops/test-users?ended=1",
  },
  // Messages to the clubs (part C).
  "ops-message-create": {
    call: (form) => ({
      path: "/api/v1/ops/platform-messages",
      method: "POST",
      body: message(form),
    }),
    done: (_form, result) => {
      const created = (result as { id?: unknown } | null)?.id;
      return typeof created === "string" && isUuid(created)
        ? `/ops/messages/${created}?done=saved`
        : "/ops/messages";
    },
  },
  "ops-message-save": {
    call: (form) => onMessage(form, "", "PUT", message(form)),
    done: (form) => messagePage(form, "saved"),
  },
  "ops-message-clubs": {
    // One button per club: it is added or taken out.
    call: (form) => {
      const remove = text(form, "remove");
      const clubIds = [...text(form, "clubIds").split(","), text(form, "add")].filter(
        (c) => isUuid(c) && c !== remove,
      );
      return onMessage(form, "/clubs", "PUT", { clubIds: [...new Set(clubIds)] });
    },
    done: (form) => messagePage(form, "clubs"),
  },
  "ops-message-send": {
    call: (form) => onMessage(form, "/send", "POST", confirmed(form)),
    done: (form, result) => {
      const waits = (result as { status?: unknown } | null)?.status === "awaiting_approval";
      return messagePage(form, waits ? "awaiting_approval" : "sending");
    },
  },
  "ops-message-approve": {
    call: (form) => onMessage(form, "/approve", "POST", confirmed(form)),
    done: (form) => messagePage(form, "sending"),
  },
  "ops-message-delete": {
    call: (form) => onMessage(form, "", "DELETE"),
    done: () => "/ops/messages?deleted=1",
  },
};
