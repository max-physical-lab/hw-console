// node --import <this file> …: lets node (tests, scripts) import `hwc/…` as the pages do, through the importmap
// entry "hwc/": "/hwc/". `hwc path resolver` prints this file's path.
import * as mod from 'node:module';
import { resolve } from './node-hooks.mjs';

if (mod.registerHooks) mod.registerHooks({ resolve }); // in this thread (node >= 22.15; register() is deprecated from 26)
else mod.register('./node-hooks.mjs', import.meta.url);
