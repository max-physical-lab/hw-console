// the layout's planners (hwc/web/control/win/desk.js calls them): the plan's boxes (lay, boxesOf), the
// window stepped down to fit (shrinkable, fit), the overlap clearing (resolve) and the strip's tiles (placeTiles). None holds state: each
// takes a ctx from desk.js {wins, shown(), cur(), view(), tiles(), saved(), fixed(), setSize(w, s), place(w, x, y), save(), registry, ...} and reads the
// desk's value through it. arrange itself (the relayout queue, the missed pass) stays in desk.js: it writes that state.
import { setVar } from '../style.js';
import { aside, clashes, clear } from './layout.js';
import { defaults, fromAnchor } from './geometry.js';

/** @typedef {import('./addopts.js').Win} Win */
/** @typedef {import('./geometry.js').Box} Box */
/** @typedef {import('./geometry.js').Placed} Placed */
/** @typedef {import('./geometry.js').View & { top: number, rtop: number, fixed: Box[], strip?: ReturnType<typeof import('./strip.js').stripLayout> }} DeskView */
/** @typedef {{ left: string[], right: string[], bottom: string[], fill?: string | null }} Columns */
/** @typedef {Columns & { shrink: string[], min: (id: string) => string | undefined }} Cur the plan as this view lays it out */
/** @typedef {{ wins: Map<string, Win>, shown: () => Win[], cur: () => Cur, view: () => DeskView, tiles: () => Win[],
 *  saved: () => import('./layout.js').Saved | null, fixed: () => import('./layout.js').Item[], setSize: (w: Win, s: string) => void,
 *  place: (w: Win, x: number, y: number) => void, save: (id?: string | null) => void, registry: import('../window/registry.js').Registry,
 *  stripView: () => boolean, say: (text: string) => void, reanchor: (w: Win) => void, busy: () => boolean, phoneView: () => boolean,
 *  noteMissed: () => void, resetQueued: () => void, onlyView: () => ((id: string) => boolean) | null }} Ctx */
export const box = (/** @type {Element} */ e) => {
  const r = e.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};
// a window's own height: a squeezed one's too (its body scrolls: what it would be given room)
const tall = (/** @type {Win} */ w) => {
  const h = box(w.root).h;
  return w.root.style.maxHeight ? h - w.body.clientHeight + w.body.scrollHeight : h;
};
// a window's smallest size the desk fits it to: its plan min, else 'c' for the shrink list, else its summary 's' (never folded to 'c')
export const floor = (/** @type {Ctx} */ ctx, /** @type {Win} */ w) => {
  const m = ctx.cur().min(w.id);
  return Math.max(1, m ? w.sizes.indexOf(m) : 1);
};

// the boxes the shown windows get: a saved one where its anchor puts it, else where the plan has it
/** @param {Ctx} ctx @param {Record<string, Placed>} at */
function boxesOf(ctx, at) {
  return ctx.shown().map((w) => {
    const b = box(w.root), a = ctx.saved()?.[w.id]?.a, p = at[w.id];
    const [x, y] = a ? fromAnchor(a, b.w, b.h, ctx.view()) : [p?.x ?? 120, p?.y ?? 120];
    return { id: w.id, x, y, w: a ? b.w : (p?.w ?? b.w), h: a ? b.h : (p?.h ?? tall(w)), saved: !!a };
  });
}

// the next window to step down: the shrink list first, then the columns from the bottom up; only the unsaved (the user's sizes stand)
/** @param {Ctx} ctx */
export function shrinkable(ctx) {
  const c = ctx.cur();
  for (const id of [...c.shrink, ...[...c.left, ...c.right].reverse()]) {
    const w = ctx.wins.get(id);
    if (w && !w.root.hidden && !ctx.saved()?.[id] && w.sizes.indexOf(w.size) > floor(ctx, w))
      return w;
  }
  return null;
}

// the plan's default layout of the shown windows at their current sizes (a fill window's width the layout set)
// (a shown window the plan does not list joins an edge column too: a card the left, a panel the right; nothing floats mid-view)
/** @param {Ctx} ctx @param {number} top */
export function lay(ctx, top) {
  const c = ctx.cur(), m = (/** @type {string[]} */ ids) => /** @type {Win[]} */ (ids.map((id) => ctx.wins.get(id)).filter((w) => w && !w.root.hidden))
    .map((w) => ({ id: w.id, w: w.id === c.fill && w.size !== 'c' ? w.widths[w.size] : box(w.root).w, shut: w.size === 'c', h: tall(w), min: ctx.registry.layoutOf(w.id)?.squeeze }));
  const listed = new Set([...c.left, ...c.right, ...c.bottom]), rest = (/** @type {string} */ k) => ctx.shown().filter((w) => !listed.has(w.id) && w.kind === k).map((w) => w.id);
  return defaults(ctx.view(), { left: m([...c.left, ...rest('card')]), right: m([...c.right, ...rest('panel')]), bottom: m(c.bottom), fill: c.fill, top });
}

