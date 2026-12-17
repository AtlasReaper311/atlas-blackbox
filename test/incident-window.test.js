import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  INCIDENT_KINDS,
  INCIDENT_WINDOW_SCHEMA,
  classifyTrigger,
  describeIncidentWindow,
} from "../src/window.js";

const silentCore = JSON.parse(
  readFileSync(new URL("./fixtures/inc-20261217-002137.json", import.meta.url), "utf8"),
);

function onlineTelemetry() {
  return {
    fetched_ok: true,
    online: true,
    sampled_at: "2026-12-14T23:10:00.000Z",
    last_seen: "2026-12-14T23:10:01.000Z",
    gpu: { name: "RTX", utilisation_pct: 5, temperature_c: 40, vram_used_mb: 900, vram_total_mb: 12000 },
    cpu_pct: 4,
    ram: { pct: 30, used_gb: 19, total_gb: 63 },
    ollama: { reachable: true, loaded: [] },
  };
}

function drillIncident() {
  const base = Date.parse("2026-12-14T23:09:34.637Z");
  const frames = [];
  for (let i = 0; i < 12; i += 1) {
    frames.push({ ts: base + i * 60_000, telemetry: onlineTelemetry(), events: [] });
  }
  const trigger = {
    ts: "2026-12-14T23:19:34.637Z",
    level: "failure",
    dialect: "drill",
    event: "test-incident",
    title: "ground test",
    message: "Synthetic trigger via POST /blackbox/test-incident.",
  };
  frames[10].events.push(trigger);
  return { id: "inc-20261214-231934", triggers: [trigger], frames };
}

test("the silent-core incident is labelled machine-silent", () => {
  const summary = describeIncidentWindow(silentCore);
  assert.equal(summary.schema, INCIDENT_WINDOW_SCHEMA);
  assert.equal(summary.kind, "machine-silent");
});

test("the silent-core onset is the last report, and the window does not cover it", () => {
  const summary = describeIncidentWindow(silentCore);
  assert.equal(summary.onset.at, "2026-12-17T00:00:37.165Z");
  assert.equal(summary.onset.source, "telemetry-last-seen");
  assert.equal(summary.trigger_at, "2026-12-17T00:20:54.848Z");
  assert.equal(summary.onset.seconds_before_trigger, 1218);
  assert.equal(summary.window_covers_onset, false);
  assert.ok(Date.parse(summary.start) > Date.parse(summary.onset.at));
});

test("offline frames are counted as offline even though they repeat old numbers", () => {
  const summary = describeIncidentWindow(silentCore);
  assert.equal(summary.frames.total, 14);
  assert.equal(summary.frames.offline, 14);
  assert.equal(summary.frames.online, 0);
  /* The raw record still carries the stale values; this guards the
     reason the count exists. */
  assert.equal(silentCore.frames[0].telemetry.cpu_pct, 0.8);
});

test("event counts match the record, with no deploys in the window", () => {
  const summary = describeIncidentWindow(silentCore);
  assert.equal(summary.events.total, 6);
  assert.equal(summary.events.deploys, 0);
  assert.deepEqual(summary.events.by_level, { success: 1, info: 2, warning: 2, failure: 1 });
  assert.deepEqual(summary.events.by_dialect, { github: 5, envelope: 1 });
});

test("a drill stays a drill and claims no onset", () => {
  const summary = describeIncidentWindow(drillIncident());
  assert.equal(summary.kind, "drill");
  assert.equal(summary.onset.at, null);
  assert.equal(summary.onset.source, null);
  assert.equal(summary.onset.seconds_before_trigger, null);
  assert.equal(summary.window_covers_onset, null);
  assert.equal(summary.frames.offline, 0);
});

test("trigger kinds come from the estate's own fields", () => {
  assert.equal(classifyTrigger({ dialect: "drill", title: "Blocked: x" }), "drill");
  assert.equal(classifyTrigger({ dialect: "envelope", title: "Blocked: atlas-notify" }), "deploy-blocked");
  assert.equal(classifyTrigger({ event: "infra_health", title: "Infra health: sentinel silent" }), "machine-silent");
  assert.equal(classifyTrigger({ event: "infra_health", title: "Infra health: corpus down" }), "failure");
  assert.equal(classifyTrigger({ title: "Deploy failed: status" }), "failure");
  assert.equal(classifyTrigger(null), "failure");
  for (const kind of ["drill", "deploy-blocked", "machine-silent", "failure"]) {
    assert.ok(INCIDENT_KINDS.includes(kind));
  }
});

test("a malformed record yields nulls and zero counts, never a throw", () => {
  const summary = describeIncidentWindow({ frames: [{ ts: "nope" }, null], triggers: "x" });
  assert.equal(summary.kind, "failure");
  assert.equal(summary.start, null);
  assert.equal(summary.end, null);
  assert.equal(summary.trigger_at, null);
  assert.equal(summary.frames.total, 0);
  assert.equal(summary.events.total, 0);
  assert.doesNotThrow(() => describeIncidentWindow(undefined));
});

test("the summary is deterministic and frozen", () => {
  const a = describeIncidentWindow(silentCore);
  const b = describeIncidentWindow(JSON.parse(JSON.stringify(silentCore)));
  assert.deepEqual(a, b);
  assert.ok(Object.isFrozen(a));
  assert.ok(Object.isFrozen(a.onset));
  assert.ok(Object.isFrozen(a.events.by_level));
});
