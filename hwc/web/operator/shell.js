// The operator page for one robot, the common part: the line to the host (link.js), the top bar (bar.js), the robot drawn from the
// host's frames, an orbit camera that follows a walker. What is the robot's own goes in through the hooks:
//   startOperator({ title, scenes, follow, view, onScene(h, ctx), onHello(h, ctx), onFrame(m, ctx), onMessage(m, ctx), onLink(up, ctx), onGround(x, y, page), setup(ctx, bar, link, { cam, viewSection, followButton }), ...boot options })
// onGround: a click on the floor, in world mm (what it means is the robot's: a walker goes there). A frame's `nav` ([[x, y] mm …], the host's waypoints) is drawn as rings.
// The host is the only controller: this page sends commands ({type: ...}) and draws what comes back. A host that switches scene
// says a fresh hello; the page draws that scene's static parts in place of the old ones (robot.js setScene; the model holds them
// all) and calls onScene. The scene boots as the first hello says.
import { boot } from '../shared/boot.js';
import { makeBar } from './bar.js';
import { orbit } from './camera.js';
import { groundClicks, makeMarkers } from './ground.js';
import { makeLink } from './link.js';
import { makeProps } from './props.js';

export async function startOperator({ title = document.title, scenes = [], follow = true, view = null, onHello = (..._a) => {}, onFrame = (..._a) => {},
  onMessage = (..._a) => {}, onLink = (..._a) => {}, onScene = (..._a) => {}, onGround = null, setup = async (..._a) => {}, status = null, ...bootOptions } = {}) {
  let views = null, ctx = null, bar = null, link = null, first = null, scene = null, props = null, markers = null, last = null, overview = null, cam = null;
  let centred = false; // a walker may have walked off before this page loaded: the first frame aims the view at it, then following keeps it
  let latest = /** @type {any} */ (null);
  let loading = false;
  let pending = null; // Keep the still frame when a paused session joins during asset loading.
  const ready = new Promise((resolve) => { first = resolve; });
  let initialized = false;
  function draw(m) {
    if (!initialized) { pending = m; return; }
    ctx.drawn.place(m.q, m.base);
    last = m;
    props.frame(m);
    markers.show(m.nav ?? []);
    bar.state(m);
    if (!centred && follow && view && m.base) {
      centred = true;
      cam.look(view[0], view[1], { dist: view[2], at: [m.base.p[0], m.base.p[1], view[3]?.[2] ?? 100], now: true });
      ctx.v.follow(true);
    }
    onFrame(m, ctx);
  }
  link = makeLink({
    onHello: (h) => {
      const changed = scene !== null && h.scene !== scene;
      if (scene === null) first(h);
      scene = h.scene;
      latest = h;
      overview = h.overview ?? null;
      views?.(overview);
      bar?.hello(h);
      props?.hello(h);
      if (!initialized) return; // (boot takes the latest hello's scene)
      if (changed) { ctx.drawn.setScene(h.scene); onScene(h, ctx); }
      onHello(h, ctx);
    },
    onFrame: draw,
    onMessage: (m) => { if (m.type === 'refused') bar?.refused(m); else if (ctx) onMessage(m, ctx); },
    onState: (s) => {
      // one notice per state: "connecting…" until something was drawn, then the bar's "Connection lost" alone
      if (status && !loading) status.textContent = s === 'up' || last ? 'connected' : 'connecting…';
      bar?.link(s === 'up', !!last);
      if (ctx) onLink(s === 'up', ctx);
    },
  });
  // a command that could not go says so (the host queues none)
  const send = (m) => { const sent = link.send(m); if (!sent) bar.say('Not sent: no connection'); return sent; };
  bar = makeBar(document.body, { title, scenes, send });
  bar.link(link.up(), false);
  // the bar wraps to two rows on a narrow window: what sits under it starts at its bottom edge (topbar.css reads --bar-bottom)
  const fit = () => document.documentElement.style.setProperty('--bar-bottom', `${Math.ceil(bar.root.getBoundingClientRect().bottom)}px`);
  new ResizeObserver(fit).observe(bar.root);
  fit();
  await ready;
  const h = latest;
  loading = true;
  if (status) status.textContent = 'loading the model…';
  ctx = await boot(document.body, status, { coalesce: true, scene: h.scene, ...bootOptions });
  loading = false;
  if (status) status.textContent = 'connected';
  const { v } = ctx;
  props = makeProps(ctx);
  markers = makeMarkers(v);
  cam = orbit(v);
  if (view) v.view(...view);
  if (follow) v.follow(true);
  const sec = bar.section('VIEW');
  // Follow and Overview each end in one camera state. A turn of the camera (cam.look, ~320 ms) and a following camera would both move it: the
  // follow is off while a turn runs and on again after it, so the turn ends where it was aimed.
  let later = /** @type {any} */ (0);
  const setFollow = (on) => { clearTimeout(later); v.follow(on); followBtn.classList.toggle('on', on); };
  const followBtn = bar.opt(sec, 'Follow', () => {
    if (followBtn.classList.contains('on')) { setFollow(false); return; }
    setFollow(false);
    if (last) cam.look(view?.[0] ?? -125, view?.[1] ?? 16, { dist: view?.[2], at: [last.base.p[0], last.base.p[1], view?.[3]?.[2] ?? 100] });
    later = setTimeout(() => setFollow(true), 380);
  });
  followBtn.classList.toggle('on', follow);
  const top = bar.opt(sec, 'Overview', () => { if (!overview) return; setFollow(false); cam.look(-90, 89, { dist: overview[2], at: [overview[0], overview[1], 0] }); });
  views = (o) => { top.hidden = !o; };
  views(overview);
  await setup(ctx, bar, { ...link, send }, { cam, viewSection: sec, followButton: followBtn }); // the page's own cards exist before the hello that fills them
  ctx.drawn.setScene(latest.scene); // it may have changed while the model loaded
  bar.hello(latest);
  props.hello(latest);
  onHello(latest, ctx);
  initialized = true;
  if (pending) { draw(pending); pending = null; }
  const page = { ctx, bar, link, cam, markers };
  if (onGround) groundClicks(v, (x, y) => onGround(x, y, page));
  /** @type {any} */ (window).operator = page; // for an agent with a browser tool to look at (window.twin's counterpart on this page)
  return page;
}
