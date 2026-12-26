// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// A form sent before the page's scripts have started (a slow phone, a slow
// connection). The browser would post it and load the page again, and what
// was typed in the page's other forms would be gone. This small script is in
// the HTML itself: it holds such a send until the form's own code
// (EnhancedForm) is there and sends it in place. If that code never comes,
// the form is posted as without JavaScript. The script is only written into
// the server's HTML: React in the browser never makes it (Trusted Types would
// refuse that). It also brings the current tab into view in a row of tabs
// that is wider than a phone (links.css), and opens the folds around a field
// that is not right, so that the browser can say so there.

import { useServerInsertedHTML } from "next/navigation";
import { useRef } from "react";

/** How long after the page has loaded the scripts may take to start. */
const START_MS = 5000;
/** The longest a send is held, also when the page never finishes loading. */
const HOLD_MS = 15_000;

/** `form.dataset.ready` is set by EnhancedForm; `lagandaHeld` is taken over there. */
const SCRIPT = `(function () {
  var held = (window.lagandaHeld = new Map());
  var late = false;
  function post(form) {
    if (!held.has(form)) return;
    var submitter = held.get(form);
    held.delete(form);
    form.dataset.ready = "plain";
    form.requestSubmit(submitter && submitter.isConnected ? submitter : null);
  }
  function giveUp() {
    late = true;
    Array.from(held.keys()).forEach(post);
  }
  addEventListener("submit", function (event) {
    var form = event.target;
    if (late || !form.dataset || form.dataset.enhanced !== "true" || form.dataset.ready) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    held.set(form, event.submitter);
    setTimeout(post, ${HOLD_MS}, form);
  }, true);
  addEventListener("invalid", function (event) {
    var fold = event.target;
    while ((fold = fold.parentElement && fold.parentElement.closest("details"))) fold.open = true;
  }, true);
  addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll(".tabs [aria-current], .sidescroll [aria-current]").forEach(function (a) {
      (a.offsetParent || a).scrollLeft = a.offsetLeft - 80;
    });
  });
  addEventListener("load", function () { setTimeout(giveUp, ${START_MS}); });
})();`;

export function EarlySubmits({ nonce }: { nonce: string | undefined }) {
  const written = useRef(false);
  useServerInsertedHTML(() => {
    // Asked again for every part of the page that is sent.
    if (written.current) return null;
    written.current = true;
    return <script nonce={nonce} dangerouslySetInnerHTML={{ __html: SCRIPT }} />;
  });
  return null;
}
