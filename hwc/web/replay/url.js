// The replay page's address after a run is picked: ?run=<name>, every other parameter kept (a consumer's ?vs=, ?speed=…),
// so a reload or a shared link opens the same view.

/** @param {string} href  @param {string} name  @returns {string} */
export function withRun(href, name) {
  const u = new URL(href);
  u.searchParams.set('run', name);
  return u.toString();
}