// the plan does not fit the view (a column too tall, two windows over each other): unsaved windows step down, one size at a time,
// until it fits or none can
// minimise: only a laid-out-again view (resize: the page's ready, a resize, a window shown) minimises; a grow the desk cannot clear stays
// refused (desk.js step), it does not minimise others to make room
/** @param {Ctx} ctx @param {number} top @param {boolean} [minimise] */
export function fit(ctx, top, minimise = false) {
  for (let n = 0; n < 40 && clashes([...boxesOf(ctx, lay(ctx, top)), ...ctx.fixed()], ctx.view()); n++) {
    const w = shrinkable(ctx);
    if (!w)
      break;
    ctx.setSize(w, w.sizes[w.sizes.indexOf(w.size) - 1]);
  }
  // still over each other at the smallest sizes (a column too tall for a short view): the unsaved windows the plan lists last are
  // minimised to their title ('c'), one at a time until clear; ⤢ on the title brings one back, and step() says when there is no room
  if (!minimise)
    return;
  const c = ctx.cur();
  for (const id of [...c.left, ...c.right, ...c.bottom].reverse()) {
    if (!clashes([...boxesOf(ctx, lay(ctx, top)), ...ctx.fixed()], ctx.view()))
      return;
    const w = ctx.wins.get(id);
    if (w && !w.root.hidden && !ctx.saved()?.[id] && w.size !== 'c')
      ctx.setSize(w, 'c');
  }
}

// clears the overlaps (layout.js clear) and saves; pref (a window the user grew) with no clear place: false, nothing moves
/** @param {Ctx} ctx @param {string | null} [pref] */
export function resolve(ctx, pref = null) {
  const list = [...ctx.shown().map((w) => ({ id: w.id, ...box(w.root), saved: !!ctx.saved()?.[w.id] })), ...ctx.fixed()];
  const { moves, failed } = clear(list, ctx.view(), pref);
  if (failed)
    return false;
  for (const m of moves)
    ctx.place(/** @type {Win} */ (ctx.wins.get(m.id)), m.x, m.y);
  if (moves.length)
    ctx.save();
  return true;
}

// the user's windows, each back at its own place, then the ones a grown window covers moved aside: their saved places stand, so they return
// when it shrinks. The plan's windows are not in the way: resolve moves them after
/** @param {Ctx} ctx */
export function giveWay(ctx) {
  const saved = ctx.saved() ?? {}, view = ctx.view();
  const mine = ctx.shown().filter((w) => saved[w.id]?.a);
  const list = mine.map((w) => {
    const { w: bw, h } = box(w.root), [x, y] = fromAnchor(saved[w.id].a, bw, h, view);
    return { id: w.id, x, y, w: bw, h, over: w.over, pinned: !!ctx.registry.layoutOf(w.id)?.safety };
  });
  const moved = new Map(aside(list, ctx.fixed(), view).map((m) => [m.id, m]));
  for (const b of list) {
    const w = /** @type {Win} */ (ctx.wins.get(b.id)), to = moved.get(b.id) ?? b;
    ctx.place(w, to.x, to.y);
    w.anchor = saved[b.id].a;
  }
}

// the strip: each tile where the strip has it (an expanded one, a row above the collapsed)
const putTile = (/** @type {Win} */ w, /** @type {number} */ x, /** @type {number} */ y) => {
  setVar(w.root, '--win-x', `${x}px`);
  setVar(w.root, '--win-y', `${y}px`);
};
/** @param {Ctx} ctx @param {DeskView} v */
export function placeTiles(ctx, v) {
  for (const t of ctx.tiles())
    putTile(t, /** @type {NonNullable<DeskView['strip']>} */ (v.strip).at[t.id].x, /** @type {NonNullable<DeskView['strip']>} */ (v.strip).at[t.id].y);
}

// on the page: shown by its panel, and not standing aside for those that have the desk to themselves
/** @param {Ctx} ctx @param {Win} w */
export function paint(ctx, w) {
  const only = ctx.onlyView();
  w.root.hidden = /** @type {boolean} */ (w.off) || (only !== null && !only(w.id));
}

