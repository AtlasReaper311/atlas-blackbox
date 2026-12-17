/**
 * window.js :: plain facts about one sealed incident window.
 *
 * The recorder stores frames and triggers. This module reads them back
 * and states only what the record itself shows: when the window starts
 * and ends, what kind of trigger sealed it, whether the moment the
 * failure began is inside the recording, and which frames came from a
 * machine that was not reporting.
 *
 * Two rules from the first real Arc III incident (inc-20261217-002137):
 *
 * 1. An alarm is not the start. A silent machine is only reported after
 *    the sentinel's grace period, so the ten recorded minutes can sit
 *    entirely after the failure began. When the telemetry carries a
 *    last report time, that is the onset, and the window says whether
 *    it covers it. When the record has no onset evidence, onset is null.
 *
 * 2. Old numbers are not quiet numbers. An offline frame keeps the last
 *    good CPU and RAM values from the upstream snapshot. Those frames are
 *    counted as offline here so that nothing built on this summary reads
 *    them as current.
 *
 * Pure and deterministic: no clock, no network, no storage. The same
 * incident always yields the same summary.
 */

export const INCIDENT_WINDOW_SCHEMA = "atlas-blackbox/incident-window/v1";

/* Closed vocabulary. The kind comes from trigger fields the estate
   already emits, never from a model or free text guess. */
export const INCIDENT_KINDS = Object.freeze([
  "drill",
  "deploy-blocked",
  "machine-silent",
  "failure",
]);

const LEVELS = Object.freeze(["success", "info", "warning", "failure"]);

function isoOrNull(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function parseTs(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (typeof value === "string") return Date.parse(value);
  return NaN;
}

/**
 * Kind of the first trigger. Order matters: a drill is a drill even if
 * its title looks like something else.
 *   drill           dialect "drill" (POST /blackbox/test-incident)
 *   deploy-blocked  the shared deploy workflow's "Blocked: <worker>" title,
 *                   used when the publish gate refused or validation failed
 *                   and nothing was published
 *   machine-silent  atlas-notify infra_health "sentinel silent" envelope
 *   failure         anything else at failure level
 */
export function classifyTrigger(trigger) {
  if (!trigger || typeof trigger !== "object") return "failure";
  const dialect = String(trigger.dialect || "");
  const event = String(trigger.event || "");
  const title = String(trigger.title || "");
  if (dialect === "drill") return "drill";
  if (/^Blocked: /.test(title)) return "deploy-blocked";
  if (event === "infra_health" && /sentinel silent/i.test(title)) return "machine-silent";
  return "failure";
}

function frameIsOffline(frame) {
  const t = frame && frame.telemetry;
  if (!t || t.fetched_ok === false) return true;
  return t.online === false;
}

/**
 * Earliest last-report time carried by any offline frame. This is the
 * only onset evidence the recorder holds; it is the upstream snapshot's
 * own last_seen, not a value the recorder invents.
 */
function lastSeenOnset(frames) {
  let best = NaN;
  for (const frame of frames) {
    if (!frameIsOffline(frame)) continue;
    const seen = parseTs(frame.telemetry && frame.telemetry.last_seen);
    if (Number.isFinite(seen) && (!Number.isFinite(best) || seen < best)) best = seen;
  }
  return best;
}

function isDeployEvent(event) {
  const title = String(event.title || "");
  const name = String(event.event || "");
  return /^(Deployed|Deploy failed|Blocked|Cancelled|Skipped): /.test(title)
    || /deploy/i.test(name);
}

/**
 * Describe one incident detail object ({ id, triggers, frames }).
 * Returns a frozen summary. Never throws on missing fields: an empty or
 * malformed record yields nulls and zero counts, which the page states
 * as "not recorded".
 */
export function describeIncidentWindow(incident) {
  const frames = Array.isArray(incident && incident.frames)
    ? incident.frames.filter((f) => f && Number.isFinite(parseTs(f.ts)))
    : [];
  const triggers = Array.isArray(incident && incident.triggers) ? incident.triggers : [];
  const trigger = triggers[0] || null;

  const frameTimes = frames.map((f) => parseTs(f.ts));
  const startMs = frameTimes.length ? Math.min(...frameTimes) : NaN;
  const endMs = frameTimes.length ? Math.max(...frameTimes) : NaN;
  const triggerMs = parseTs(trigger && trigger.ts);

  const kind = classifyTrigger(trigger);

  let onsetMs = NaN;
  let onsetSource = null;
  if (kind === "machine-silent") {
    onsetMs = lastSeenOnset(frames);
    if (Number.isFinite(onsetMs)) onsetSource = "telemetry-last-seen";
  }

  const offline = frames.filter(frameIsOffline).length;
  const byLevel = Object.fromEntries(LEVELS.map((l) => [l, 0]));
  const byDialect = {};
  let total = 0;
  let deploys = 0;
  for (const frame of frames) {
    for (const event of Array.isArray(frame.events) ? frame.events : []) {
      if (!event || typeof event !== "object") continue;
      total += 1;
      const level = LEVELS.includes(event.level) ? event.level : "info";
      byLevel[level] += 1;
      const dialect = String(event.dialect || "unknown");
      byDialect[dialect] = (byDialect[dialect] || 0) + 1;
      if (isDeployEvent(event)) deploys += 1;
    }
  }

  const covers = Number.isFinite(onsetMs) && Number.isFinite(startMs)
    ? onsetMs >= startMs
    : null;

  return Object.freeze({
    schema: INCIDENT_WINDOW_SCHEMA,
    kind,
    start: isoOrNull(startMs),
    end: isoOrNull(endMs),
    trigger_at: isoOrNull(triggerMs),
    onset: Object.freeze({
      at: isoOrNull(onsetMs),
      source: onsetSource,
      /* Seconds from onset to the alarm. Null when either is unknown. */
      seconds_before_trigger: Number.isFinite(onsetMs) && Number.isFinite(triggerMs)
        ? Math.round((triggerMs - onsetMs) / 1000)
        : null,
    }),
    window_covers_onset: covers,
    frames: Object.freeze({
      total: frames.length,
      online: frames.length - offline,
      offline,
    }),
    events: Object.freeze({
      total,
      deploys,
      by_level: Object.freeze(byLevel),
      by_dialect: Object.freeze(byDialect),
    }),
  });
}
