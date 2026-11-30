// The resolver hook node-resolve.mjs registers: `hwc/<path>` -> this directory's <path>. Synchronous, so it serves
// module.registerHooks and, on older node, module.register alike.
// A bare package that hwc's own modules import (three, …) is the consumer's, as the page's importmap makes it: resolved from the
// working directory (the consumer's checkout, its node_modules), not from where hwc is installed — a venv outside the checkout (a CI
// runner's shared venv cache) has no node_modules above it.
import { fileURLToPath, pathToFileURL } from 'node:url';

const WEB = fileURLToPath(new URL('./', import.meta.url));
const WEB_URL = pathToFileURL(WEB).href;
const BARE = /^(?![./]|[a-z][a-z0-9+.-]*:)/i;  // not relative, absolute, or a URL (node:, file:, data:)

export function resolve(specifier, context, next) {
  if (specifier.startsWith('hwc/')) return next(pathToFileURL(WEB + specifier.slice(4)).href, context);
  if (context.parentURL?.startsWith(WEB_URL) && BARE.test(specifier)) {
    return next(specifier, { ...context, parentURL: pathToFileURL(process.cwd() + '/').href });
  }
  return next(specifier, context);
}
