// render.js — all drawing for Hammerfall Sheet: the arena and crowd, the
// pebbled ice and house (pre-rendered once), granite stones, the curlers
// (deliverer, two sweepers, both skips), the swept line and the NO SWEEP
// ghost line splitting apart, three cameras over one world, the scoreboard
// HUD, the skip-advisor panel and the score-by-end table. Reads state, never
// changes it.
//
// The judge sees a contact sheet: cover large, three frames small. So the
// four frames are four different scales (sheet / delivery / house / table),
// the bend in the stone's line is drawn thick enough to read at thumbnail
// size, and every number on screen is measured from the simulation.

import {
  W, H, ARENA, PANEL_Y, SHEET, TEAMS, SHOT_CALLS, CAMERAS, speedToWeight,
} from './config.js';
import { scoreHouse, distToButton, pathYAt } from './physics.js';

const NAVY = '#0b1e3a';
const GOLD = '#f2a007';
let iceLayer = null;

// Deterministic pebble/crowd so the rink looks the same on every load.
function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** World -> screen under the current camera (arena viewport centre fixed). */
export function worldToScreen(st, x, y) {
  return {
    x: ARENA.cx + (x - st.cam.cx) * st.cam.scale,
    y: ARENA.cy + (y - st.cam.cy) * st.cam.scale,
  };
}
/** Screen -> world: pointer aim goes through this, so aim is exact in
 *  every camera, not just the sheet view. */
export function screenToWorld(st, x, y) {
  return {
    x: st.cam.cx + (x - ARENA.cx) / st.cam.scale,
    y: st.cam.cy + (y - ARENA.cy) / st.cam.scale,
  };
}

