// SPDX-License-Identifier: AGPL-3.0-only
// An answer of a running update server, read as the app reads it
// (scripts/test-app-updates.sh, CI):
//   node check.ts <certificate> <platform> <channel> <runtime version> <headers> <body>
// The headers and the body are files, as curl writes them. Prints "none",
// "embedded" or "update <id> <files' hashes>"; fails if the app would refuse it.

import { readFileSync } from "node:fs";

import { receive, type TestApp } from "./client.ts";

const [certificate, platform, channel, runtimeVersion, headersFile, bodyFile] =
  process.argv.slice(2);
const lines = readFileSync(headersFile!, "utf8").trim().split(/\r?\n/);
const received = receive(
  {
    platform: platform as TestApp["platform"],
    channel: channel!,
    runtimeVersion: runtimeVersion!,
    certificatePem: readFileSync(certificate!, "utf8"),
  },
  {
    status: Number(lines[0]!.split(" ")[1]),
    headers: Object.fromEntries(
      lines.slice(1).map((line) => {
        const colon = line.indexOf(":");
        return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()];
      }),
    ),
    body: readFileSync(bodyFile!, "utf8"),
  },
);
if (received.kind === "update") {
  const { id, launchAsset, assets } = received.manifest;
  const files = [launchAsset, ...assets].map((file) => new URL(file.url).pathname.split("/").pop());
  console.log(["update", id, ...files].join(" "));
} else {
  console.log(received.kind);
}
