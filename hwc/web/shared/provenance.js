// The build's own hash of robot.json (hwc build writes it into provenance.json as robot_hash: the same string the wire's hello
// and a recorded run carry). A page compares strings; it never hashes robot.json itself (crypto.subtle is secure-context
// only, and the canonical form would have to be reproduced digit for digit). -> the hash, or null when the build has none
// (no provenance.json: a legacy v1 rig, a directory copied without it) or it cannot be read: a missing hash only means
// nothing is compared.
/** @param {string} url @param {(url: string) => Promise<{ ok: boolean, json: () => Promise<any> }>} [get] fetch, or a stand-in (tests) */
export async function robotHash(url, get = fetch) {
  try {
    const r = await get(url);
    if (!r.ok) return null;
    const h = (await r.json())?.robot_hash;
    return typeof h === 'string' && /^[0-9a-f]{64}$/.test(h) ? h : null;
  } catch { return null; }
}
