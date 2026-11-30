// SPDX-License-Identifier: MPL-2.0
// Portions Copyright © 2026, Daniel Kuschny and Contributors, All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
// Modified to use numeric editor lanes and a standalone lookup function.

/** Standard drum staff positions from alphaTab's MPL-2.0 percussion model.
 * Reference: https://alphatab.net/docs/reference/score/percussionarticulation/
 * alphaTab represents lines AND spaces as staffLine steps (top line = 1).
 * Our editor adds a ledger-line lane above the staff and uses half-line steps.
 * GM instruments without a standard drum-kit position use the middle lane.
 */
const staffLines: Readonly<Record<number, number>> = {
  29: 0,
  30: -2,
  31: 3,
  33: 3,
  34: 3,
  35: 8,
  36: 7,
  37: 3,
  38: 3,
  39: 3,
  40: 3,
  41: 5,
  42: -1,
  43: 6,
  44: 9,
  45: 5,
  46: -1,
  47: 4,
  48: 2,
  49: -2,
  50: 1,
  51: 0,
  52: -3,
  53: 0,
  54: 3,
  55: -2,
  56: 0,
  57: -1,
  59: 0,
  91: 3,
  92: -1,
  93: 0,
  94: 0,
  95: -2,
  96: -3,
  97: -2,
  98: -1,
  99: 1,
  100: 1,
  101: 0,
  102: -1,
  103: -1,
  111: 2,
  112: 1,
  126: 0,
  127: 0,
};
export function drumString(fret: number, editor = false): number {
  const lane = ((staffLines[fret] ?? 3) + 2) / 2;
  return editor ? Math.max(0, Math.min(5.5, lane)) : lane;
}
