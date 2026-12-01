// The step a key press adds to a user's value (slider.js), for a grid coarser than the range's positions (a log scale with step 1
// over 1..1000: one position moves the value by about 0.7%, so many positions share one grid point). Without it a key press never
// leaves that point. Pointer drags do not use it: their positions take the nearest grid point (slider.js). dir is the sign of the
// position's move since the last input (-1, 0, 1);
// y is the value the position quantizes to. dir 0: y. y is the value in effect and the position moved: one grid step in the move's
// direction. y lies behind the move (a drag's later positions, still on the plateau of the value it has just stepped to): the value
// in effect holds. Otherwise y. The caller quantizes the result (a step is on the grid, a hold is the value in effect).
/** @param {number} cur the value in effect @param {number} y @param {number} dir @param {number} step @returns {number} */
export function stepOrHold(cur, y, dir, step) {
  if (dir === 0) return y;
  if (y === cur) return cur + dir * step;
  return Math.sign(y - cur) === -dir ? cur : y;
}
