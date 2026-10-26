// The pages' body transforms for the Python tests (tests/test_web_fk.py):
//   node tests/fk_toy.mjs robot.json '[{"q": [...], "base": {...}}, …]'  ->  [[{R, t} per body], …]
import { readFileSync } from 'node:fs';
import { bodyTransforms } from '../hwc/web/shared/kin/fk.js';

const robot = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const cases = JSON.parse(process.argv[3]);
console.log(JSON.stringify(cases.map(({ q, base }) => bodyTransforms(robot, q, base).T)));
