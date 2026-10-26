// node --import <this file> …: lets node (tests, scripts) import `hwc/…` as the pages do, through the importmap
// entry "hwc/": "/hwc/". `hwc path resolver` prints this file's path.
import { register } from 'node:module';

register('./node-hooks.mjs', import.meta.url);
