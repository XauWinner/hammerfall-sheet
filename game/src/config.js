// config.js — every constant of Hammerfall Sheet in one place: canvas, sheet
// geometry, team colours, ice conditions and the four shot calls. No logic here.

export const W = 1280;
export const H = 800;

// The sheet, seen from above, delivery on the left and the house on the right.
export const SHEET = {
  iceX: 36, iceY: 118, iceW: 1208, iceH: 534, // the ice rectangle
  centerY: 385,                                // centre line
  hackX: 150,                                  // delivery hack
  releaseX: 196,                               // where a delivered stone starts
  nearHogX: 318,
  farHogX: 742,                                // a stone stopping short of here is removed
  teeX: 1025,
  backX: 1196,                                 // back line: through here and out is removed
  sideTop: 152,                                // sidelines for a stone's centre
  sideBottom: 618,
  house: { x: 1025, y: 385, r: 148 },          // 12-foot ring; then 8, 4 and the button
  rings: [148, 111, 74, 37],
  stoneR: 16,
};

export const TEAMS = {
  red:  { key: 'red',  name: 'RED',  main: '#d7263d', dark: '#8f1224', light: '#ff7a8a' },
  gold: { key: 'gold', name: 'GOLD', main: '#f2a007', dark: '#9a6400', light: '#ffd166' },
};
export const other = (team) => (team === 'red' ? 'gold' : 'red');

// Ice conditions change only the friction deceleration (px/s^2).
export const ICE = [
  { name: 'KEEN',     friction: 46 },
  { name: 'STANDARD', friction: 58 },
  { name: 'HEAVY',    friction: 72 },
];

// Weight is the player's 0..100 dial; it maps linearly to release speed.
export const WEIGHT = { minSpeed: 190, maxSpeed: 505 };
export const weightToSpeed = (w) =>
  WEIGHT.minSpeed + (WEIGHT.maxSpeed - WEIGHT.minSpeed) * (w / 100);
export const speedToWeight = (v) =>
  ((v - WEIGHT.minSpeed) / (WEIGHT.maxSpeed - WEIGHT.minSpeed)) * 100;

export const MATCH = {
  stonesPerTeam: 8,
  endChoices: [8, 4],      // full match, or quick match
  curlAccel: 9.2,          // peak lateral acceleration from rotation, px/s^2
  restitution: 0.92,       // stone-on-stone bounciness
  sweepFrictionFactor: 0.82, // a line tool, not a rocket: ~18% less friction
  sweepCurlFactor: 0.7,      // and ~30% less curl while the brushes work
  heatRise: 36,            // brush heat per second of sweeping
  heatFall: 24,            // cooling per second when not sweeping
};

export const SHOT_CALLS = [
  { key: 'guard',   label: 'GUARD',    hint: 'Park a stone in front of the house' },
  { key: 'draw',    label: 'DRAW',     hint: 'Curl it onto the button' },
  { key: 'takeout', label: 'TAKE-OUT', hint: 'Hit their shot stone out' },
  { key: 'freeze',  label: 'FREEZE',   hint: 'Stop touching their stone' },
];
