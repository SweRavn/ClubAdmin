// SPDX-License-Identifier: AGPL-3.0-only
// Adds our languages to Zitadel's login UI v2 source (infra/zitadel/login-image/Dockerfile):
// copies locales/<lang>.json into apps/login/locales and lists the languages
// in apps/login/src/lib/i18n.ts. Also shows our breached-password check's
// refusal (ADR 0005), which upstream replaces with a general error, and says so
// when the code of a new authenticator app is wrong. Fails if upstream's files
// no longer look as expected, so a new Zitadel version is checked rather than
// built wrongly.
// ${PRODUCT_NAME} in our texts becomes the product's name (ADR 0071).
//   PRODUCT_NAME=Laganda node patch.mjs <zitadel source directory>
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const NAMES = { sv: "Svenska", nb: "Norsk bokmål" };

const src = process.argv[2];
if (!src) throw new Error("usage: node patch.mjs <zitadel source directory>");
const here = dirname(fileURLToPath(import.meta.url));
const login = join(src, "apps/login");
const product = process.env.PRODUCT_NAME;
if (!product) throw new Error("PRODUCT_NAME is not set");

const keys = (o, p = "") =>
  Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`],
  );
// --- The breached-password check's refusal ---------------------------------------------
/** Replaces the one occurrence of `from`; anything else means upstream has changed. */
const replaceOnce = (file, from, to) => {
  const text = readFileSync(file, "utf8");
  if (text.split(from).length !== 2) throw new Error(`${file}: expected once: ${from}`);
  writeFileSync(
    file,
    text.replace(from, () => to),
  );
};
// Starts the message our API forwards through Zitadel (Actions v2):
// PASSWORD_BREACHED in packages/shared/src/domain/password-check.ts.
const refused = `String((error as Error)?.message).includes("password_breached")`;
const serverActions = join(login, "src/lib/actions");
replaceOnce(
  join(serverActions, "register.ts"),
  `  }).catch((error) => {
    logger.error("Failed to create user", { error });
    return null;
  });

  if (!addResponse) {`,
  `  }).catch((error) => {
    if (${refused}) return "breached" as const;
    logger.error("Failed to create user", { error });
    return null;
  });

  if (addResponse === "breached") {
    return { error: t("errors.breachedPassword") };
  }

  if (!addResponse) {`,
);
// Password reset with the user's ID (the emailed link). With only a login name
// (the code typed in) upstream answers every failure alike, so that nobody
// learns whether an address has an account: couldNotSetPassword, whose text
// therefore names both reasons (below).
replaceOnce(
  join(serverActions, "password.ts"),
  `    return setUserPassword({ serviceConfig, userId, password: command.password, code: command.code });`,
  `    return setUserPassword({ serviceConfig, userId, password: command.password, code: command.code }).catch((error) => {
      if (${refused}) return { error: t("errors.breachedPassword") };
      throw error;
    });`,
);
// Password change (the current password; only when the password must be changed).
replaceOnce(
  join(serverActions, "password.ts"),
  `    await setPassword({ serviceConfig, payload });
  } catch (error) {`,
  `    await setPassword({ serviceConfig, payload });
  } catch (error) {
    if (${refused}) return { error: t("errors.breachedPassword") };`,
);

// --- The typeface: Figtree, as in the rest of the product -------------------------------
const pages = join(login, "src/app/(login)");
copyFileSync(join(here, "fonts/figtree-latin-wght-normal.woff2"), join(pages, "figtree.woff2"));
replaceOnce(
  join(pages, "layout.tsx"),
  `import { Lato } from "next/font/google";`,
  `import localFont from "next/font/local";`,
);
replaceOnce(
  join(pages, "layout.tsx"),
  `const lato = Lato({
  weight: ["400", "700", "900"],
  subsets: ["latin"],
});`,
  `const lato = localFont({ src: "./figtree.woff2", weight: "300 900" });`,
);

// --- A wrong code when adding an authenticator app -------------------------------------
// Upstream throws in the server action: in production the page then shows a
// technical error, and an enrolment that was refused looked like it worked.
replaceOnce(
  join(serverActions, "verify.ts"),
  `      return verifyTOTPRegistration({ serviceConfig, code, userId: session.factors.user.id });`,
  `      const t = await getTranslations("otp");
      return verifyTOTPRegistration({ serviceConfig, code, userId: session.factors.user.id }).catch(() => ({
        error: t("errors.couldNotVerifyCode"),
      }));`,
);
replaceOnce(
  join(login, "src/components/totp-register.tsx"),
  `    return runAction(() => verifyTOTP(values.code, loginName, organization))
      .then(async () => {`,
  `    setError("");
    return runAction(() => verifyTOTP(values.code, loginName, organization))
      .then(async (verified) => {
        if (verified && "error" in verified && verified.error) {
          setError(String(verified.error));
          return;
        }`,
);

// --- English texts of the changes above ------------------------------------------------
const englishFile = join(login, "locales/en.json");
const englishTexts = JSON.parse(readFileSync(englishFile, "utf8"));
for (const section of ["register", "password"]) {
  if (!englishTexts[section]?.errors) throw new Error(`en.json: no ${section}.errors`);
  englishTexts[section].errors.breachedPassword =
    "This password has appeared in a known data breach. Choose another password.";
}
if (!englishTexts.password.set?.errors?.couldNotSetPassword) {
  throw new Error("en.json: no password.set.errors");
}
englishTexts.password.set.errors.couldNotSetPassword =
  "The password could not be saved. Check the code or choose another password. A password that has appeared in a known data breach is not accepted.";
if (!englishTexts.otp?.errors?.couldNotVerifyCode) throw new Error("en.json: no otp.errors");
englishTexts.otp.errors.couldNotVerifyCode =
  "The code is not right. Wait for the next code in the app and try again. If that does not help, let the phone set its clock automatically.";
writeFileSync(englishFile, `${JSON.stringify(englishTexts, null, 2)}\n`);

// --- Languages -----------------------------------------------------------------------
const english = new Set(keys(JSON.parse(readFileSync(englishFile, "utf8"))));

const languages = [];
for (const file of readdirSync(join(here, "locales"))) {
  const lang = file.replace(/\.json$/, "");
  if (!(lang in NAMES)) throw new Error(`no language name for ${lang}`);
  const ours = new Set(keys(JSON.parse(readFileSync(join(here, "locales", file), "utf8"))));
  // The same messages as upstream's English: none missing, none it no longer has.
  const missing = [...english].filter((k) => !ours.has(k));
  const extra = [...ours].filter((k) => !english.has(k));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `${file}: missing ${missing.join(", ") || "-"}; unknown ${extra.join(", ") || "-"}`,
    );
  }
  const texts = readFileSync(join(here, "locales", file), "utf8");
  writeFileSync(
    join(login, "locales", file),
    texts.replaceAll("${PRODUCT_NAME}", () => product),
  );
  languages.push(lang);
}

const i18n = join(login, "src/lib/i18n.ts");
const anchor = `  {\n    name: "English",\n    code: "en",\n  },\n`;
const source = readFileSync(i18n, "utf8");
if (!source.includes(anchor)) throw new Error("apps/login/src/lib/i18n.ts: LANGS has changed");
const added = languages
  .map((lang) => `  {\n    name: ${JSON.stringify(NAMES[lang])},\n    code: "${lang}",\n  },\n`)
  .join("");
writeFileSync(i18n, source.replace(anchor, anchor + added));
console.log(`login UI v2: added ${languages.join(", ")}`);