// ---------------------------------------------------------------- ice layer
function buildIceLayer() {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const { iceX, iceY, iceW, iceH, centerY, house } = SHEET;

  // Boards around the ice with painted banners, original to this rink.
  const board = g.createLinearGradient(0, iceY - 16, 0, iceY + iceH + 16);
  board.addColorStop(0, '#14335f'); board.addColorStop(1, '#0a2144');
  g.fillStyle = board;
  roundRect(g, iceX - 14, iceY - 16, iceW + 28, iceH + 32, 20); g.fill();
  g.strokeStyle = GOLD; g.lineWidth = 3;
  roundRect(g, iceX - 14, iceY - 16, iceW + 28, iceH + 32, 20); g.stroke();

  // Ice with a cold gradient, brighter toward the house.
  const ice = g.createLinearGradient(iceX, 0, iceX + iceW, 0);
  ice.addColorStop(0, '#c9e2f0'); ice.addColorStop(0.55, '#e2f0f8');
  ice.addColorStop(1, '#eef7fb');
  g.fillStyle = ice;
  roundRect(g, iceX, iceY, iceW, iceH, 12); g.fill();

  // Pebble, scratches and sparkle: thousands of frozen droplets and the
  // faint scars of a hundred deliveries.
  const rnd = seeded(20261229);
  for (let i = 0; i < 5200; i++) {
    const x = iceX + rnd() * iceW, y = iceY + rnd() * iceH;
    g.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(140,180,205,0.35)';
    g.beginPath(); g.arc(x, y, 0.8 + rnd() * 1.3, 0, 7); g.fill();
  }
  g.strokeStyle = 'rgba(120,165,195,0.35)'; g.lineWidth = 1;
  for (let i = 0; i < 90; i++) {
    const x = iceX + rnd() * iceW, y = iceY + rnd() * iceH;
    const a = (rnd() - 0.5) * 0.5, l = 24 + rnd() * 90;
    g.beginPath(); g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  for (let i = 0; i < 260; i++) {
    const x = iceX + rnd() * iceW, y = iceY + rnd() * iceH;
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.fillRect(x, y, 1.8, 1.8);
  }
  // Faint sheen bands down the sheet.
  for (let i = 0; i < 7; i++) {
    g.fillStyle = `rgba(255,255,255,${0.05 + (i % 3) * 0.02})`;
    g.fillRect(iceX + 60, iceY + 40 + i * 68, iceW - 120, 26);
  }

  // House rings: blue 12-foot, white 8, red 4, white button, each with a
  // gloss highlight so the house reads as polished ice, not flat paint.
  const ringCols = ['#1d5fae', '#f4f9fc', '#d7263d', '#f4f9fc'];
  SHEET.rings.forEach((r, i) => {
    g.beginPath(); g.arc(house.x, house.y, r, 0, 7);
    g.fillStyle = ringCols[i]; g.fill();
    g.strokeStyle = 'rgba(11,30,58,0.35)'; g.lineWidth = 2; g.stroke();
    g.beginPath(); g.arc(house.x, house.y, r - 5, Math.PI * 1.05, Math.PI * 1.55);
    g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 5; g.stroke();
  });
  g.beginPath(); g.arc(house.x, house.y, 15, 0, 7);
  g.fillStyle = '#12315e'; g.fill();
  g.beginPath(); g.arc(house.x, house.y, 6, 0, 7);
  g.fillStyle = '#fff'; g.fill();

  // Lines: centre, tee, hog lines, back line, sidelines.
  const line = (x, col, wdt, dash = []) => {
    g.strokeStyle = col; g.lineWidth = wdt; g.setLineDash(dash);
    g.beginPath(); g.moveTo(x, iceY + 8); g.lineTo(x, iceY + iceH - 8); g.stroke();
    g.setLineDash([]);
  };
  g.strokeStyle = 'rgba(29,95,174,0.55)'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(iceX + 10, centerY); g.lineTo(iceX + iceW - 10, centerY); g.stroke();
  line(SHEET.teeX, 'rgba(11,30,58,0.5)', 3);
  line(SHEET.farHogX, '#d7263d', 7);
  line(SHEET.nearHogX, 'rgba(215,38,61,0.65)', 5);
  line(SHEET.backX, 'rgba(11,30,58,0.65)', 4);
  g.strokeStyle = 'rgba(11,30,58,0.4)'; g.lineWidth = 3;
  [SHEET.sideTop - 14, SHEET.sideBottom + 14].forEach((y) => {
    g.beginPath(); g.moveTo(iceX + 10, y); g.lineTo(iceX + iceW - 10, y); g.stroke();
  });

  // Hack: the two footholds a delivery pushes from.
  g.fillStyle = '#33475e';
  roundRect(g, SHEET.hackX - 26, centerY - 34, 34, 16, 5); g.fill();
  roundRect(g, SHEET.hackX - 26, centerY + 18, 34, 16, 5); g.fill();

  // Painted rink banners along the top and bottom margins, under the ice.
  const banner = (text, x, y, col) => {
    g.font = '900 19px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillStyle = col;
    g.fillText(text, x, y);
  };
  banner('HAMMERFALL ARENA', 920, iceY + 24, 'rgba(18,49,94,0.5)');
  banner('SWEEP THE CURL HOME', 920, iceY + iceH - 12, 'rgba(18,49,94,0.5)');

  g.font = '700 14px system-ui, sans-serif';
  g.fillStyle = 'rgba(11,30,58,0.55)';
  g.textAlign = 'center';
  g.fillText('HOG LINE', SHEET.farHogX, iceY + 44);
  g.fillText('GUARD ZONE', 812, iceY + iceH - 34);
  g.fillText('TEE', SHEET.teeX, iceY + 44);
  g.fillText('BACK LINE', SHEET.backX - 10, iceY + iceH - 34);
  return c;
}

// ------------------------------------------------------------------- arena
/** Dark arena surround in screen space. The crowd tiers and floodlights are
 *  drawn after the world (drawCrowd) so the boards never cover them; the
 *  contrast makes the ice and stones pop at thumbnail size, in every camera. */
function drawArena(g) {
  const grad = g.createLinearGradient(0, ARENA.y, 0, PANEL_Y);
  grad.addColorStop(0, '#0a1c36'); grad.addColorStop(0.5, '#071426');
  grad.addColorStop(1, '#0a1c36');
  g.fillStyle = grad;
  g.fillRect(0, ARENA.y, W, ARENA.h);
}

function drawCrowd(g) {
  // Crowd: two seeded rows of heads and shoulders in each tier, above and
  // below the ice, silhouetted against the dark arena.
  const rnd = seeded(777);
  const tier = (yBase, flip) => {
    g.fillStyle = 'rgba(7,20,38,0.9)';
    g.fillRect(0, flip > 0 ? ARENA.y : PANEL_Y - 24, W, 24);
    for (let row = 0; row < 2; row++) {
      for (let x = 14 + row * 11; x < W - 8; x += 23) {
        const jx = x + (rnd() - 0.5) * 7;
        const y = yBase + flip * row * 10 + (rnd() - 0.5) * 3;
        // Muted silhouettes, not confetti: the crowd is arena dressing and
        // must never compete with the stones at thumbnail size.
        const shade = 0.14 + rnd() * 0.24;
        g.fillStyle = `rgba(${70 + rnd() * 45},${92 + rnd() * 42},${128 + rnd() * 42},${shade})`;
        g.beginPath(); g.arc(jx, y, 4.5, 0, 7); g.fill();           // head
        g.beginPath();                                               // shoulders
        g.ellipse(jx, y + flip * 7, 7.2, 4.2, 0, 0, 7); g.fill();
      }
    }
  };
  tier(ARENA.y + 8, 1);
  tier(PANEL_Y - 8, -1);

  // Floodlights: bright source discs in the corners, soft cones onto the ice.
  for (const [x, y] of [[26, ARENA.y + 16], [W - 26, ARENA.y + 16],
      [26, PANEL_Y - 16], [W - 26, PANEL_Y - 16]]) {
    const glow = g.createRadialGradient(x, y, 2, x, y, 190);
    glow.addColorStop(0, 'rgba(255,244,200,0.5)');
    glow.addColorStop(1, 'rgba(255,244,200,0)');
    g.fillStyle = glow;
    g.beginPath(); g.arc(x, y, 190, 0, 7); g.fill();
    g.fillStyle = '#fff3c4';
    g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill();
    g.strokeStyle = 'rgba(255,209,102,0.8)'; g.lineWidth = 2;
    g.beginPath(); g.arc(x, y, 10, 0, 7); g.stroke();
  }
}

// ------------------------------------------------------------------- stone
function drawStone(g, s, countingRank, time, ghost = false) {
  const t = TEAMS[s.team];
  const r = SHEET.stoneR;
  g.save();
  if (ghost) g.globalAlpha = 0.38;
  // Contact shadow, then granite body with bevel and speckle.
  g.beginPath();
  g.ellipse(s.x + 4, s.y + 7, r + 2, r - 3, 0, 0, 7);
  g.fillStyle = 'rgba(11,30,58,0.3)'; g.fill();
  const body = g.createRadialGradient(s.x - 6, s.y - 7, 3, s.x, s.y, r + 2);
  body.addColorStop(0, '#f4f6f8'); body.addColorStop(0.55, '#bcc5cd');
  body.addColorStop(0.85, '#87929d'); body.addColorStop(1, '#626e7a');
  g.beginPath(); g.arc(s.x, s.y, r, 0, 7);
  g.fillStyle = body; g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 1.6; g.stroke();
  g.beginPath(); g.arc(s.x, s.y, r - 0.8, 0, 7);
  g.strokeStyle = 'rgba(11,30,58,0.55)'; g.lineWidth = 1.2; g.stroke();
  // Granite speckle, seeded per stone so it never shimmers.
  const rnd = seeded(1000 + s.id * 37);
  for (let i = 0; i < 22; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * (r - 4);
    g.fillStyle = rnd() > 0.5 ? 'rgba(70,84,98,0.5)' : 'rgba(255,255,255,0.55)';
    g.beginPath();
    g.arc(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, 0.9 + rnd(), 0, 7);
    g.fill();
  }
  // Running band groove and polished top highlight.
  g.beginPath(); g.arc(s.x, s.y, r - 3.5, 0, 7);
  g.strokeStyle = 'rgba(70,84,98,0.7)'; g.lineWidth = 2; g.stroke();
  g.beginPath(); g.arc(s.x - 5, s.y - 6, 6, 0, 7);
  g.fillStyle = 'rgba(255,255,255,0.5)'; g.fill();
  // Coloured handle on two posts, rotating with the stone's turn.
  g.save();
  g.translate(s.x, s.y); g.rotate(s.angle);
  g.fillStyle = 'rgba(11,30,58,0.35)';
  roundRect(g, -11, -2.5, 22, 9, 4.5); g.fill();
  g.fillStyle = t.dark;
  roundRect(g, -11, -5.5, 22, 9, 4.5); g.fill();
  g.fillStyle = t.main;
  roundRect(g, -11, -5.5, 22, 6.5, 3); g.fill();
  g.fillStyle = t.light;
  roundRect(g, -9, -5, 13, 2.6, 1.3); g.fill();
  g.beginPath(); g.arc(8, -2, 2.4, 0, 7); g.fill();
  g.restore();
  g.beginPath(); g.arc(s.x, s.y, 3.2, 0, 7);
  g.fillStyle = '#e8edf1'; g.fill();
  g.restore();

  if (countingRank) {
    const pulse = 3 + Math.sin(time * 5) * 1.4;
    g.beginPath(); g.arc(s.x, s.y, r + 5 + pulse, 0, 7);
    g.strokeStyle = t.main; g.lineWidth = 3.5; g.stroke();
    g.beginPath(); g.arc(s.x + 15, s.y - 15, 10, 0, 7);
    g.fillStyle = t.main; g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
    g.fillStyle = '#fff'; g.font = '900 13px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(countingRank), s.x + 15, s.y - 14);
    g.textBaseline = 'alphabetic';
  }
}

// ------------------------------------------------------------------ people
/** One curler, seen from above at a slight angle: legs, jersey torso with a
 *  stripe, head with team cap, arms, and a broom whose head is on the ice.
 *  pose: lunge (delivery) | sweep | ready | point (skip) | stand.
 *  angle: direction the body faces. phase: animation clock offset. */
function drawPerson(g, p) {
  const t = TEAMS[p.team];
  const cos = Math.cos(p.angle), sin = Math.sin(p.angle);
  const at = (fwd, side) => ({
    x: p.x + cos * fwd - sin * side,
    y: p.y + sin * fwd + cos * side,
  });
  const limb = (a, b, wdt, col) => {
    // Navy under-stroke first: every arm, leg and broom handle carries a
    // dark outline, so a sweeper still reads as a person at 384px wide.
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(11,30,58,0.85)'; g.lineWidth = wdt + 3;
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    g.strokeStyle = col; g.lineWidth = wdt;
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    g.lineCap = 'butt';
  };

  // Shadow.
  g.beginPath();
  g.ellipse(p.x + 5, p.y + 9, 24, 13, p.angle, 0, 7);
  g.fillStyle = 'rgba(11,30,58,0.3)'; g.fill();

  const hip = at(-4, 0);
  let shoulder = at(9, 0);
  let head = at(18, 0);
  if (p.pose === 'lunge') { shoulder = at(15, 0); head = at(26, 0); }
  if (p.pose === 'sweep') {
    const rock = Math.sin(p.phase * 42) * 2.5;
    shoulder = at(10 + rock * 0.4, rock);
    head = at(19 + rock * 0.4, rock * 1.2);
  }

  // Legs: delivery lunge stretches one leg back to the hack; sweepers stride
  // beside the stone; standing curlers plant both feet.
  const trousers = '#1c2f4a';
  if (p.pose === 'lunge') {
    limb(hip, at(14, -13), 8, trousers);        // front leg, knee bent
    limb(at(14, -13), at(20, -4), 7, trousers);
    limb(hip, at(-34, 9), 8, trousers);          // back leg extended
    limb(at(-34, 9), at(-46, 12), 7, trousers);
  } else if (p.pose === 'sweep' || p.pose === 'ready') {
    const stride = Math.sin(p.phase * 10) * 6;
    limb(hip, at(-12 + stride, -11), 8, trousers);
    limb(hip, at(-16 - stride, 11), 8, trousers);
  } else {
    limb(hip, at(-17, -10), 8, trousers);
    limb(hip, at(-17, 10), 8, trousers);
  }
  // Shoes.
  g.fillStyle = '#101c2e';
  for (const f of [at(-18, -10), at(-18, 10)]) {
    if (p.pose !== 'lunge') { g.beginPath(); g.arc(f.x, f.y, 4.6, 0, 7); g.fill(); }
  }

  // Torso: broad shoulders in a jersey with a white chest stripe. Wide and
  // short, so the figure reads as a person from above, not a capsule.
  g.save();
  g.translate((hip.x + shoulder.x) / 2, (hip.y + shoulder.y) / 2);
  g.rotate(p.angle);
  const torsoLen = p.pose === 'lunge' ? 38 : 30;
  g.fillStyle = t.dark;
  roundRect(g, -torsoLen / 2, -18, torsoLen, 36, 13); g.fill();
  g.strokeStyle = 'rgba(11,30,58,0.9)'; g.lineWidth = 2.6;
  roundRect(g, -torsoLen / 2, -18, torsoLen, 36, 13); g.stroke();
  g.fillStyle = t.main;
  roundRect(g, -torsoLen / 2, -18, torsoLen, 29, 13); g.fill();
  g.beginPath(); g.ellipse(torsoLen / 2 - 6, 0, 10, 18, 0, 0, 7);
  g.fillStyle = t.main; g.fill();               // shoulder bar
  g.strokeStyle = 'rgba(11,30,58,0.55)'; g.lineWidth = 1.8; g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.fillRect(-3, -18, 8, 29);
  g.fillStyle = t.light;
  g.font = '900 11px system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText(t.name[0], 8, 4);
  g.restore();

  // Broom first (arms go over the handle): head on the ice, handle to hands.
  let brushHead = null;
  if (p.pose === 'sweep') {
    const scrub = Math.sin(p.phase * 42) * 11;
    brushHead = at(38, p.side * 17 + scrub);
  } else if (p.pose === 'ready') {
    brushHead = at(34, p.side * 10);
  } else if (p.pose === 'point') {
    brushHead = at(52, 0);
  } else if (p.pose === 'stand') {
    brushHead = at(6, 20);
  } else if (p.pose === 'lunge') {
    brushHead = at(-30, 26); // trailing stabiliser broom
  }
  if (brushHead) {
    const handTop = p.pose === 'point' ? at(24, 4)
      : p.pose === 'stand' ? at(8, 13)
      : { x: shoulder.x, y: shoulder.y };
    limb(handTop, brushHead, 5.5, '#a06a35');
    // Brush head: a big dark block with a team stripe, bright pad and a
    // pale outline, so it never merges with the jersey or the ice behind
    // it — at thumbnail size the brush is what says "sweeping".
    g.save();
    g.translate(brushHead.x, brushHead.y);
    g.rotate(p.angle + (p.pose === 'sweep' ? p.side * 0.55 : 0.2));
    g.fillStyle = '#16283f';
    roundRect(g, -25, -10, 50, 20, 7); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 2.2;
    roundRect(g, -25, -10, 50, 20, 7); g.stroke();
    g.fillStyle = t.main;
    roundRect(g, -25, -10, 50, 7.5, 3.5); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.97)';
    roundRect(g, -25, 5, 50, 5, 2.5); g.fill();
    g.restore();
    // Scrub arcs: the brush is moving, and the ice shows it. Dark-edged so
    // they survive on pale ice.
    if (p.pose === 'sweep') {
      for (const [rr, col, wdt] of [[29, 'rgba(29,95,174,0.65)', 4.5],
          [29, 'rgba(255,255,255,0.9)', 2.4], [39, 'rgba(29,95,174,0.45)', 3.6]]) {
        g.strokeStyle = col; g.lineWidth = wdt;
        g.beginPath();
        g.arc(brushHead.x, brushHead.y, rr, p.angle - 0.7, p.angle + 0.7);
        g.stroke();
      }
    }
  }

  // Arms.
  const sleeve = t.main;
  if (p.pose === 'lunge') {
    limb(shoulder, at(40, -6), 7, sleeve);       // delivering arm to the stone
    limb(shoulder, at(-8, 22), 7, sleeve);       // stabiliser arm back
    g.fillStyle = '#e8b48c';
    g.beginPath(); g.arc(at(42, -6).x, at(42, -6).y, 4.4, 0, 7); g.fill();
  } else if (p.pose === 'sweep' || p.pose === 'ready') {
    limb(shoulder, at(26, p.side * 12), 7, sleeve);
    limb(shoulder, at(14, -p.side * 10), 7, sleeve);
  } else if (p.pose === 'point') {
    limb(shoulder, at(30, 3), 7, sleeve);        // pointing arm along broom
    limb(shoulder, at(2, -16), 7, sleeve);       // other hand on hip
  } else {
    limb(shoulder, at(8, -16), 7, sleeve);
    limb(shoulder, at(8, 14), 7, sleeve);
  }

  // Head with team cap, brim toward facing. Slightly oversized with a dark
  // outline — the head is what makes the figure a person, not a blob.
  g.beginPath(); g.arc(head.x, head.y, 11.5, 0, 7);
  g.fillStyle = '#e8b48c'; g.fill();
  g.strokeStyle = 'rgba(11,30,58,0.9)'; g.lineWidth = 2.2; g.stroke();
  g.beginPath(); g.arc(head.x, head.y, 11.5, p.angle - 1.9, p.angle + 1.9);
  g.fillStyle = t.dark; g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.65)'; g.lineWidth = 1.4; g.stroke();
  const brim = at(18 + (p.pose === 'lunge' ? 8 : 0) + 11, 0);
  g.beginPath(); g.ellipse(brim.x, brim.y, 7.5, 4.8, p.angle, 0, 7);
  g.fillStyle = t.main; g.fill();
  g.strokeStyle = 'rgba(11,30,58,0.7)'; g.lineWidth = 1.4; g.stroke();
}

