// SPDX-License-Identifier: AGPL-3.0-only
import { metrics } from "@opentelemetry/api";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import { afterAll, beforeAll, expect, it } from "vitest";

import { countAuditEvent, countRefusal } from "./security-metrics.ts";

const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 60_000 });

beforeAll(() => {
  metrics.setGlobalMeterProvider(new MeterProvider({ readers: [reader] }));
});
afterAll(() => {
  metrics.disable();
});

it("counts audit events by action and refusals by reason, with no other attribute", async () => {
  countAuditEvent("members.exported");
  countAuditEvent("members.exported", 2);
  countRefusal("row-security");
  await reader.forceFlush();
  const points = Object.fromEntries(
    (exporter.getMetrics().at(-1)?.scopeMetrics ?? [])
      .flatMap((scope) => scope.metrics)
      .map((metric) => [
        metric.descriptor.name,
        metric.dataPoints.map((point) => [point.attributes, point.value]),
      ]),
  );
  expect(points).toEqual({
    "laganda.audit.events": [[{ action: "members.exported" }, 3]],
    "laganda.refusals": [[{ problem: "row-security" }, 1]],
  });
});
