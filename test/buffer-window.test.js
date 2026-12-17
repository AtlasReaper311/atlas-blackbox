import assert from "node:assert/strict";
import test from "node:test";

import { BUFFER_MS, SENTINEL_STALE_AFTER_MS, TICK_MS } from "../src/recorder.js";

/* inc-20261217-002137: the machine's last report was 00:00:37 UTC and the
   sentinel alarm landed at 00:20:54, 1218 seconds later. The buffer must
   still hold the frame from before that silence when the alarm seals it. */
test("the buffer keeps the start of a late sentinel alarm", () => {
  const observedGapMs = 1218 * 1000;
  assert.ok(BUFFER_MS > observedGapMs + TICK_MS);
  assert.ok(BUFFER_MS > SENTINEL_STALE_AFTER_MS + 5 * TICK_MS);
});

test("the buffer stays bounded", () => {
  assert.ok(BUFFER_MS <= 32 * 60_000);
  assert.ok(BUFFER_MS / TICK_MS < 40);
});
