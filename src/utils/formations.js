// Formations for the Starting XI pitch.
//
// Every formation lists exactly 11 slots. Slot i here is the same slot as
// slotIndex i of a "starting" player, so index 0 is always the goalkeeper.
// x and y are percentages of the pitch box: x 0 = left edge, 100 = right edge,
// y 0 = top (attacking end), 100 = bottom (own goal).
//
// Rows are written from the goalkeeper up to the attack, and inside a row from
// right to left. That order matches the original default layout
// (GK, RB, CB, CB, LB, CDM, CM, CM, RW, ST, LW), which is the "4-1-2-3" formation,
// so players already placed in slots keep a sensible position.

const X_BY_COUNT = {
  1: [50],
  2: [66, 34],
  3: [80, 50, 20],
  4: [86, 62, 38, 14],
  5: [88, 69, 50, 31, 12],
};

const GK_Y = 90;
const FRONT_Y = 14;

function build(id, rows) {
  const all = [["GK"], ...rows];
  const step = (GK_Y - FRONT_Y) / (all.length - 1);
  const slots = [];
  all.forEach((positions, r) => {
    const y = Math.round((GK_Y - r * step) * 10) / 10;
    const xs = X_BY_COUNT[positions.length];
    positions.forEach((pos, i) => slots.push({ pos, x: xs[i], y }));
  });
  return { id, slots };
}

const BACK4 = ["RB", "CB", "CB", "LB"];
const BACK3 = ["CB", "CB", "CB"];
const BACK5 = ["RWB", "CB", "CB", "CB", "LWB"];

export const FORMATIONS = [
  build("4-1-2-3", [BACK4, ["CDM"], ["CM", "CM"], ["RW", "ST", "LW"]]),
  build("4-4-2", [BACK4, ["RM", "CM", "CM", "LM"], ["ST", "ST"]]),
  build("4-3-3", [BACK4, ["CM", "CM", "CM"], ["RW", "ST", "LW"]]),
  build("4-2-3-1", [BACK4, ["CDM", "CDM"], ["RW", "CAM", "LW"], ["ST"]]),
  build("4-5-1", [BACK4, ["RM", "CM", "CM", "CM", "LM"], ["ST"]]),
  build("4-1-4-1", [BACK4, ["CDM"], ["RM", "CM", "CM", "LM"], ["ST"]]),
  build("4-3-2-1", [BACK4, ["CM", "CM", "CM"], ["CAM", "CAM"], ["ST"]]),
  build("4-4-1-1", [BACK4, ["RM", "CM", "CM", "LM"], ["CAM"], ["ST"]]),
  build("4-3-1-2", [BACK4, ["CM", "CM", "CM"], ["CAM"], ["ST", "ST"]]),
  build("4-2-2-2", [BACK4, ["CDM", "CDM"], ["CAM", "CAM"], ["ST", "ST"]]),
  build("4-2-4", [BACK4, ["CM", "CM"], ["RW", "ST", "ST", "LW"]]),
  build("3-5-2", [BACK3, ["RWB", "CM", "CDM", "CM", "LWB"], ["ST", "ST"]]),
  build("3-4-3", [BACK3, ["RM", "CM", "CM", "LM"], ["RW", "ST", "LW"]]),
  build("3-4-1-2", [BACK3, ["RM", "CM", "CM", "LM"], ["CAM"], ["ST", "ST"]]),
  build("3-4-2-1", [BACK3, ["RWB", "CM", "CM", "LWB"], ["CAM", "CAM"], ["ST"]]),
  build("5-3-2", [BACK5, ["CM", "CM", "CM"], ["ST", "ST"]]),
  build("5-4-1", [BACK5, ["RM", "CM", "CM", "LM"], ["ST"]]),
  build("3-1-4-2", [BACK3, ["CDM"], ["RM", "CM", "CM", "LM"], ["ST", "ST"]]),
  build("3-2-4-1", [BACK3, ["CDM", "CDM"], ["RM", "CAM", "CAM", "LM"], ["ST"]]),
  build("3-5-1-1", [BACK3, ["RWB", "CM", "CM", "CM", "LWB"], ["CAM"], ["ST"]]),
  build("3-3-4", [BACK3, ["CM", "CM", "CM"], ["RW", "ST", "ST", "LW"]]),
  build("4-1-3-2", [BACK4, ["CDM"], ["RM", "CM", "LM"], ["ST", "ST"]]),
  build("4-1-2-1-2", [BACK4, ["CDM"], ["CM", "CM"], ["CAM"], ["ST", "ST"]]),
  build("4-2-1-3", [BACK4, ["CDM", "CDM"], ["CAM"], ["RW", "ST", "LW"]]),
  build("5-2-3", [BACK5, ["CM", "CM"], ["RW", "ST", "LW"]]),
  build("5-2-1-2", [BACK5, ["CM", "CM"], ["CAM"], ["ST", "ST"]]),
  build("5-3-1-1", [BACK5, ["CM", "CM", "CM"], ["CAM"], ["ST"]]),
];

export const DEFAULT_FORMATION = "4-1-2-3";

export function getFormation(id) {
  return FORMATIONS.find(f => f.id === id) || FORMATIONS.find(f => f.id === DEFAULT_FORMATION);
}
