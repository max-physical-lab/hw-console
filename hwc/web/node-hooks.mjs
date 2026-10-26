// The resolver hook node-resolve.mjs registers: `hwc/<path>` -> this directory's <path>. Synchronous, so it serves
// module.registerHooks and, on older node, module.register alike.
import { fileURLToPath, pathToFileURL } from 'node:url';

const WEB = fileURLToPath(new URL('./', import.meta.url));

export function resolve(specifier, context, next) {
  if (specifier.startsWith('hwc/')) return next(pathToFileURL(WEB + specifier.slice(4)).href, context);
  return next(specifier, context);
}