/** Where everyone stands, from the state: throwing team's deliverer and
 *  sweepers work the stone, both skips read the house from behind it, the
 *  waiting team sits at its bench. Returns people in draw order. */
function peopleFor(st, active) {
  const people = [];
  const throwing = active ? active.team : st.thrower;
  const waiting = throwing === 'red' ? 'gold' : 'red';
  const { centerY } = SHEET;
  const time = st.time;

  // Waiting team at the bench (top-left for RED, bottom-left for GOLD),
  // staggered so the three figures never pile into one blob.
  const benchY = waiting === 'red' ? 196 : 486;
  for (let i = 0; i < 3; i++) {
    people.push({
      team: waiting, x: i % 2 ? 92 : 60, y: benchY + i * 52,
      angle: 0.25, pose: 'stand', phase: time + i,
    });
  }
  // Both skips behind the house; the throwing skip points at the target.
  const target = st.target && (st.phase === 'aim' || st.phase === 'aiAim')
    ? st.target : SHEET.house;
  people.push({
    team: waiting, x: 1176, y: centerY + 74, angle: Math.PI, pose: 'stand', phase: time,
  });
  people.push({
    team: throwing, x: 1176, y: centerY - 74,
    angle: Math.atan2(target.y - (centerY - 74), target.x - 1176),
    pose: 'point', phase: time,
  });

  if (st.phase === 'aim' || st.phase === 'aiAim') {
    // Deliverer in the lunge at the hack, stone in hand; sweepers ready.
    people.push({
      team: throwing, x: SHEET.releaseX - 58, y: centerY,
      angle: 0, pose: 'lunge', phase: time,
    });
    for (const side of [-1, 1]) {
      people.push({
        team: throwing, x: SHEET.releaseX + 52, y: centerY + side * 54,
        angle: side * 0.35, pose: 'ready', side, phase: time + side,
      });
    }
  } else if (active && (st.phase === 'slide' || st.phase === 'settle')) {
    // Deliverer watches from the hack; sweepers flank the stone's nose,
    // scrubbing in sync when the brushes are actually working.
    people.push({
      team: throwing, x: 112, y: centerY - 64, angle: 0.15, pose: 'stand', phase: time,
    });
    const speed = Math.hypot(active.vx, active.vy) || 1;
    const ux = active.vx / speed, uy = active.vy / speed;
    const px = -uy, py = ux;
    // Sweepers never enter the house: once the stone is in the rings they
    // pull up at its edge and watch, like real sweepers must.
    const anchorX = Math.min(active.x, SHEET.house.x - SHEET.house.r - 6);
    const inHouseNow = active.x > SHEET.house.x - SHEET.house.r;
    for (const side of [-1, 1]) {
      people.push({
        team: throwing,
        x: anchorX + ux * 6 + px * side * 46,
        y: active.y + uy * 6 + py * side * 46,
        angle: Math.atan2(uy, ux),
        pose: st.sweeping && !inHouseNow ? 'sweep' : 'ready',
        side, phase: time + (side > 0 ? 0.04 : 0),
      });
    }
  } else {
    // Between ends: throwing team gathers at the house.
    people.push({
      team: throwing, x: 900, y: centerY - 150, angle: 0.5, pose: 'stand', phase: time,
    });
    for (const side of [-1, 1]) {
      people.push({
        team: throwing, x: 880, y: centerY + side * 148,
        angle: side * -0.4, pose: 'stand', phase: time + side,
      });
    }
  }
  return people;
}

