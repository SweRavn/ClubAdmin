// SPDX-License-Identifier: AGPL-3.0-only
import { appRoute } from "./push.ts";

const id = "0192f7a0-0000-7000-8000-000000000001";

describe("appRoute", () => {
  it("opens activities and events, the family page in settings, the inbox otherwise", () => {
    expect(appRoute(`/activities/${id}`)).toBe(`/activities/${id}`);
    // Also of attendance.absent and attendance.arrived (P3.33 A5): their subject is the activity.
    expect(appRoute(`/activities/${id}?from=push`)).toBe(`/activities/${id}`);
    expect(appRoute(`/events/${id}`)).toBe(`/events/${id}`);
    expect(appRoute("/me/family")).toBe("/settings/family");
    expect(appRoute("/me/sizes")).toBe("/settings/sizes");
    expect(appRoute(`/clubs/${id}/documents/${id}`)).toBe("/documents");
    expect(appRoute(`/clubs/${id}/announcements/${id}`)).toBe(`/announcements/${id}/${id}`);
    expect(appRoute(`/clubs/${id}/governing/${id}`)).toBe(`/governing/${id}/${id}`);
    expect(appRoute(`/clubs/${id}/members/exports`)).toBe("/notifications");
    expect(appRoute(`/activities/${id}/../../admin`)).toBe("/notifications");
    // Automations (P3.18): a message from the club and the club's automations.
    expect(appRoute(`/me/messages/${id}/${id}`)).toBe(`/messages/${id}/${id}`);
    expect(appRoute(`/me/platform-messages/${id}`)).toBe(`/platform-messages/${id}`);
    expect(appRoute(`/clubs/${id}/automations/${id}`)).toBe(`/clubs/${id}/automations/${id}`);
    expect(appRoute(`/clubs/${id}/automations`)).toBe(`/clubs/${id}/automations`);
    expect(appRoute(`/clubs/${id}/automations/x`)).toBe("/notifications");
  });
});
