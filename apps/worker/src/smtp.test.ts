// SPDX-License-Identifier: AGPL-3.0-only
import type { AddressInfo } from "node:net";
import { createServer, type Server } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { workerConfigSchema } from "./config.ts";
import { MailError, mailError, observedMailProvider, smtpMailProvider } from "./smtp.ts";
import { cleanReply, placeholderSender, testMail } from "./test-mail.ts";

const TO = "nora@example.test";
let server: Server | undefined;

/** A mail server that answers each command with 250, or as `replies` says. */
async function mailServer(replies: Record<string, string> = {}): Promise<string> {
  const reply = (command: string, usual: string) => `${replies[command] ?? usual}\r\n`;
  server = createServer((socket) => {
    let data = false;
    socket.on("error", () => undefined);
    socket.write(reply("CONNECT", "220 mail.test ESMTP"));
    socket.on("data", (chunk) => {
      for (const line of chunk.toString().split("\r\n").filter(Boolean)) {
        if (data) {
          if (line === ".") {
            data = false;
            socket.write(reply("MESSAGE", "250 queued"));
          }
          continue;
        }
        const command = line.split(/[ :]/)[0]!.toUpperCase();
        if (command === "EHLO") socket.write("250-mail.test\r\n250 AUTH PLAIN\r\n");
        else if (command === "AUTH") socket.write(reply("AUTH", "235 ok"));
        else if (command === "DATA") {
          data = true;
          socket.write("354 go on\r\n");
        } else if (command === "QUIT") socket.end("221 bye\r\n");
        else socket.write(reply(command, "250 ok"));
      }
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return `127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(() => {
  server?.close();
  server = undefined;
});

const message = { to: TO, subject: "s", text: "t", messageId: "m1" };
const sendTo = (url: string) =>
  smtpMailProvider({ url, from: "club@mail.test" })
    .send(message)
    .then(
      () => null,
      (error: unknown) => error as MailError,
    );

describe("a failed email", () => {
  it.each([
    ["AUTH", "535 5.7.8 no such user", "login", 535],
    ["MAIL", "550 5.7.1 <club@mail.test> not verified", "sender_refused", 550],
    ["RCPT", `550 5.1.1 <${TO}> unknown`, "recipient_refused", 550],
    ["MESSAGE", `554 spam from ${TO}`, "message_refused", 554],
  ])("at %s has a code and never the address", async (command, reply, failure, code) => {
    const host = await mailServer({ [command]: reply });
    const error = await sendTo(`smtp://user:secret@${host}`);
    expect(error).toBeInstanceOf(MailError);
    expect([error!.failure, error!.responseCode]).toEqual([failure, code]);
    // The error is stored with the job and logged.
    expect(`${error!.message} ${error!.stack}`).not.toMatch(/example\.test|mail\.test|secret/);
  });

  it("says when nothing answers", async () => {
    const host = await mailServer();
    await new Promise((resolve) => server!.close(resolve));
    expect((await sendTo(`smtp://${host}`))!.failure).toBe("refused");
    expect(mailError({ code: "ETIMEDOUT" }).failure).toBe("timeout");
    expect(mailError({ code: "EDNS" }).failure).toBe("dns");
    expect(mailError({ code: "ESOCKET", cause: { code: "CERT_HAS_EXPIRED" } }).failure).toBe("tls");
    expect(mailError("odd").failure).toBe("other");
  });

  it("is logged with its reason and thrown on, so that the job tries again", async () => {
    const lines: unknown[] = [];
    const provider = observedMailProvider(
      { send: () => Promise.reject(new MailError("login", 535)) },
      { warn: (fields) => lines.push(fields) },
    );
    await expect(provider.send(message)).rejects.toThrow("email not sent: login (SMTP 535)");
    expect(lines).toEqual([{ messageId: "m1", reason: "login", responseCode: 535 }]);
  });
});

describe("the test email (scripts/test-mail.sh)", () => {
  const config = (settings: Record<string, unknown>) =>
    workerConfigSchema.parse({
      NODE_ENV: "test",
      DATABASE_URL: "postgres://unused",
      NOTIFICATION_TOKEN_KEY: "x".repeat(32),
      MAIL_FROM_ADDRESS: "club@mail.test",
      ...settings,
    });

  it("is sent", async () => {
    const host = await mailServer();
    const result = await testMail(config({ SMTP_URL: `smtp://user:s3cret@${host}` }), TO);
    expect(result.ok).toBe(true);
    expect(result.lines.join("\n")).toMatch(/Connect and log in: ok\nSend: the mail server took/);
    expect(result.lines.join("\n")).not.toMatch(/s3cret|nora/);
  });

  it("says what went wrong without the login or the address", async () => {
    const host = await mailServer({ AUTH: "535 user someone@login.test / s3cret refused" });
    const url = `smtp://someone%40login.test:s3cret@${host}`;
    const result = await testMail(config({ SMTP_URL: url }), TO);
    const text = result.lines.join("\n");
    expect(result.ok).toBe(false);
    expect(text).toContain("Connect and log in: FAILED (login, SMTP 535)");
    expect(text).toContain("The server said: 535 user *** / *** refused");
    expect(text).not.toMatch(/s3cret|someone|nora/);
  });

  it("gives the mail server's words when it refuses the sender, without addresses", async () => {
    const host = await mailServer({ MAIL: "550 5.7.1 <club@mail.test> domain is not verified" });
    const result = await testMail(config({ SMTP_URL: `smtp://${host}` }), TO);
    const text = result.lines.join("\n");
    expect(result.ok).toBe(false);
    expect(text).toContain("Send: FAILED (sender_refused, SMTP 550)");
    expect(text).toMatch(/The server said: 550 5\.7\.1 <\*\*\*> domain is not verified/);
  });

  it("stops at a placeholder sender when the mail server is a real one", async () => {
    const result = await testMail(config({ SMTP_URL: "smtp://smtp.mail-host.se:587" }), TO);
    expect(result.ok).toBe(false);
    expect(result.lines.join("\n")).toMatch(/MAIL_FROM_ADDRESS in \.env is still the placeholder/);
    expect(placeholderSender("a@club.example", "smtp.mail-host.se")).toBe(true);
    expect(placeholderSender("Club <a@x.invalid>", "smtp.mail-host.se")).toBe(true);
    expect(placeholderSender("a@localhost", "smtp.mail-host.se")).toBe(true);
    expect(placeholderSender("a@club.se", "smtp.mail-host.se")).toBe(false);
    expect(placeholderSender("a@latest", "smtp.mail-host.se")).toBe(false);
    expect(placeholderSender("a@club.test", "mailpit")).toBe(false);
    expect(placeholderSender("a@club.test", "127.0.0.1")).toBe(false);
  });

  it("names a test server's list, and a missing mail server", async () => {
    const withheld = await testMail(
      config({
        SMTP_URL: "smtp://127.0.0.1:1",
        TEST_SERVER: "true",
        MAIL_ALLOWED_RECIPIENTS: "a@b.se",
      }),
      TO,
    );
    expect(withheld.ok).toBe(false);
    expect(withheld.lines.join("\n")).toMatch(/Not sent: this is a test server/);
    expect((await testMail(config({}), TO)).lines[0]).toMatch(/SMTP_URL is not set/);
  });

  it("cleans a server's reply", () => {
    expect(cleanReply("550 <a@b.se> pw x", ["pw", "hush"])).toBe("550 <***> pw x");
  });
});
