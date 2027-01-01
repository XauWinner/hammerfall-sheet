// config.js — every constant of Hammerfall Sheet v3 in one place: canvas,
// sheet geometry, team colours, ice conditions, the six campaign skips,
// cameras, the four shot calls, the polished-lane constants and the Daily
// Sheet puzzle generator. No game flow here.
//
// v3 (after round 2, 480/6,374): the field sells visible depth — campaign
// rivals, modes, a named mechanic — so v3 makes all of it real. Six named
// skips with genuinely different AI parameters, a seeded Daily Sheet, a
// Blitz shot clock, and the polished lane: ice the brushes have worked
// stays polished for the rest of the end, and the next stone over it runs
// with measurably less friction and less curl (physics.js, LANE below).

export const W = 1280;
export const H = 800;

// Screen layout: scoreboard on top, control panel at the bottom, arena
// between. v3 gives the arena more height so the crowd tiers and boards
// are actually visible around the ice in the sheet camera.
export const HUD_H = 84;
export const PANEL_Y = 688;
export const ARENA = { x: 0, y: HUD_H, w: W, h: PANEL_Y - HUD_H, cx: 640, cy: 386 };

// The sheet, seen from above, delivery on the left and the house on the
// right. World coordinates never change; cameras only move the view.
export const SHEET = {
  iceX: 36, iceY: 118, iceW: 1208, iceH: 534,
  centerY: 385,
  hackX: 150,
  releaseX: 196,
  nearHogX: 318,
  farHogX: 742,
  teeX: 1025,
  backX: 1196,
  sideTop: 152,
  sideBottom: 618,
  house: { x: 1025, y: 385, r: 148 },
  rings: [148, 111, 74, 37],
  stoneR: 16,
};

// The 12-foot house is 3.66 m across and 296 px here: 1 px = 1.24 cm.
export const CM_PER_PX = 366 / 296;

// Cameras: centre of view in world coordinates plus zoom. DELIVERY is
// a real zoom (reviser pass): thrower and stone large at left-centre,
// the aim line running diagonally across the frame toward the house
// inset, so the frame is never half empty ice.
export const CAMERAS = {
  sheet:    { label: 'SHEET',    scale: 1.0,  cx: 640, cy: 386 },
  delivery: { label: 'DELIVERY', scale: 2.35, cx: 308, cy: 425 },
  house:    { label: 'HOUSE',    scale: 1.8,  cx: 990, cy: 385 },
  end:      { label: 'END',      scale: 1.38, cx: 888, cy: 398 },
};
export const CAMERA_ORDER = ['sheet', 'delivery', 'house'];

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

// ---------------------------------------------------------------- campaign
// Six named GOLD skips on a ladder. Every number is wired into the AI
// (ai.js planFor / chooseShot), none of it is flavour:
//   aggression — how readily they hit, even a buried shot stone;
//   guardPref  — how readily they guard their own shot stone / open guarded;
//   drawPref   — how readily they freeze/draw instead of hitting;
//   errorScale — execution error on the chosen line (accuracy);
//   sweepEager — sweepers start earlier (higher speed threshold) when true;
//   searchLevel— how wide/fine the aim-weight search grid is (shot choice);
//   laneRead   — whether the search plans on the polished lane at all.
// Difficulty is monotone up the ladder (reviser pass, measured against a
// fixed baseline skip in verify-v3.mjs): errorScale falls every rung,
// searchLevel rises every rung, sweepers get eager and lane-aware from
// Vera up. Character (the three preferences) stays distinct per skip.
// Beat a skip to unlock the next; progress persists in localStorage.
export const RIVALS = [
  {
    key: 'mabel', name: 'MABEL QUICK', title: 'CLUB CAPTAIN',
    blurb: 'friendly opener — rarely hits',
    aggression: 0.2, guardPref: 0.3, drawPref: 0.65,
    errorScale: 1.6, sweepEager: false, searchLevel: 0, laneRead: false,
    color: '#57b6e8',
  },
  {
    key: 'otto', name: 'OTTO BRANDT', title: 'THE WALL',
    blurb: 'guards everything, waits you out',
    aggression: 0.35, guardPref: 0.95, drawPref: 0.4,
    errorScale: 1.55, sweepEager: false, searchLevel: 1, laneRead: false,
    color: '#7ac74f',
  },
  {
    key: 'vera', name: 'VERA LINDQVIST', title: 'DRAW ARTIST',
    blurb: 'draws around your guard',
    aggression: 0.62, guardPref: 0.55, drawPref: 0.95,
    errorScale: 0.92, sweepEager: true, searchLevel: 2, laneRead: true,
    color: '#b388ff',
  },
  {
    key: 'cassius', name: 'CASSIUS REED', title: 'THE HAMMER',
    blurb: 'hits anything he can see',
    aggression: 0.95, guardPref: 0.2, drawPref: 0.25,
    errorScale: 0.9, sweepEager: true, searchLevel: 3, laneRead: true,
    color: '#ff7a45',
  },
  {
    key: 'ingrid', name: 'INGRID SOLBERG', title: 'ICE READER',
    blurb: 'punishes loose guards',
    aggression: 0.65, guardPref: 0.8, drawPref: 0.65,
    errorScale: 0.58, sweepEager: true, searchLevel: 4, laneRead: true,
    color: '#4fd8c8',
  },
  {
    key: 'auric', name: 'AURIC VALE', title: 'REIGNING CHAMPION',
    blurb: 'hits, guards, draws — precisely',
    aggression: 0.8, guardPref: 0.75, drawPref: 0.8,
    errorScale: 0.22, sweepEager: true, searchLevel: 5, laneRead: true,
    color: '#ffd166',
  },
];
// Back-compat alias: older code/tests spoke of OPPONENTS.
export const OPPONENTS = RIVALS;