// The plan's layout of what is shown; a user's layout keeps its windows and
// puts the ones it never had where the plan would.
// resize: each shown window takes the size it had, else its plan's, else its largest; a strip's tiles start collapsed
/** @param {Ctx} ctx @param {Win[]} list */
function sizeShown(ctx, list) {
  const saved = ctx.saved(), layoutOf = ctx.registry.layoutOf;
  for (const w of list) {
    const s = saved?.[w.id]?.s;
    ctx.setSize(w, s && w.sizes.includes(s) ? s : (saved && w.size) || layoutOf(w.id)?.size || w.sizes[w.sizes.length - 1]);
  }
  if (ctx.stripView())
    for (const t of ctx.tiles())
    ctx.setSize(t, 'c');
}
// the bottom row's last, squeezed: the largest of its sizes that fits instead (re-laid out only when it changed)
/** @param {Ctx} ctx @param {import('./arrange.js').Cur} c @param {number} top @param {Record<string, Placed>} at @param {boolean} resize */
function fitBottomRowLast(ctx, c, top, at, resize) {
  const f = ctx.wins.get(/** @type {string} */ (c.fill)), saved = ctx.saved();
  if (!(resize && f && !f.root.hidden && !saved?.[f.id] && /** @type {number} */ (at[f.id]?.w) < f.widths[f.size]))
    return at;
  const s = [...f.sizes].reverse().find((k) => k !== 'c' && f.widths[k] <= /** @type {number} */ (at[f.id].w));
  if (!s)
    return at;
  ctx.setSize(f, s);
  return lay(ctx, top);
}
// a window whose body scrolls, given less than its height by its column (geometry.js stack)
/** @param {Ctx} ctx @param {Record<string, Placed>} at */
function squeezeScroll(ctx, at) {
  const saved = ctx.saved();
  for (const id of ctx.registry.squeezeIds()) {
    const w = ctx.wins.get(id), h = at[id]?.h, sq = !!h && !saved?.[id];
    if (!w)
      continue;
    setVar(w.root, '--win-max-h', sq ? `${h}px` : '');
    setVar(w.body, '--body-min-h', sq ? '0' : '');
    setVar(w.body, '--body-oy', sq ? 'auto' : '');
  }
}
// a user's anchored window keeps its corner; the others go where the plan put them
/** @param {Ctx} ctx @param {Win[]} list @param {Record<string, Placed>} at */
function placeShown(ctx, list, at) {
  const saved = ctx.saved();
  for (const w of list) {
    const a = saved?.[w.id]?.a;
    if (a) {
      w.anchor = a;
      ctx.reanchor(w);
      continue;
    }
    const p = /** @type {Placed} */ (at[w.id] ?? { x: 120, y: 120 });
    if (p.w && !saved?.[w.id])
      setVar(w.root, '--win-w', `${p.w}px`); // the plan fits the bottom row's last to its room
    ctx.place(w, p.x, p.y);
  }
}
// The plan's layout of what is shown (resize: sizes chosen again too (the plan's, stepped down to fit); otherwise only places
// (a window's content changed height: re-sizing then would loop, a size step being a height change))
// -> whether the layout is clear now (false: the plan could not clear what it shows, e.g. a tile grown with no room)
/** @param {Ctx} ctx @param {boolean} [resize] */
export function arrange(ctx, resize = false) {
  ctx.resetQueued();
  if (ctx.busy()) {
    ctx.noteMissed();
    return true;
  }
  if (ctx.phoneView())
    return true;
  const list = ctx.shown();
  if (resize)
    sizeShown(ctx, list);
  if (ctx.stripView())
    for (const t of ctx.tiles())
    if (t.size === 'c') {
    const b = box(t.root);
    t.cw = b.w;
    t.ch = b.h;
  }
  const v = ctx.view(), top = v.top, c = ctx.cur();
  fit(ctx, top, resize); // only shrinks (and minimises on a resize), so a layout that changed height settles (no loop)
  const at = fitBottomRowLast(ctx, c, top, lay(ctx, top), resize);
  squeezeScroll(ctx, at);
  placeShown(ctx, list, at);
  if (ctx.stripView())
    placeTiles(ctx, v);
  giveWay(ctx);
  resolve(ctx);
  return !clashes([...ctx.shown().map((w) => ({ id: w.id, ...box(w.root) })), ...ctx.fixed()], ctx.view());
}
