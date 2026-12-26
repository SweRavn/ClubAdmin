// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { mailDelivery } from "./mail.ts";

const SMTP_URL = "smtp://mail.test";

describe("mailDelivery", () => {
  it("sends to everyone on an ordinary installation", () => {
    const delivery = mailDelivery({ SMTP_URL, MAIL_ALLOWED_RECIPIENTS: [], TEST_SERVER: false });
    expect(delivery("anyone@example.test")).toBe("sent");
  });

  it("withholds from everyone but the listed on a test server", () => {
    const delivery = mailDelivery({
      SMTP_URL,
      MAIL_ALLOWED_RECIPIENTS: ["Tester@club.test", "@team.test"],
      TEST_SERVER: true,
    });
    expect(delivery("tester+anna@CLUB.test")).toBe("sent");
    expect(delivery("bo@team.test")).toBe("sent");
    expect(delivery("other@club.test")).toBe("withheld");
    expect(
      mailDelivery({ SMTP_URL, MAIL_ALLOWED_RECIPIENTS: [], TEST_SERVER: true })("a@b.test"),
    ).toBe("withheld");
  });

  it("is off without a mail server", () => {
    expect(mailDelivery({ MAIL_ALLOWED_RECIPIENTS: [], TEST_SERVER: false })("a@b.test")).toBe(
      "off",
    );
  });
});
