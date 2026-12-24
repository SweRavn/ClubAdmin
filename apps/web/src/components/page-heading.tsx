// SPDX-License-Identifier: AGPL-3.0-only
// A page's heading with its "?" (P3.14). Every page declares its topic
// (packages/help/src/topics.ts); src/help-topics.test.ts fails for a page
// without one. While the topic waits for its text there is no "?".
import { hasHelp, type HelpTopicId } from "@laganda/help";
import type { ComponentPropsWithoutRef } from "react";

import { HelpButton } from "./help-button.tsx";

export function PageHeading({
  helpTopic,
  className = "text-2xl font-semibold",
  children,
  ...rest
}: ComponentPropsWithoutRef<"h1"> & { helpTopic: HelpTopicId }) {
  const heading = (
    <h1 className={`min-w-0 ${className}`} {...rest}>
      {children}
    </h1>
  );
  if (!hasHelp(helpTopic)) return heading;
  return (
    <div className="flex items-center gap-1">
      {heading}
      <HelpButton topic={helpTopic} />
    </div>
  );
}