// ------------------------------------------------------------------- modes
export const MODES = [
  { key: 'campaign', label: 'CAMPAIGN', hint: 'Climb the 6-skip ladder' },
  { key: 'daily',    label: 'DAILY',    hint: 'One stone, seeded by date' },
  { key: 'blitz',    label: 'BLITZ',    hint: '20-second shot clock' },
];
export const BLITZ_SECONDS = 20;

// Daily Sheet: one stone, a target ring seeded by the calendar date.
// Deterministic per date string (YYYY-MM-DD): same date, same puzzle,
// on every machine. The ring sits in or beside the house so a draw with
// the right curl can finish inside it; two seeded guard stones narrow
// the line. Precision score: 1000 points on the ring centre, losing
// points per centimetre of miss (see dailyScore).
export function dailyPuzzle(dateStr) {
  let s = 2166136261;
  for (const ch of String(dateStr)) {
    s = Math.imul(s ^ ch.charCodeAt(0), 16777619);
  }
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const angle = rnd() * Math.PI * 2;
  const dist = 18 + rnd() * 78;                 // px from the button
  const target = {
    x: Math.round(SHEET.house.x + Math.cos(angle) * dist),
    y: Math.round(SHEET.house.y + Math.sin(angle) * dist * 0.82),
    r: Math.round(44 + rnd() * 22),             // ring radius 44..66 px
  };
  const guards = [
    { x: Math.round(800 + rnd() * 70), y: Math.round(300 + rnd() * 60) },
    { x: Math.round(800 + rnd() * 70), y: Math.round(430 + rnd() * 60) },
  ];
  return { date: String(dateStr), target, guards, turn: rnd() > 0.5 ? 1 : -1 };
}

/** Precision points for a Daily stone finishing distPx from the centre. */
export function dailyScore(distPx) {
  const cm = distPx * CM_PER_PX;
  return Math.max(0, Math.round(1000 - cm * 9));
}

// ------------------------------------------------------------ polished lane
// Ice the brushes have worked stays polished for the rest of the end.
// A stone travelling over polished ice runs with LANE.frictionFactor of
// the normal friction and LANE.curlFactor of the normal curl — it slides
// farther and straighter. Lane points are recorded while sweeping
// (main.js) and indexed on a grid (physics.js laneIndexFrom).
export const LANE = {
  frictionFactor: 0.86,  // 14% less friction on polished ice
  curlFactor: 0.65,      // about a third less curl on polished ice
  // Explicit polished radius (reviser pass): a stone is on the lane only
  // within 17 px of a recorded brush point — a band about one brush-head
  // wide (34 px), not the ~102 px the old 3x3-cell test produced.
  radius: 17,
  cell: 34,              // grid cell (px) for the lane index (= 2 x radius)
  spacing: 15,           // record a lane point every ~15 px of travel
};

// Weight is the player's 0..100 dial; it maps linearly to release speed.
export const WEIGHT = { minSpeed: 190, maxSpeed: 505 };
export const weightToSpeed = (w) =>
  WEIGHT.minSpeed + (WEIGHT.maxSpeed - WEIGHT.minSpeed) * (w / 100);
export const speedToWeight = (v) =>
  ((v - WEIGHT.minSpeed) / (WEIGHT.maxSpeed - WEIGHT.minSpeed)) * 100;

export const MATCH = {
  stonesPerTeam: 8,
  endChoices: [8, 4],
  curlAccel: 72,
  restitution: 0.92,
  sweepFrictionFactor: 0.8,
  sweepCurlFactor: 0.3,
  heatRise: 36,
  heatFall: 24,
  advisorSamples: 24,
};

export const SHOT_CALLS = [
  { key: 'guard',   label: 'GUARD',    hint: 'Park a stone in front of the house' },
  { key: 'draw',    label: 'DRAW',     hint: 'Aim wide, curl it onto the button' },
  { key: 'takeout', label: 'TAKE-OUT', hint: 'Hit their shot stone out' },
  { key: 'freeze',  label: 'FREEZE',   hint: 'Stop touching their stone' },
];