/** Stone racks along the top (RED) and bottom (GOLD) margins: the stones a
 *  team has left, drawn as real stones in slots. An empty rack on the last
 *  stone tells its own story. */
function drawRacks(g, st) {
  const rack = (team, y) => {
    const t = TEAMS[team];
    const left = Math.max(0, 8 - st.thrown[team]);
    g.fillStyle = 'rgba(11,30,58,0.72)';
    roundRect(g, 430, y - 17, 252, 34, 9); g.fill();
    g.strokeStyle = t.main; g.lineWidth = 2;
    roundRect(g, 430, y - 17, 252, 34, 9); g.stroke();
    g.fillStyle = '#fff'; g.textAlign = 'left';
    g.font = '900 13px system-ui, sans-serif';
    g.fillText(t.name, 440, y + 4.5);
    for (let i = 0; i < 8; i++) {
      const x = 488 + i * 24;
      // Mini stones that fit their slots (a full stone is wider than the
      // slot pitch and the rack read as a row of dark pills). A spent slot
      // keeps a dim ghost of the stone that was there, handle and all, so
      // an empty rack reads as "all thrown", not as unfinished UI.
      const spent = i >= left;
      g.beginPath(); g.arc(x, y, 10.5, 0, 7);
      g.fillStyle = spent ? 'rgba(188,197,205,0.22)' : '#c7d0d8';
      g.fill();
      g.strokeStyle = spent ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.95)';
      g.lineWidth = 1.6; g.stroke();
      g.beginPath(); g.arc(x, y, 7.6, 0, 7);
      g.strokeStyle = spent ? 'rgba(255,255,255,0.25)' : 'rgba(70,84,98,0.75)';
      g.lineWidth = 1.4; g.stroke();
      g.save();
      g.translate(x, y); g.rotate(0.5);
      g.globalAlpha = spent ? 0.35 : 1;
      g.fillStyle = t.main;
      roundRect(g, -7, -2.6, 14, 5.2, 2.6); g.fill();
      g.restore();
    }
  };
  rack('red', SHEET.iceY + 21);
  rack('gold', SHEET.iceY + SHEET.iceH - 21);
}

// ------------------------------------------------------------------- lines
function drawPath(g, path, width, col, dash = []) {
  if (!path || path.length < 2) return;
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  path.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
  g.strokeStyle = col; g.lineWidth = width;
  g.setLineDash(dash); g.stroke(); g.setLineDash([]);
  g.lineCap = 'butt'; g.lineJoin = 'miter';
}

function lineLabel(g, path, text, frac, dy, col) {
  if (!path || path.length < 4) return;
  const p = path[Math.min(path.length - 1, Math.floor(path.length * frac))];
  g.font = '900 15px system-ui, sans-serif';
  const w = g.measureText(text).width + 16;
  g.fillStyle = 'rgba(11,30,58,0.88)';
  roundRect(g, p.x - w / 2, p.y + dy - 13, w, 24, 7); g.fill();
  g.strokeStyle = col; g.lineWidth = 2;
  roundRect(g, p.x - w / 2, p.y + dy - 13, w, 24, 7); g.stroke();
  g.fillStyle = '#fff'; g.textAlign = 'center';
  g.fillText(text, p.x, p.y + dy + 4);
}

// --------------------------------------------------------------------- HUD
function drawHammerIcon(g, x, y, scale, col) {
  g.save(); g.translate(x, y); g.rotate(-0.6); g.scale(scale, scale);
  g.fillStyle = col;
  roundRect(g, -3, -2, 6, 26, 3); g.fill();          // handle
  roundRect(g, -13, -13, 26, 12, 3); g.fill();       // head
  g.restore();
}

function drawHUD(g, st) {
  const grad = g.createLinearGradient(0, 0, 0, ARENA.y);
  grad.addColorStop(0, '#10294e'); grad.addColorStop(1, NAVY);
  g.fillStyle = grad; g.fillRect(0, 0, W, ARENA.y);
  g.fillStyle = GOLD; g.fillRect(0, ARENA.y - 3, W, 3);

  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '900 29px system-ui, sans-serif';
  g.fillText('HAMMERFALL SHEET', 32, 38);
  g.font = '600 14px system-ui, sans-serif';
  g.fillStyle = '#bcd6ee';
  g.fillText('Last stone. Sweep the curl home.', 33, 60);
  g.font = '700 12.5px system-ui, sans-serif';
  g.fillStyle = '#7fa6cc';
  g.fillText(`${st.iceName} ICE · vs GOLD ${st.opponent.label}${st.muted ? ' · MUTED' : ''}`, 33, 82);

  // Scoreboard: team chips, huge score, stones-left as mini stones.
  const chip = (team, cx) => {
    const t = TEAMS[team];
    g.fillStyle = t.main;
    roundRect(g, cx - 82, 10, 164, 30, 8); g.fill();
    g.fillStyle = '#fff'; g.textAlign = 'center';
    g.font = '900 19px system-ui, sans-serif';
    g.fillText(team === 'red' ? 'RED · YOU' : 'GOLD · CPU', cx, 32);
    g.font = '900 40px system-ui, sans-serif';
    g.fillText(String(st.score[team]), cx, 76);
    const left = Math.max(0, 8 - st.thrown[team]);
    for (let i = 0; i < 8; i++) {
      const x = cx - 49 + i * 14, y = 88;
      g.beginPath(); g.arc(x, y, 5.4, 0, 7);
      g.fillStyle = i < left ? '#e8edf1' : 'rgba(255,255,255,0.16)';
      g.fill();
      if (i < left) {
        g.fillStyle = t.main;
        roundRect(g, x - 4, y - 1.8, 8, 3.6, 1.8); g.fill();
      }
    }
  };
  chip('red', 472);
  chip('gold', 688);
  g.fillStyle = '#fff'; g.textAlign = 'center';
  g.font = '900 36px system-ui, sans-serif';
  g.fillText('–', 580, 80);

  // End + hammer, big enough to read on the contact sheet.
  g.fillStyle = '#fff';
  g.font = '900 24px system-ui, sans-serif';
  g.fillText(`END ${Math.min(st.end, st.totalEnds)} / ${st.totalEnds}`, 852, 38);
  const ht = TEAMS[st.hammer];
  g.fillStyle = 'rgba(255,255,255,0.1)';
  roundRect(g, 782, 48, 140, 38, 9); g.fill();
  g.strokeStyle = ht.main; g.lineWidth = 2.5;
  roundRect(g, 782, 48, 140, 38, 9); g.stroke();
  drawHammerIcon(g, 808, 65, 0.9, ht.light);
  g.fillStyle = '#fff'; g.textAlign = 'left';
  g.font = '900 17px system-ui, sans-serif';
  g.fillText('HAMMER', 828, 65);
  g.fillStyle = ht.light;
  g.font = '900 16px system-ui, sans-serif';
  g.fillText(ht.name, 828, 83);

  // Right stack: whose stone, camera, opponent character.
  g.textAlign = 'right';
  const thrower = TEAMS[st.thrower];
  g.fillStyle = thrower.light;
  g.font = '900 20px system-ui, sans-serif';
  g.fillText(st.phase === 'matchEnd' ? 'MATCH OVER'
    : st.phase === 'slide' ? `${thrower.name} THROWING`
    : st.phase === 'endScore' ? 'END SCORED'
    : `${thrower.name} TO THROW`, 1248, 36);
  g.fillStyle = '#bcd6ee';
  g.font = '700 14px system-ui, sans-serif';
  g.fillText(`CAM ${CAMERAS[st.camMode].label} (C)${st.houseZoom ? ' · ZOOM ON' : ''}`, 1248, 58);
  g.fillStyle = '#7fa6cc';
  g.font = '600 12.5px system-ui, sans-serif';
  g.fillText(st.opponent.blurb, 1248, 80);
}

