// Hold-to-drive keys: a map from key to the axes it pushes, e.g. { w: { vx: 1 }, s: { vx: -1 }, a: { wz: 1 } }. The held keys' axes add up
// and onChange(axes) hears each change (all axes, 0 for the ones no held key pushes); losing focus lets go of everything, so a key
// released outside the page does not leave the machine driving. Typing in a field is not driving.
export function holdKeys(map, onChange, { target = window } = {}) {
  const held = new Set(), axes = Object.fromEntries([...new Set(Object.values(map).flatMap(Object.keys))].map((a) => [a, 0]));
  const push = () => {
    for (const a in axes) axes[a] = 0;
    for (const k of held) for (const [a, v] of Object.entries(map[k])) axes[a] += v;
    onChange({ ...axes });
  };
  const typing = (e) => e.target instanceof HTMLElement && /^(input|textarea|select)$/i.test(e.target.tagName);
  target.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'meta') { letGo(); return; }
    if (!(k in map) || e.defaultPrevented || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    if (!held.has(k)) { held.add(k); push(); }
  });
  target.addEventListener('keyup', (e) => { if (held.delete(e.key.toLowerCase())) push(); });
  // however the key-up may be lost, the hold ends: the window loses focus, the tab hides or the screen locks (an iPhone sends no blur),
  // a menu opens, or a command key goes down (macOS sends no key-up for a letter released while it is held)
  const letGo = () => { if (held.size) { held.clear(); push(); } };
  for (const type of ['blur', 'pagehide', 'contextmenu']) target.addEventListener(type, letGo);
  globalThis.document?.addEventListener('visibilitychange', () => { if (globalThis.document.hidden) letGo(); });
  return { held: () => [...held], release() { held.clear(); push(); } };
}
