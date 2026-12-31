// config.js — every constant of Hammerfall Sheet in one place: canvas, sheet
// geometry, team colours, ice conditions, opponent skips, cameras and the
// four shot calls. No logic here.
//
// v2 note: the curl is deliberately strong. In round 1 the stone bent only
// ~16px on its way home, so the title mechanic was invisible in a screenshot.
// A real draw curls about a metre; at this sheet scale that is ~80px of bend,
// and the aim point sits visibly wide of the button. Sweeping straightens
// that bend and carries the stone, which is exactly the two-lines-apart
// picture the game is named for.

export const W = 1280;
export const H = 800;

// Screen layout: scoreboard on top, control panel at the bottom, arena between.
export const HUD_H = 96;
export const PANEL_Y = 676;
export const ARENA = { x: 0, y: HUD_H, w: W, h: PANEL_Y - HUD_H, cx: 640, cy: 386 };

// The sheet, seen from above, delivery on the left and the house on the right.
// World coordinates never change; cameras only move the view over them.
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

// The 12-foot house is 3.66 m across and 296 px here, so one pixel is 1.24 cm.
// Every centimetre readout in the game is a measured pixel distance times this.
export const CM_PER_PX = 366 / 296;

// Cameras: centre of view in world coordinates plus zoom. SHEET is the whole
// rink; DELIVERY sits over the hack; HOUSE sits over the rings. During a
// slide the delivery camera follows the stone unless the player locked a
// camera with C, and the view returns to SHEET when the stone stops.
export const CAMERAS = {
  sheet:    { label: 'SHEET',    scale: 1.0,  cx: 640, cy: 386 },
  delivery: { label: 'DELIVERY', scale: 1.9,  cx: 340, cy: 385 },
  house:    { label: 'HOUSE',    scale: 1.8,  cx: 990, cy: 385 },
  // Between ends the view pulls in tight on the house and its counting
  // stones, with the score table over the empty delivery end — the frame
  // is about the end that just finished and the one coming, not half a
  // sheet of empty ice. Not in CAMERA_ORDER: C still cycles the three
  // playing cameras, and play returns to SHEET for the next throw.
  end:      { label: 'END',      scale: 1.38, cx: 888, cy: 398 },
};
export const CAMERA_ORDER = ['sheet', 'delivery', 'house'];

export const TEAMS = {
  red:  { key: 'red',  name: 'RED',  main: '#d7263d', dark: '#8f1224', light: '#ff7a8a' },
  gold: { key: 'gold', name: 'GOLD', main: '#f2a007', dark: '#9a6400', light: '#ffd166' },
};
export const other = (team) => (team === 'red' ? 'gold' : 'red');

// Ice conditions change only the friction deceleration (px/s^2). Keen ice is
// fast and curls late and hard; heavy ice kills the stone early.
export const ICE = [
  { name: 'KEEN',     friction: 46 },
  { name: 'STANDARD', friction: 58 },
  { name: 'HEAVY',    friction: 72 },
];

// The GOLD skip has a character, and it is not flavour text: it changes which
// call the AI plans (planFor in ai.js) and how much execution error it throws
// with. O cycles the opponent and restarts the match, like I cycles the ice.
export const OPPONENTS = [
  {
    key: 'aggressive', label: 'AGGRESSIVE SKIP',
    blurb: 'hits anything it can see, rarely guards',
    errorScale: 1.25,
  },
  {
    key: 'patient', label: 'PATIENT GUARD SKIP',
    blurb: 'guards its shot stone and waits',
    errorScale: 0.8,
  },
  {
    key: 'artist', label: 'DRAW ARTIST SKIP',
    blurb: 'freezes and draws instead of hitting',
    errorScale: 1.0,
  },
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
  curlAccel: 72,           // peak lateral acceleration from rotation, px/s^2
  restitution: 0.92,       // stone-on-stone bounciness
  sweepFrictionFactor: 0.8,  // sweeping carries the stone ~20% farther
  sweepCurlFactor: 0.3,      // and holds the line: ~70% less curl under the brushes
  heatRise: 36,            // brush heat per second of sweeping
  heatFall: 24,            // cooling per second when not sweeping
  advisorSamples: 24,      // simulated deliveries per call in the skip advisor
};

export const SHOT_CALLS = [
  { key: 'guard',   label: 'GUARD',    hint: 'Park a stone in front of the house' },
  { key: 'draw',    label: 'DRAW',     hint: 'Aim wide, curl it onto the button' },
  { key: 'takeout', label: 'TAKE-OUT', hint: 'Hit their shot stone out' },
  { key: 'freeze',  label: 'FREEZE',   hint: 'Stop touching their stone' },
];