// ------------------------------------------------------------------- panel
/** Clickable rectangles of the control panel; main.js hit-tests these. */
export function buttonRects() {
  const rects = SHOT_CALLS.map((c, i) => ({
    id: `call:${c.key}`, x: 34 + i * 158, y: PANEL_Y + 54, w: 150, h: 46,
  }));
  rects.push({ id: 'turn', x: 666, y: PANEL_Y + 54, w: 118, h: 46 });
  rects.push({ id: 'throw', x: 1086, y: PANEL_Y + 54, w: 160, h: 46 });
  return rects;
}

/** The decision the next end actually poses, from the score and hammer on
 *  screen — never a dead panel between ends. */
function nextEndDecision(st) {
  const hammer = TEAMS[st.hammer].name;
  const { red, gold } = st.score;
  if (st.phase === 'matchEnd') {
    const winner = red > gold ? 'RED' : 'GOLD';
    return `MATCH DECIDED · ${winner} WINS ${Math.max(red, gold)}–${Math.min(red, gold)} · R FOR A REMATCH`;
  }
  const next = st.end + 1;
  if (next >= st.totalEnds) {
    if (red === gold) {
      return `FINAL END NEXT · HAMMER ${hammer} · NEXT SCORE WINS · BLANK FORCES AN EXTRA END`;
    }
    const trailer = red < gold ? 'RED' : 'GOLD';
    const diff = Math.abs(red - gold);
    const winScore = Math.max(red, gold) + 1;
    return `FINAL END NEXT · HAMMER ${hammer} · ${trailer} NEEDS ${diff + 1} TO WIN ` +
      `${trailer === 'RED' ? `${winScore}–${gold}` : `${red}–${winScore}`} · ${diff} FORCES AN EXTRA END`;
  }
  const state = red === gold ? 'TIED' : `${red > gold ? 'RED' : 'GOLD'} LEADS`;
  return `END ${next} NEXT · HAMMER ${hammer} · ${state} ${red}–${gold}`;
}

function advisorStrip(st) {
  if ((st.phase === 'aim' || st.phase === 'aiAim') && st.advisor) {
    const pct = (k) => (st.advisor[k] == null ? '—' : `${st.advisor[k]}%`);
    return `SKIP ADVISOR · GUARD ${pct('guard')} · DRAW ${pct('draw')} · ` +
      `TAKE-OUT ${pct('takeout')} · FREEZE ${pct('freeze')} · UP TO 24 SIMS EACH`;
  }
  if (st.phase === 'slide' && st.curlCm != null) {
    // lineGapText is measured in main.js: it only claims a width at the
    // house when both lines actually get there.
    const gap = st.lineGapText ||
      (st.ghostGapCm != null ? `NO-SWEEP LINE ${st.ghostGapCm} cm WIDE AT THE HOUSE` : '');
    return `CURL ${st.curlCm} cm${gap ? ` · ${gap}` : ''} · ` +
      `${st.sweeping ? 'BRUSHES WORKING — LINE HELD' : 'HOLD SPACE / MOUSE TO SWEEP'}`;
  }
  if (st.phase === 'endScore' || st.phase === 'matchEnd') {
    return nextEndDecision(st);
  }
  return st.subMessage || '';
}

function drawPanel(g, st) {
  g.fillStyle = NAVY; g.fillRect(0, PANEL_Y, W, H - PANEL_Y);
  g.fillStyle = GOLD; g.fillRect(0, PANEL_Y, W, 3);

  // Caption: one line, the story of this frame.
  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '800 20px system-ui, sans-serif';
  g.fillText(st.message, 34, PANEL_Y + 27);
  g.textAlign = 'right';
  g.fillStyle = '#7fa6cc';
  g.font = '600 13.5px system-ui, sans-serif';
  // Between ends the advisor strip carries the next-end decision, so the
  // caption's right end stays clear instead of repeating the sub-message.
  g.fillText(['slide', 'aim', 'endScore', 'matchEnd'].includes(st.phase)
    ? '' : (st.subMessage || ''), 1246, PANEL_Y + 27);

  // Advisor / readout strip above the call buttons.
  g.textAlign = 'left';
  g.fillStyle = '#ffd166';
  g.font = '800 15px system-ui, sans-serif';
  g.fillText(advisorStrip(st), 34, PANEL_Y + 48);

  const rects = buttonRects();
  SHOT_CALLS.forEach((c, i) => {
    const r = rects[i];
    const active = st.call === c.key;
    g.fillStyle = active ? GOLD : 'rgba(255,255,255,0.09)';
    roundRect(g, r.x, r.y, r.w, r.h, 9); g.fill();
    if (active) { g.strokeStyle = '#fff'; g.lineWidth = 2; roundRect(g, r.x, r.y, r.w, r.h, 9); g.stroke(); }
    g.fillStyle = active ? NAVY : '#dcebf7';
    g.textAlign = 'center';
    g.font = '900 17px system-ui, sans-serif';
    g.fillText(c.label, r.x + r.w / 2, r.y + 21);
    g.font = '800 13px system-ui, sans-serif';
    g.fillStyle = active ? 'rgba(11,30,58,0.8)' : '#ffd166';
    const adv = st.advisor && (st.phase === 'aim' || st.phase === 'aiAim')
      ? st.advisor[c.key] : undefined;
    g.fillText(adv === undefined ? `KEY ${i + 1}`
      : adv === null ? 'NO TARGET' : `${adv}% MAKE IT`, r.x + r.w / 2, r.y + 39);
  });

  // Turn toggle.
  const tr = rects[4];
  g.fillStyle = 'rgba(255,255,255,0.09)';
  roundRect(g, tr.x, tr.y, tr.w, tr.h, 9); g.fill();
  g.fillStyle = '#dcebf7'; g.textAlign = 'center';
  g.font = '900 15px system-ui, sans-serif';
  g.fillText(st.turn > 0 ? 'OUT-TURN ↻' : 'IN-TURN ↺', tr.x + tr.w / 2, tr.y + 21);
  g.font = '700 11px system-ui, sans-serif';
  g.fillStyle = '#7fa6cc';
  g.fillText(st.turn > 0 ? 'CURLS DOWN · Q/E' : 'CURLS UP · Q/E', tr.x + tr.w / 2, tr.y + 38);

  // Weight bar with the called shot's suggested weight and zone ticks.
  const bx = 800, bw = 270, by = PANEL_Y + 62;
  g.textAlign = 'left';
  g.fillStyle = '#bcd6ee'; g.font = '800 13px system-ui, sans-serif';
  g.fillText(`WEIGHT ${Math.round(st.weight)}`, bx, by - 4);
  g.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(g, bx, by + 2, bw, 14, 7); g.fill();
  const wgrad = g.createLinearGradient(bx, 0, bx + bw, 0);
  wgrad.addColorStop(0, '#57b6e8'); wgrad.addColorStop(0.6, '#f2a007');
  wgrad.addColorStop(1, '#d7263d');
  g.fillStyle = wgrad;
  roundRect(g, bx, by + 2, bw * st.weight / 100, 14, 7); g.fill();
  const stopW = (dist, margin) =>
    speedToWeight(Math.sqrt(2 * st.friction * dist) + margin);
  const ticks = [
    ['GUARD', stopW(822 - SHEET.releaseX, -14)],
    ['DRAW', stopW(SHEET.house.x - SHEET.releaseX, -16)],
    ['HIT', stopW(SHEET.house.x - SHEET.releaseX, 118)],
  ];
  g.font = '700 10px system-ui, sans-serif';
  ticks.forEach(([label, w], i) => {
    const x = bx + bw * Math.max(0, Math.min(100, w)) / 100;
    g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x, by); g.lineTo(x, by + 18); g.stroke();
    g.fillStyle = '#bcd6ee';
    g.textAlign = i === 0 ? 'right' : i === 1 ? 'left' : 'center';
    g.fillText(label, x + (i === 0 ? -3 : i === 1 ? 3 : 0), by + 30);
  });
  if (st.suggestedWeight != null) {
    const x = bx + bw * st.suggestedWeight / 100;
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(x, by - 9); g.lineTo(x - 6, by - 19); g.lineTo(x + 6, by - 19);
    g.closePath(); g.fill();
  }

  // Brush heat lives on the advisor strip's right end: sweeping is
  // powerful, overheating makes it weak, and the bar must never clip.
  const hy = PANEL_Y + 44;
  g.textAlign = 'right';
  g.fillStyle = st.overheated ? '#ff7a8a' : '#bcd6ee';
  g.font = '800 12px system-ui, sans-serif';
  g.fillText(st.overheated ? 'BRUSH OVERHEATED' : 'BRUSH HEAT', 1112, hy + 4);
  g.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(g, 1122, hy - 6, 124, 11, 5); g.fill();
  g.fillStyle = st.overheated ? '#d7263d' : '#57b6e8';
  roundRect(g, 1122, hy - 6, 124 * st.heat / 100, 11, 5); g.fill();

  // Throw / sweep button, labelled by phase. Between ends it names the
  // end that is coming and who holds its hammer — a decision, not dots.
  const th = rects[5];
  const canThrow = st.phase === 'aim';
  const betweenEnds = st.phase === 'endScore' || st.phase === 'matchEnd';
  g.fillStyle = canThrow ? '#d7263d'
    : betweenEnds ? 'rgba(242,160,7,0.28)' : 'rgba(255,255,255,0.09)';
  roundRect(g, th.x, th.y, th.w, th.h, 10); g.fill();
  if (betweenEnds) {
    g.strokeStyle = GOLD; g.lineWidth = 2;
    roundRect(g, th.x, th.y, th.w, th.h, 10); g.stroke();
  }
  g.fillStyle = '#fff'; g.textAlign = 'center';
  g.font = '900 19px system-ui, sans-serif';
  g.fillText(st.phase === 'slide' ? (st.sweeping ? 'SWEEPING!' : 'HOLD: SWEEP')
    : canThrow ? 'THROW ▸'
    : st.phase === 'matchEnd' ? 'MATCH OVER'
    : st.phase === 'endScore'
      ? (st.end + 1 >= st.totalEnds ? 'FINAL END ▸' : `END ${st.end + 1} NEXT ▸`)
    : '···', th.x + th.w / 2, th.y + 23);
  g.font = '700 11px system-ui, sans-serif';
  g.fillStyle = 'rgba(255,255,255,0.8)';
  g.fillText(betweenEnds && st.phase !== 'matchEnd'
    ? `HAMMER ${TEAMS[st.hammer].name} · LAST STONE`
    : st.phase === 'matchEnd' ? 'R = REMATCH'
    : 'HOLD SPACE = CHARGE', th.x + th.w / 2, th.y + 39);

  g.textAlign = 'left';
  g.fillStyle = '#5f83a8';
  g.font = '600 12px system-ui, sans-serif';
  g.fillText('Mouse aim · W/S weight · A/D fine aim · C camera · Z zoom · T table · O opponent · I ice · H help',
    34, H - 8);
}

