// The MODE section's pills from the host: which modes there are (hello.modes: the host's registry,
// host/contract/modereg.py) and which may run now (hello.readiness, then a {type: 'readiness'} message each time the host's
// document changes: host/served/readypush.py). A mode that may not is disabled, its title the first thing it misses
// (hwc/web/control/plain.js needWords); the page decides none of it.
import { needWords } from './plain.js';

// hello -> [[name, label, summary, group]] (console.js makeConsole's modes), in the host's order
export const modeList = (/** @type {{ modes?: { name: string, label: string, summary: string, group: string }[] } | null | undefined} */ hello) => (hello?.modes ?? []).map((m) => /** @type {[string, string, string, string]} */ ([m.name, m.label, m.summary, m.group]));

// readiness ({rev, kind, rig, modes: {name: {ok, missing: [{code, why, hint}]}}}), name -> {ok, missing, why}
// (why: the first missing thing in words; null when ok). A mode the document does not name may not run.
/** @typedef {{ rev?: number, modes?: Record<string, { ok?: boolean, missing?: { code: string, why?: string, hint?: string }[] }> }} Readiness */
/** @param {Readiness | null | undefined} readiness @param {string} name @param {Parameters<typeof needWords>[1]} [state] */
export function gate(readiness, name, state) {
  const m = readiness?.modes?.[name];
  if (!m)
    return { ok: false, missing: [], why: needWords() };
  const missing = m.missing ?? [];
  return { ok: !!m.ok, missing, why: m.ok ? null : needWords(missing, state) };
}

// the bar's pills locked: each mode's reason from the page's one gate (gate/gate.js), which reads its readiness last
/** @param {{ lock: (why: (name: string) => string | null) => void }} bar @param {(key: string) => string | null} why */
export function lockModes(bar, why) {
  bar.lock((name) => why(`mode:${name}`)); // gate/gate.js: the mode's row (lease, power, pause, link), then its readiness
}

// the document a hello carries, adopted as it is (not newer): a new session's revisions start again, so a lower rev replaces the stale one
export const adoptHello = (/** @type {{ readiness?: Readiness } | null | undefined} */ hello) => hello?.readiness ?? null;

// the newer of two readiness documents (a message may come before or after a hello's)
export const newer = (/** @type {Readiness | null | undefined} */ a, /** @type {Readiness | null | undefined} */ b) => (!a || (b && (b.rev ?? 0) >= (a.rev ?? 0)) ? b : a);
