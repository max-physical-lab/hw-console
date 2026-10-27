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
    if (!(k in map) || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    if (!held.has(k)) { held.add(k); push(); }
  });
  target.addEventListener('keyup', (e) => { if (held.delete(e.key.toLowerCase())) push(); });
  target.addEventListener('blur', () => { if (held.size) { held.clear(); push(); } });
  return { held: () => [...held], release() { held.clear(); push(); } };
}