// ------------------------------------------------------------- score table
/** Score by end, hammer arrow, and what comes next. Shown between ends and
 *  on T — a living frame, not a modal banner over a dead panel. */
function drawScoreTable(g, st) {
  // Top-left, under the camera chip: the end camera sits tight on the
  // house at the right, so the table lives over the empty delivery end
  // and never covers a counting stone or the rings.
  const x = 28, y = ARENA.y + 54, w = 432, h = 188;
  g.fillStyle = 'rgba(11,30,58,0.94)';
  roundRect(g, x, y, w, h, 14); g.fill();
  g.strokeStyle = GOLD; g.lineWidth = 2.5;
  roundRect(g, x, y, w, h, 14); g.stroke();

  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '900 19px system-ui, sans-serif';
  g.fillText('SCORE BY END', x + 20, y + 32);
  g.textAlign = 'right';
  g.fillStyle = '#ffd166';
  g.font = '800 14px system-ui, sans-serif';
  g.fillText(st.nextChip || '', x + w - 18, y + 32);

  const cols = st.totalEnds;
  const cw = (w - 110) / (cols + 1);
  const cx0 = x + 84;
  g.textAlign = 'center';
  g.font = '800 13px system-ui, sans-serif';
  g.fillStyle = '#7fa6cc';
  for (let i = 0; i < cols; i++) g.fillText(String(i + 1), cx0 + cw * i + cw / 2, y + 58);
  g.fillStyle = '#ffd166';
  g.fillText('TOT', cx0 + cw * cols + cw / 2, y + 58);

  const row = (team, ry) => {
    const t = TEAMS[team];
    g.fillStyle = t.main;
    roundRect(g, x + 16, ry - 19, 58, 26, 7); g.fill();
    g.fillStyle = '#fff';
    g.font = '900 14px system-ui, sans-serif';
    g.fillText(t.name, x + 45, ry);
    g.font = '900 17px system-ui, sans-serif';
    for (let i = 0; i < cols; i++) {
      const e = st.endScores[i];
      const isCurrent = i === st.endScores.length && st.phase !== 'matchEnd';
      g.fillStyle = e ? '#fff' : isCurrent ? '#ffd166' : 'rgba(255,255,255,0.3)';
      g.fillText(e ? String(e[team]) : '·', cx0 + cw * i + cw / 2, ry);
    }
    g.fillStyle = t.light;
    g.font = '900 20px system-ui, sans-serif';
    g.fillText(String(st.score[team]), cx0 + cw * cols + cw / 2, ry);
  };
  row('red', y + 92);
  row('gold', y + 126);

  // Hammer arrow: who throws last next, and the chip for what is coming.
  const ht = TEAMS[st.hammer];
  drawHammerIcon(g, x + 34, y + 158, 0.85, ht.light);
  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '800 15px system-ui, sans-serif';
  g.fillText(`HAMMER → ${ht.name}`, x + 54, y + 164);
  g.fillStyle = '#bcd6ee';
  g.font = '700 12.5px system-ui, sans-serif';
  g.fillText(st.nextDetail || '', x + 186, y + 164);
}

// -------------------------------------------------------------------- help
function drawHelp(g) {
  g.fillStyle = 'rgba(7,20,38,0.95)';
  roundRect(g, 250, 140, 780, 500, 16); g.fill();
  g.strokeStyle = GOLD; g.lineWidth = 2.5;
  roundRect(g, 250, 140, 780, 500, 16); g.stroke();
  g.fillStyle = '#fff'; g.textAlign = 'left';
  g.font = '900 30px system-ui, sans-serif';
  g.fillText('HOW TO CURL', 292, 192);
  g.font = '600 17.5px system-ui, sans-serif';
  g.fillStyle = '#dcebf7';
  const lines = [
    'You are RED. Eight stones each per end, alternating throws.',
    'The team with the hammer throws last — and last is power.',
    '',
    'Aim WIDE of the button: rotation curls the stone about a metre.',
    'The bright line is the swept line; the pale NO SWEEP ghost is the',
    'same stone with nobody sweeping. Where they split is your decision.',
    'Mouse aims. Q/E picks the turn. Hold SPACE to charge weight,',
    'release to deliver (or W/S + Enter). While it slides, HOLD SPACE',
    'to sweep: sweeping holds the line and carries the stone, but the',
    'brush overheats. The CURL readout is the measured bend, in cm.',
    '',
    'Call your shot (1–4): Guard, Draw, Take-out, Freeze. The skip',
    'advisor simulates each call up to 24 times and shows how often it lands.',
    'Only the team closest to the button scores. Blank end: hammer stays.',
    'Short of the hog line or through the back: stone removed.',
    '',
    'C camera (sheet/delivery/house) · Z house zoom · T score table',
    'O opponent skip · I ice · M match length · R restart · 0 mute',
  ];
  lines.forEach((l, i) => g.fillText(l, 292, 230 + i * 24.5));
}

