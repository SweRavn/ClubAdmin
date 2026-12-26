// SPDX-License-Identifier: AGPL-3.0-only
// Real login through Zitadel's login pages: sign up, verify the email from
// Mailpit, land on the home page; duplicate email; MFA step-up with TOTP;
// logout; a demo persona with email and password (`pnpm dev:idp-sync`, P1.6b).

import { expect, type Page, test } from "@playwright/test";

import {
  createUser,
  enrolTotp,
  removeTotp,
  scanQrCode,
  totp,
  uniqueEmail,
  verificationCode,
  waitForMail,
} from "./helpers.ts";

const PASSWORD = "ett langt testlosen";
const email = uniqueEmail("emma");

test.describe.configure({ mode: "serial" });

async function signUp(page: Page, address: string): Promise<void> {
  await page.goto("/auth/login");
  await page.getByText("Skapa konto").click();
  // Zitadel's login UI v2 (infra/zitadel/login-image): name and email, the
  // method, then the password on its own page. Its fields are reset when the
  // page hydrates: fill them once the page is idle.
  await page.waitForURL("**/ui/v2/login/register**");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/^Förnamn/).fill("Emma");
  await page.getByLabel(/^Efternamn/).fill("Svensson");
  await page.getByLabel(/^E-postadress/).fill(address);
  await page.getByRole("radio", { name: /Lösenord/ }).click();
  await page.getByRole("button", { name: "Fortsätt" }).click();
  await page.waitForURL("**/register/password**");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/^Lösenord/).fill(PASSWORD);
  await page.getByLabel(/^Upprepa lösenordet/).fill(PASSWORD);
  await page.getByRole("button", { name: "Fortsätt" }).click();
}

/** Zitadel may offer to set up a second factor after login; skip it. */
async function skipMfaPrompt(page: Page): Promise<void> {
  const skip = page.getByRole("button", { name: "Hoppa över" });
  if (await skip.isVisible({ timeout: 3_000 }).catch(() => false)) await skip.click();
}

async function logIn(
  page: Page,
  address: string,
  otpSecret?: string,
  password = PASSWORD,
): Promise<void> {
  await page.goto("/auth/login?returnTo=%2Fme");
  await page.getByTestId("real-login").click();
  await page.waitForLoadState("networkidle");
  // Zitadel remembers accounts used in this browser and may offer them first.
  const other = page.getByText("Lägg till ett konto till");
  const emailField = page.getByLabel(/^E-postadress/);
  await expect(other.or(emailField)).toBeVisible();
  if (await other.isVisible()) {
    await other.click();
    await page.waitForLoadState("networkidle");
  }
  await emailField.fill(address);
  await page.getByRole("button", { name: "Fortsätt" }).click();
  await page.waitForURL("**/ui/v2/login/password**");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/^Lösenord/).fill(password);
  await page.getByRole("button", { name: "Fortsätt" }).click();
  if (otpSecret) {
    await page.waitForURL("**/ui/v2/login/otp/**");
    await page.waitForLoadState("networkidle");
    await page.getByLabel(/^Kod/).fill(totp(otpSecret));
    await page.getByRole("button", { name: "Fortsätt" }).click();
  } else {
    await skipMfaPrompt(page);
  }
  await page.waitForURL("**/me/profile");
}

test("sign up, verify the email in Mailpit, log in: the app knows the new person", async ({
  page,
  context,
}) => {
  const before = (await context.cookies()).find((c) => c.name === "__Host-session")?.value;
  await signUp(page, email);
  // EMAIL_VERIFICATION (compose.yml): the code before the login completes.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Bekräfta e-postadressen");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/^Kod/).fill(verificationCode(await waitForMail(email)));
  await page.getByRole("button", { name: "Fortsätt" }).click();
  await skipMfaPrompt(page);
  // Without a club: the home page with the onboarding placeholder.
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.getByTestId("onboarding")).toBeVisible();
  await page.goto("/me/profile");
  await expect(page.getByTestId("me-name")).toHaveText("Inloggad som Emma Svensson");
  await expect(page.getByTestId("me-mfa")).toHaveText(/utan tvåstegsverifiering/);

  // Session fixation: the session cookie is new after login; tokens never reach the browser.
  const cookies = await context.cookies();
  const session = cookies.find((c) => c.name === "__Host-session");
  expect(session?.value).toBeTruthy();
  expect(session?.value).not.toBe(before);
  expect(session).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
  // Our tokens stay on the server. (The login UI v2 keeps its own encrypted,
  // httpOnly session cookie on the auth domain.)
  const ours = cookies.filter((c) => !c.domain.startsWith("auth."));
  expect(JSON.stringify(ours)).not.toMatch(/eyJ[A-Za-z0-9_-]+\./);
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(storage).not.toMatch(/eyJ/);

  // The API knows the person through the BFF proxy (one account).
  const me: unknown = await page.evaluate(
    async () => (await fetch("/api/v1/me")).json() as Promise<unknown>,
  );
  expect(me).toMatchObject({
    person: { displayName: "Emma Svensson" },
    accountId: expect.any(String),
  });
});

test("signing up with the same email in other letter case is refused", async ({ page }) => {
  await signUp(page, email.toUpperCase());
  // The login UI v2 does not say why (it does not reveal that the address exists).
  await expect(page.getByText("Kunde inte skapa kontot")).toBeVisible();
});

