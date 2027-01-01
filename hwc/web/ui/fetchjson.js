// A GET with fetch whose every failure names the URL (not DOM). The tolerant reader with an {ok} envelope is shared/fetch.js.
import { fail } from './errors.js';

// GET url as JSON. Every failure names the URL (the error's who: fetchJSON("url")): a network error, a status that is not
// 2xx, a body that is not JSON. The cause is kept on the error (the network error, the parser's error).
/** @param {string} url @returns {Promise<any>} */
export async function fetchJSON(url) {
  const who = `fetchJSON(${JSON.stringify(url)})`;
  let r;
  try {
    r = await fetch(url);
  } catch (e) {
    throw Object.assign(fail(who, `request must reach the server, got a network error (${/** @type {Error} */ (e)?.message ?? e})`,
      'check the server is running and the URL is right'), { cause: e });
  }
  if (!r.ok) throw fail(who, `status must be 2xx, got ${r.status}`, 'serve the JSON at that URL');
  try {
    return await r.json();
  } catch (e) {
    throw Object.assign(fail(who, `body must be JSON, got a parse error (${/** @type {Error} */ (e)?.message ?? e})`,
      'serve the file as JSON, not as HTML'), { cause: e });
  }
}