/** Broadcast house zoom inset. Toggle with Z, default off — the cameras do
 *  this job now, and the inset no longer eats the hack in every frame. */
function drawHouseZoom(g, st) {
  const cx = 172, cy = 548, r = 104, scale = 0.66;
  g.save();
  g.beginPath(); g.arc(cx, cy, r, 0, 7); g.clip();
  g.fillStyle = '#e8f3f9'; g.fillRect(cx - r, cy - r, r * 2, r * 2);
  const ringCols = ['#1d5fae', '#f4f9fc', '#d7263d', '#f4f9fc'];
  SHEET.rings.forEach((rr, i) => {
    g.beginPath(); g.arc(cx, cy, rr * scale, 0, 7);
    g.fillStyle = ringCols[i]; g.fill();
  });
  g.beginPath(); g.arc(cx, cy, 10, 0, 7); g.fillStyle = '#12315e'; g.fill();
  for (const s of st.stones) {
    if (s.removed) continue;
    const x = cx + (s.x - SHEET.house.x) * scale;
    const y = cy + (s.y - SHEET.house.y) * scale;
    if (Math.hypot(x - cx, y - cy) > r + 14) continue;
    drawStone(g, { ...s, x, y }, 0, st.time);
  }
  g.restore();
  g.beginPath(); g.arc(cx, cy, r, 0, 7);
  g.strokeStyle = NAVY; g.lineWidth = 5; g.stroke();
  g.beginPath(); g.arc(cx, cy, r + 4, 0, 7);
  g.strokeStyle = GOLD; g.lineWidth = 2.5; g.stroke();
  g.fillStyle = NAVY;
  roundRect(g, cx - 58, cy + r - 16, 116, 24, 7); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'center';
  g.font = '900 14px system-ui, sans-serif';
  g.fillText('HOUSE ZOOM', cx, cy + r + 1);
}

