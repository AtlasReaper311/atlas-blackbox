import assert from "node:assert/strict";
import test from "node:test";

import { INCIDENT_SHELF_RESET_ID, resetIncidentShelf } from "../src/recorder.js";

function fakeSql() {
  const meta = new Map();
  const incidents = [];
  let deletes = 0;
  return {
    meta,
    incidents,
    get deletes() {
      return deletes;
    },
    exec(sql, ...args) {
      const query = sql.replace(/\s+/g, " ").trim();
      if (query.startsWith("SELECT value FROM meta")) {
        const value = meta.get(args[0]);
        return { toArray: () => (value == null ? [] : [{ value }]) };
      }
      if (query === "DELETE FROM incidents") {
        deletes += 1;
        incidents.length = 0;
        return { toArray: () => [] };
      }
      if (query.startsWith("INSERT INTO meta")) {
        meta.set(args[0], args[1]);
        return { toArray: () => [] };
      }
      throw new Error(`unexpected SQL: ${query}`);
    },
  };
}

test("the fresh-start id deletes the incident shelf once", () => {
  const sql = fakeSql();
  sql.incidents.push("inc-old");
  sql.meta.set("open_incident_id", "inc-old");

  assert.equal(resetIncidentShelf(sql), true);
  assert.equal(sql.deletes, 1);
  assert.deepEqual(sql.incidents, []);
  assert.equal(sql.meta.get("open_incident_id"), "");
  assert.equal(sql.meta.get("open_remaining"), "0");
  assert.equal(sql.meta.get("incident_shelf_reset"), INCIDENT_SHELF_RESET_ID);

  sql.incidents.push("inc-after");
  assert.equal(resetIncidentShelf(sql), false);
  assert.equal(sql.deletes, 1);
  assert.deepEqual(sql.incidents, ["inc-after"]);
});

test("a later reset id can clear the shelf again", () => {
  const sql = fakeSql();
  resetIncidentShelf(sql);
  sql.incidents.push("inc-kept");

  assert.equal(resetIncidentShelf(sql, "2026-12-15-another"), true);
  assert.deepEqual(sql.incidents, []);
  assert.equal(sql.meta.get("incident_shelf_reset"), "2026-12-15-another");
});
