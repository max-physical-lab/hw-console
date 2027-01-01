// The page's one Escape stack: the window listener that calls pressEscape() is pointer.js's; every dismissal subscribes here.
// The popovers' dismissals run first (ESC.dismiss, never claim), then the Disturb ladder (ESC.ladder, claims), then the press
// (ESC.press), then the onCancel hooks (ESC.cancel).
//
// The Escape stack, highest prio first (equal prio: registration order). fn() returns true when it claimed the key
// (the walk stops there); false lets the next one run. Subscribe with onEscape; the returned function unsubscribes.
export const ESC = { dismiss: 300, ladder: 200, press: 100, cancel: 50 };
// one owner: this module's Escape stack; no other module reads it (entries come in through onEscape)
const escapes = /** @type {{ fn: () => unknown, prio: number }[]} */ ([]);
/** @param {() => unknown} fn */
export function onEscape(fn, prio = 0) {
  const entry = { fn, prio };
  escapes.push(entry);
  escapes.sort((a, b) => b.prio - a.prio); // stable: registration order within a prio
  return () => {
    const i = escapes.indexOf(entry);
    if (i >= 0)
    escapes.splice(i, 1);
  };
}
// A handler that throws counts as declining: one broken dismissal must not skip the press cancel or a pending Go.
export function pressEscape() {
  for (const e of [...escapes]) {
    try {
      if (e.fn())
      return;
    } catch (err) {
      console.error('Escape handler failed; the walk goes on', err);
    }
  }
}