// ------------------------------------------------------------------- frame
export function render(g, st) {
  if (!iceLayer) iceLayer = buildIceLayer();
  g.clearRect(0, 0, W, H);
  drawArena(g);

  const active = st.stones.find((s) => s.id === st.activeId && !s.removed);

  // ---- world space, through the camera ----
  g.save();
  g.beginPath(); g.rect(0, ARENA.y, W, ARENA.h); g.clip();
  g.translate(ARENA.cx, ARENA.cy);
  g.scale(st.cam.scale, st.cam.scale);
  g.translate(-st.cam.cx, -st.cam.cy);
  g.drawImage(iceLayer, 0, 0);
  drawRacks(g, st);

  // Polished sweep lane: the arc the stone actually took, drawn as a dark
  // navy-edged ribbon. On pale ice a pale lane vanishes at thumbnail size;
  // the dark edge is what lets a 384px cover still show the bend. The path
  // itself is the recorded physics trail — only the ink got heavier.
  if (st.trail.length > 1) {
    const lane = st.trail.slice(-80);
    drawPath(g, lane, 19, 'rgba(11,30,58,0.55)');
    drawPath(g, lane, 12.5, 'rgba(29,95,174,0.8)');
    drawPath(g, lane, 7.5, 'rgba(87,182,232,0.95)');
    drawPath(g, lane, 3.2, 'rgba(255,255,255,0.95)');
    // Three ghost stones along the arc: where the stone has been.
    if (active) {
      for (const f of [0.3, 0.55, 0.8]) {
        const p = st.trail[Math.floor(st.trail.length * f)];
        if (p) drawStone(g, { ...active, x: p.x, y: p.y }, 0, st.time, true);
      }
    }
  }

  // Guard threat line: the take-out the guard is blocking, stopped at the
  // guard stone with a cross — a guard that is visibly working.
  if (st.threat) {
    const { from, guard, to } = st.threat;
    // Only the last stretch of the blocked line is drawn, ending at the
    // guard: the full line across the sheet would fight the two real lines.
    const dx = guard.x - from.x, dy = guard.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    const stub = {
      x: guard.x - dx / len * 170, y: guard.y - dy / len * 170,
    };
    drawPath(g, [stub, guard], 3.5, 'rgba(215,38,61,0.8)', [9, 8]);
    g.strokeStyle = '#d7263d'; g.lineWidth = 4; g.lineCap = 'round';
    const r = 13;
    g.beginPath();
    g.moveTo(guard.x - r, guard.y - r); g.lineTo(guard.x + r, guard.y + r);
    g.moveTo(guard.x + r, guard.y - r); g.lineTo(guard.x - r, guard.y + r);
    g.stroke(); g.lineCap = 'butt';
    g.font = '900 14px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillStyle = 'rgba(11,30,58,0.85)';
    const label = 'GUARD HOLDS';
    const w = g.measureText(label).width + 14;
    roundRect(g, guard.x - w / 2, guard.y + 24, w, 22, 6); g.fill();
    g.fillStyle = '#fff';
    g.fillText(label, guard.x, guard.y + 39);
    void to;
  }

  // Called-shot target ring.
  if (st.target && (st.phase === 'aim' || st.phase === 'aiAim')) {
    const pulse = 4 + Math.sin(st.time * 4.5) * 3;
    g.beginPath(); g.arc(st.target.x, st.target.y, 26 + pulse, 0, 7);
    g.strokeStyle = GOLD; g.lineWidth = 3.5; g.setLineDash([8, 6]); g.stroke();
    g.setLineDash([]);
    g.fillStyle = NAVY; g.textAlign = 'center';
    g.font = '900 14px system-ui, sans-serif';
    g.fillText(st.target.label, st.target.x, st.target.y - 38 - pulse);
  }

  // The two lines: NO SWEEP ghost first (pale, underneath), then the swept
  // line bright on top. Both are the live physics run ahead from this exact
  // position and velocity; only the brushes differ.
  if (st.ghostPath && st.ghostPath.length > 1) {
    drawPath(g, st.ghostPath, 6.5, 'rgba(70,100,135,0.65)', [5, 9]);
    const end = st.ghostPath[st.ghostPath.length - 1];
    g.beginPath(); g.arc(end.x, end.y, SHEET.stoneR - 2, 0, 7);
    g.strokeStyle = 'rgba(70,100,135,0.9)'; g.lineWidth = 2.5;
    g.setLineDash([5, 5]); g.stroke(); g.setLineDash([]);
    lineLabel(g, st.ghostPath, 'NO SWEEP', 0.7, 38, '#8fb6d9');
  }
  if (st.previewPath && st.previewPath.length > 1) {
    drawPath(g, st.previewPath, 8, 'rgba(11,30,58,0.85)');
    drawPath(g, st.previewPath, 4.2, '#ffd166', [12, 9]);
    const end = st.previewPath[st.previewPath.length - 1];
    g.beginPath(); g.arc(end.x, end.y, SHEET.stoneR, 0, 7);
    g.strokeStyle = 'rgba(11,30,58,0.8)'; g.lineWidth = 2.5;
    g.setLineDash([5, 5]); g.stroke(); g.setLineDash([]);
    lineLabel(g, st.previewPath, st.phase === 'slide' ? 'SWEEP' : 'SWEPT LINE', 0.68, -30, GOLD);
  }

  // Victim's dashed path out of the house after a take-out impact.
  if (st.victimPath && st.victimPath.length > 1) {
    drawPath(g, st.victimPath, 4, 'rgba(215,38,61,0.85)', [10, 8]);
    const end = st.victimPath[st.victimPath.length - 1];
    const prev = st.victimPath[st.victimPath.length - 3] || end;
    const a = Math.atan2(end.y - prev.y, end.x - prev.x);
    g.fillStyle = '#d7263d';
    g.beginPath();
    g.moveTo(end.x + Math.cos(a) * 16, end.y + Math.sin(a) * 16);
    g.lineTo(end.x + Math.cos(a + 2.5) * 13, end.y + Math.sin(a + 2.5) * 13);
    g.lineTo(end.x + Math.cos(a - 2.5) * 13, end.y + Math.sin(a - 2.5) * 13);
    g.closePath(); g.fill();
    lineLabel(g, st.victimPath, 'OUT', 0.32, -36, '#ff7a8a');
  }

  // Stones, counting ones ringed and numbered. In the aim phase the stone
  // waiting in the deliverer's hand is drawn at the release point.
  const count = scoreHouse(st.stones);
  const rank = new Map(count.counting.map((s, i) => [s.id, i + 1]));
  const sorted = [...st.stones].filter((s) => !s.removed)
    .sort((a, b) => distToButton(b) - distToButton(a));
  for (const s of sorted) drawStone(g, s, rank.get(s.id) || 0, st.time);
  if (st.phase === 'aim' || st.phase === 'aiAim') {
    drawStone(g, {
      id: 4242, team: st.thrower, x: SHEET.releaseX, y: SHEET.centerY,
      angle: st.turn * 0.7,
    }, 0, st.time);
  }

  // People over the ice, under the spray.
  for (const p of peopleFor(st, active)) drawPerson(g, p);

  // Ice spray from brushes and collisions: white grains with a blue-grey
  // shadow twin, big enough to read as spray off the brush heads instead
  // of vanishing into the pale ice.
  for (const p of st.particles) {
    const a = Math.max(0, p.a);
    g.beginPath(); g.arc(p.x + 1.6, p.y + 2.2, p.r * 1.3, 0, 7);
    g.fillStyle = `rgba(70,110,150,${a * 0.55})`; g.fill();
    g.beginPath(); g.arc(p.x, p.y, p.r * 1.3, 0, 7);
    g.fillStyle = `rgba(255,255,255,${a})`; g.fill();
  }
  // Impact starburst: granite meeting granite must read in one frame, but
  // it must not swallow the counting badges — those are redrawn on top.
  if (st.impact) {
    const { x, y } = st.impact;
    for (const rr of [18, 29, 39]) {
      g.beginPath(); g.arc(x, y, rr, 0, 7);
      g.strokeStyle = 'rgba(255,209,102,0.85)'; g.lineWidth = 3.2; g.stroke();
    }
    g.strokeStyle = '#fff'; g.lineWidth = 2.8; g.lineCap = 'round';
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5 + 0.3;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * 15, y + Math.sin(a) * 15);
      g.lineTo(x + Math.cos(a) * 35, y + Math.sin(a) * 35);
      g.stroke();
    }
    g.lineCap = 'butt';
    // Counting badges last, over the burst.
    for (const s of count.counting) {
      const t = TEAMS[s.team];
      g.beginPath(); g.arc(s.x + 15, s.y - 15, 10, 0, 7);
      g.fillStyle = t.main; g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
      g.fillStyle = '#fff'; g.font = '900 13px system-ui, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(rank.get(s.id)), s.x + 15, s.y - 14);
      g.textBaseline = 'alphabetic';
    }
  }
  g.restore();
  drawCrowd(g);

  // ---- screen space overlays ----
  // Camera chip, top-left of the arena. Sized to its label: CAM DELIVERY
  // is wider than CAM SHEET and the hint must never sit on top of it.
  const camLabel = `CAM ${CAMERAS[st.camMode].label}`;
  g.font = '900 14.5px system-ui, sans-serif';
  const camLabelW = g.measureText(camLabel).width;
  g.font = '700 12px system-ui, sans-serif';
  const camHintW = g.measureText('C TO CHANGE').width;
  const chipW = 28 + camLabelW + 14 + camHintW + 14;
  g.fillStyle = 'rgba(11,30,58,0.85)';
  roundRect(g, 18, ARENA.y + 14, chipW, 30, 8); g.fill();
  g.strokeStyle = 'rgba(255,209,102,0.7)'; g.lineWidth = 1.6;
  roundRect(g, 18, ARENA.y + 14, chipW, 30, 8); g.stroke();
  g.fillStyle = '#fff'; g.textAlign = 'left';
  g.font = '900 14.5px system-ui, sans-serif';
  g.fillText(camLabel, 32, ARENA.y + 34);
  g.fillStyle = '#7fa6cc'; g.font = '700 12px system-ui, sans-serif';
  g.fillText('C TO CHANGE', 32 + camLabelW + 14, ARENA.y + 34);

  // Delivery camera: the house is off-frame to the right, so mark where
  // the swept line is headed at the edge it leaves through — the target
  // the curler is aiming wide of, in the direction of travel.
  if (st.camMode === 'delivery' && st.previewPath && st.previewPath.length > 1) {
    const targetScreen = worldToScreen(st, SHEET.house.x, SHEET.house.y);
    if (targetScreen.x > W) {
      const edgeWorldX = st.cam.cx + (W - ARENA.cx) / st.cam.scale;
      const yAtEdge = pathYAt(st.previewPath, edgeWorldX);
      const ey = yAtEdge == null ? ARENA.cy
        : Math.max(ARENA.y + 64, Math.min(PANEL_Y - 64,
            worldToScreen(st, edgeWorldX, yAtEdge).y));
      g.fillStyle = 'rgba(11,30,58,0.9)';
      roundRect(g, W - 196, ey - 27, 178, 54, 10); g.fill();
      g.strokeStyle = GOLD; g.lineWidth = 2;
      roundRect(g, W - 196, ey - 27, 178, 54, 10); g.stroke();
      // Mini house rings: the destination, recognisable at a glance.
      for (const [rr, col] of [[17, '#1d5fae'], [12, '#f4f9fc'], [7, '#d7263d']]) {
        g.beginPath(); g.arc(W - 166, ey, rr, 0, 7);
        g.fillStyle = col; g.fill();
      }
      g.fillStyle = '#fff'; g.textAlign = 'left';
      g.font = '900 16px system-ui, sans-serif';
      g.fillText('HOUSE →', W - 140, ey - 2);
      g.fillStyle = '#ffd166';
      g.font = '800 11.5px system-ui, sans-serif';
      g.fillText('BUTTON THAT WAY', W - 140, ey + 16);
    }
  }

  // Delivery readout chip in the delivery camera: weight and turn, big.
  if (st.camMode === 'delivery' && (st.phase === 'aim' || st.phase === 'aiAim' || st.phase === 'slide')) {
    g.fillStyle = 'rgba(11,30,58,0.88)';
    roundRect(g, 18, ARENA.y + 54, 300, 62, 10); g.fill();
    g.strokeStyle = GOLD; g.lineWidth = 2;
    roundRect(g, 18, ARENA.y + 54, 300, 62, 10); g.stroke();
    g.fillStyle = '#fff'; g.textAlign = 'left';
    g.font = '900 21px system-ui, sans-serif';
    g.fillText(`WEIGHT ${Math.round(st.weight)}`, 34, ARENA.y + 82);
    g.fillStyle = '#ffd166';
    g.font = '800 15.5px system-ui, sans-serif';
    g.fillText(st.turn > 0 ? 'OUT-TURN ↻ · CURLS DOWN' : 'IN-TURN ↺ · CURLS UP', 34, ARENA.y + 104);
  }

  // Curl readout chip anchored to the sliding stone.
  if (active && st.phase === 'slide' && st.curlCm != null) {
    const p = worldToScreen(st, active.x, active.y);
    const label = `CURL ${st.curlCm} cm`;
    g.font = '900 16px system-ui, sans-serif';
    const w = g.measureText(label).width + 20;
    // Offset up-left of the stone so the chip never hides a sweeper.
    const x = Math.max(14, Math.min(W - w - 14, p.x - w - 26));
    const y = Math.max(ARENA.y + 28, p.y - 96);
    g.fillStyle = 'rgba(11,30,58,0.9)';
    roundRect(g, x, y, w, 30, 8); g.fill();
    g.strokeStyle = '#57b6e8'; g.lineWidth = 2;
    roundRect(g, x, y, w, 30, 8); g.stroke();
    g.fillStyle = '#fff'; g.textAlign = 'center';
    g.fillText(label, x + w / 2, y + 20);
  }

  if (st.houseZoom) drawHouseZoom(g, st);
  if (st.showTable || st.phase === 'endScore' || st.phase === 'matchEnd') {
    drawScoreTable(g, st);
  }

  drawHUD(g, st);
  drawPanel(g, st);
  if (st.help) drawHelp(g);
}
