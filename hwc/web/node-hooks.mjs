// The resolver hook node-resolve.mjs registers: `hwc/<path>` -> this directory's <path>.
import { fileURLToPath, pathToFileURL } from 'node:url';

const WEB = fileURLToPath(new URL('./', import.meta.url));

export async function resolve(specifier, context, next) {
  if (specifier.startsWith('hwc/')) return next(pathToFileURL(WEB + specifier.slice(4)).href, context);
  return next(specifier, context);
}