test("an MFA-gated endpoint answers mfa_required, and works after enrolling TOTP", async ({
  page,
}) => {
  await logIn(page, email);
  const without = await page.evaluate(async () => {
    const res = await fetch("/api/v1/me/security");
    return { status: res.status, body: (await res.json()) as { detail?: string } };
  });
  expect(without).toMatchObject({ status: 403, body: { detail: "mfa_required" } });

  const secret = await enrolTotp(email);
  await page.getByTestId("logout").click();
  await logIn(page, email, secret);
  await expect(page.getByTestId("me-mfa")).toHaveText(/med tvåstegsverifiering/);
  const status = await page.evaluate(async () => (await fetch("/api/v1/me/security")).status);
  expect(status).toBe(200);

  // Logout clears the server-side session: replaying the old cookie does not work.
  const cookie = (await page.context().cookies()).find((c) => c.name === "__Host-session")!;
  await page.getByTestId("logout").click();
  await page.waitForURL((url) => !url.pathname.startsWith("/me"));
  await page.context().addCookies([cookie]);
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);
});

/** Logs in again from our page about the second factor: account, password, then the factor. */
async function logInAgain(page: Page, address: string): Promise<void> {
  await page.getByTestId("use-second-factor").click();
  await page.waitForURL("**/ui/v2/login/accounts**");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: address }).click();
  await page.waitForURL("**/ui/v2/login/password**");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/^Lösenord/).fill(PASSWORD);
  await page.getByRole("button", { name: "Fortsätt" }).click();
}

test("adds an authenticator app by scanning the QR code, and logs in with its codes", async ({
  page,
}) => {
  const address = uniqueEmail("totp");
  await createUser(address, PASSWORD);
  await logIn(page, address);
  await page.getByTestId("me-second-factor").click();
  await expect(page.getByTestId("second-factor-state")).toHaveText(/utan tvåstegsverifiering/);
  await page.getByTestId("add-second-factor").click();
  await page.waitForURL("**/ui/v2/login/mfa/set**");
  await page.waitForLoadState("networkidle");
  await page.getByText("Autentiseringsapp").click();
  await page.waitForURL("**/otp/time-based/set**");
  await page.waitForLoadState("networkidle");

  // What Google Authenticator and the others read. Several of them ignore the
  // algorithm, digits and period, so these must be the values they assume.
  const uri = new URL(await scanQrCode(page));
  expect(uri.protocol).toBe("otpauth:");
  expect(uri.host).toBe("totp");
  expect(uri.searchParams.get("algorithm") ?? "SHA1").toBe("SHA1");
  expect(uri.searchParams.get("digits") ?? "6").toBe("6");
  expect(uri.searchParams.get("period") ?? "30").toBe("30");
  expect(uri.searchParams.get("issuer")).toBe("Laganda");
  expect(decodeURIComponent(uri.pathname)).toBe(`/Laganda:${address}`);
  const secret = uri.searchParams.get("secret")!;
  // Base32 without padding, at least the 128 bits RFC 4226 asks for.
  expect(secret).toMatch(/^[A-Z2-7]{26,}$/);

  const code = page.getByLabel(/^Kod/);
  const next = page.getByRole("button", { name: "Fortsätt" });
  const wrong = () => (Number(totp(secret)) + 1).toString().padStart(6, "0").slice(-6);
  await code.fill(wrong());
  await next.click();
  await expect(page.getByText("Koden stämmer inte")).toBeVisible();
  await code.fill(totp(secret));
  await next.click();

  // Back on our page; it applies from the next login.
  await page.waitForURL("**/me/second-factor");
  await logInAgain(page, address);
  await page.waitForURL("**/ui/v2/login/otp/time-based**");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/^Kod/).fill(wrong());
  await page.getByRole("button", { name: "Fortsätt" }).click();
  await expect(page.getByText(/Koden stämmer inte/)).toBeVisible();
  // A phone whose clock is half a minute slow still works.
  await page.getByLabel(/^Kod/).fill(totp(secret, Date.now() - 30_000));
  await page.getByRole("button", { name: "Fortsätt" }).click();
  await page.waitForURL("**/me/profile");
  await expect(page.getByTestId("me-mfa")).toHaveText(/med tvåstegsverifiering/);

  // A lost phone: an administrator removes the app, and the password is enough
  // to log in and add a new one (docs/operations/second-factor.md).
  await removeTotp(address);
  await page.getByTestId("logout").click();
  await logIn(page, address);
  await expect(page.getByTestId("me-mfa")).toHaveText(/utan tvåstegsverifiering/);
});

test("adds a security key and logs in with it", async ({ page }) => {
  const address = uniqueEmail("key");
  await createUser(address, PASSWORD);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "usb",
      hasResidentKey: false,
      // Zitadel asks for a key with a PIN or a fingerprint.
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await logIn(page, address);
  await page.goto("/me/second-factor");
  await page.getByTestId("add-second-factor").click();
  await page.waitForURL("**/ui/v2/login/mfa/set**");
  await page.waitForLoadState("networkidle");
  await page.getByText("Säkerhetsnyckel").click();
  await page.waitForURL("**/u2f/set**");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Fortsätt" }).click();
  await page.waitForURL("**/ui/v2/login/signedin**");
  await page.getByRole("link", { name: "Fortsätt" }).click();
  await page.waitForURL("**/me/second-factor");
  // The key answers by itself; the page asks for it at once.
  await logInAgain(page, address);
  await page.waitForURL("**/me/profile", { timeout: 30_000 });
  await expect(page.getByTestId("me-mfa")).toHaveText(/med tvåstegsverifiering/);
});

test("Anna logs in with her email and the demo password (pnpm dev:idp-sync)", async ({ page }) => {
  await logIn(page, "anna.lindqvist@example.test", undefined, "demo-password-123");
  await expect(page.getByTestId("me-name")).toContainText("Anna Lindqvist");
});
