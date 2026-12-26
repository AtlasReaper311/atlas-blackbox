import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";

// Pins the responses this Worker must keep producing from the shared
// worker-meta-kit modules. They held before the Worker moved onto the kit.

const call = (path, init, env = {}) =>
  worker.fetch(new Request(`https://api.atlas-systems.uk${path}`, init), env, { waitUntil() {} });

test("/blackbox/_meta response is unchanged", async () => {
  const res = await call("/blackbox/_meta");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "public, max-age=60");
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  const body = await res.json();
  assert.equal(body.status, "live");
  assert.equal(body.name, "atlas-blackbox");
});

test("POST /blackbox/test-incident authenticates before touching the recorder", async () => {
  let touched = 0;
  const env = {
    BLACKBOX_TOKEN: "tok",
    RECORDER: {
      idFromName: () => "id",
      get: () => ({ fetch: async () => (touched++, Response.json({ ok: true })) }),
    },
  };
  const bad = [
    {},
    { authorization: "Bearer wrong" },
    { authorization: "tok" }, // bare token has never been accepted here
  ];
  for (const headers of bad) {
    const res = await call("/blackbox/test-incident", { method: "POST", headers, body: "{}" }, env);
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { ok: false, error: "unauthorised" });
  }
  const unset = await call(
    "/blackbox/test-incident",
    { method: "POST", headers: { authorization: "Bearer tok" }, body: "{}" },
    { ...env, BLACKBOX_TOKEN: undefined },
  );
  assert.equal(unset.status, 401);
  assert.equal(touched, 0);

  const ok = await call(
    "/blackbox/test-incident",
    { method: "POST", headers: { authorization: "Bearer tok" }, body: "{}" },
    env,
  );
  assert.equal(ok.status, 200);
  assert.equal(touched, 1);
});
