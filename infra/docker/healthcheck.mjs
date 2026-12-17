// SPDX-License-Identifier: AGPL-3.0-only
// Health check of the app images (Dockerfile HEALTHCHECK); the images have
// no curl or wget.
//   node healthcheck.mjs <url>     healthy when the URL answers 2xx (or 3xx)
//   node healthcheck.mjs --database healthy when DATABASE_URL's host accepts
//                                   TCP connections (the worker serves no HTTP)
// Prints nothing but the status: never a URL with credentials.

import { connect } from "node:net";

const target = process.argv[2];
const timeoutMs = 4000;

function checkDatabase() {
  const url = new URL(process.env.DATABASE_URL ?? "postgresql://127.0.0.1:5432");
  const socket = connect({ host: url.hostname, port: Number(url.port || 5432) });
  socket.setTimeout(timeoutMs);
  socket.on("connect", () => {
    socket.end();
    process.exit(0);
  });
  socket.on("timeout", () => {
    console.error("database: timeout");
    process.exit(1);
  });
  socket.on("error", (error) => {
    console.error(`database: ${error.code ?? "error"}`);
    process.exit(1);
  });
}

async function checkUrl(url) {
  try {
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    if (res.status >= 200 && res.status < 400) process.exit(0);
    console.error(`status ${res.status}`);
  } catch (error) {
    console.error(error?.cause?.code ?? error?.name ?? "error");
  }
  process.exit(1);
}

if (target === "--database") checkDatabase();
else if (target) await checkUrl(target);
else {
  console.error("usage: healthcheck.mjs <url> | --database");
  process.exit(2);
}
