// render.js — all drawing for Hammerfall Sheet v3: tiered crowd arena
// with boards and floodlights, textured reflective ice, granite stones,
// proportional curlers with real brooms, the glowing polished lane, the
// swept line and NO SWEEP ghost splitting apart, three cameras, a clean
// HUD (no stone racks, no watermark, no tiny labels), mode chips, the
// campaign ladder, the Daily target ring and the Blitz shot clock.
// Reads state, never changes it.
//
// v3 render rules from the round-2 verdict: people must read as people
// (not fallen blobs), the brush head is a broom (not a black slab), the
// stone is granite (not a pill), text is big enough to read at 768px,
// and the cover carries its stakes in large type.

import {
  W, H, ARENA, PANEL_Y, SHEET, TEAMS, SHOT_CALLS, CAMERAS, MODES, RIVALS,
  speedToWeight,
} from './config.js';
import { scoreHouse, distToButton, pathYAt } from './physics.js';

const NAVY = '#0b1e3a';
const GOLD = '#f2a007';
let iceLayer = null;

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

export function worldToScreen(st, x, y) {
  return {
    x: ARENA.cx + (x - st.cam.cx) * st.cam.scale,
    y: ARENA.cy + (y - st.cam.cy) * st.cam.scale,
  };
}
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

  // Ad boards around the ice: alternating navy / gold / red panels with a
  // gold trim — arena dressing with no tiny words to squint at.
  const boardCols = ['#12315e', '#f2a007', '#8f1224', '#1d5fae'];
  const bw = 151;
  for (let i = 0; i * bw < iceW + 28; i++) {
    g.fillStyle = boardCols[i % boardCols.length];
    g.fillRect(iceX - 14 + i * bw, iceY - 16, bw - 3, 13);
    g.fillStyle = boardCols[(i + 2) % boardCols.length];
    g.fillRect(iceX - 14 + i * bw, iceY + iceH + 3, bw - 3, 13);
  }
  g.fillStyle = '#0a2144';
  g.fillRect(iceX - 14, iceY - 3, 11, iceH + 6);
  g.fillRect(iceX + iceW + 3, iceY - 3, 11, iceH + 6);
  g.strokeStyle = GOLD; g.lineWidth = 3;
  roundRect(g, iceX - 14, iceY - 16, iceW + 28, iceH + 32, 18); g.stroke();

  // Ice: cold gradient, brighter toward the house, with a soft vertical
  // falloff so the sheet feels lit from above rather than flat-filled.
  const ice = g.createLinearGradient(iceX, 0, iceX + iceW, 0);
  ice.addColorStop(0, '#b9d9ec'); ice.addColorStop(0.5, '#dceef8');
  ice.addColorStop(1, '#f2f9fd');
  g.fillStyle = ice;
  roundRect(g, iceX, iceY, iceW, iceH, 12); g.fill();
  const shade = g.createLinearGradient(0, iceY, 0, iceY + iceH);
  shade.addColorStop(0, 'rgba(29,95,174,0.16)');
  shade.addColorStop(0.5, 'rgba(255,255,255,0)');
  shade.addColorStop(1, 'rgba(29,95,174,0.16)');
  g.fillStyle = shade;
  roundRect(g, iceX, iceY, iceW, iceH, 12); g.fill();

  // Pebble, scratches, sparkle.
  const rnd = seeded(20261229);
  for (let i = 0; i < 6200; i++) {
    const x = iceX + rnd() * iceW, y = iceY + rnd() * iceH;
    g.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.55)' : 'rgba(120,165,195,0.4)';
    g.beginPath(); g.arc(x, y, 0.8 + rnd() * 1.4, 0, 7); g.fill();
  }
  g.strokeStyle = 'rgba(110,155,190,0.4)'; g.lineWidth = 1;
  for (let i = 0; i < 110; i++) {
    const x = iceX + rnd() * iceW, y = iceY + rnd() * iceH;
    const a = (rnd() - 0.5) * 0.5, l = 24 + rnd() * 100;
    g.beginPath(); g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  for (let i = 0; i < 320; i++) {
    const x = iceX + rnd() * iceW, y = iceY + rnd() * iceH;
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.fillRect(x, y, 2, 2);
  }
  // Diagonal reflection sheen: two broad light bands raking the sheet,
  // plus a bright pool under the house where the floodlights land.
  g.save();
  roundRect(g, iceX, iceY, iceW, iceH, 12); g.clip();
  for (const [x0, wdt, a] of [[180, 210, 0.13], [620, 150, 0.1], [980, 240, 0.12]]) {
    const sheen = g.createLinearGradient(x0, iceY, x0 + wdt, iceY + iceH);
    sheen.addColorStop(0, 'rgba(255,255,255,0)');
    sheen.addColorStop(0.5, `rgba(255,255,255,${a})`);
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = sheen;
    g.beginPath();
    g.moveTo(x0, iceY + iceH); g.lineTo(x0 + wdt * 0.45, iceY);
    g.lineTo(x0 + wdt, iceY); g.lineTo(x0 + wdt * 0.55, iceY + iceH);
    g.closePath(); g.fill();
  }
  const pool = g.createRadialGradient(house.x, house.y, 30, house.x, house.y, 300);
  pool.addColorStop(0, 'rgba(255,255,255,0.35)');
  pool.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = pool;
  g.fillRect(house.x - 300, house.y - 300, 600, 600);
  g.restore();

  // House rings with gloss.
  const ringCols = ['#1d5fae', '#f4f9fc', '#d7263d', '#f4f9fc'];
  SHEET.rings.forEach((r, i) => {
    g.beginPath(); g.arc(house.x, house.y, r, 0, 7);
    g.fillStyle = ringCols[i]; g.fill();
    g.strokeStyle = 'rgba(11,30,58,0.4)'; g.lineWidth = 2; g.stroke();
    g.beginPath(); g.arc(house.x, house.y, r - 6, Math.PI * 1.02, Math.PI * 1.58);
    g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = 6; g.stroke();
  });
  g.beginPath(); g.arc(house.x, house.y, 15, 0, 7);
  g.fillStyle = '#12315e'; g.fill();
  g.beginPath(); g.arc(house.x, house.y, 6, 0, 7);
  g.fillStyle = '#fff'; g.fill();

  // Lines only — no painted words on the ice.
  const line = (x, col, wdt) => {
    g.strokeStyle = col; g.lineWidth = wdt;
    g.beginPath(); g.moveTo(x, iceY + 8); g.lineTo(x, iceY + iceH - 8); g.stroke();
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

  // Hack footholds.
  g.fillStyle = '#5a7186';
  roundRect(g, SHEET.hackX - 24, centerY - 30, 30, 13, 4); g.fill();
  roundRect(g, SHEET.hackX - 24, centerY + 17, 30, 13, 4); g.fill();
  return c;
}

// ------------------------------------------------------------------- arena
function drawArena(g) {
  const grad = g.createLinearGradient(0, ARENA.y, 0, PANEL_Y);
  grad.addColorStop(0, '#0d2242'); grad.addColorStop(0.5, '#071426');
  grad.addColorStop(1, '#0d2242');
  g.fillStyle = grad;
  g.fillRect(0, ARENA.y, W, ARENA.h);
}

/** Tiered crowd stands above and below the ice, floodlight glow and
 *  cones. Drawn in screen space after the world so the boards never
 *  cover the crowd, in every camera. */
function drawCrowd(g, time) {
  const rnd = seeded(777);
  const stand = (y0, flip) => {
    // Three raked tiers, each a seat band with a row of heads/shoulders.
    for (let tier = 0; tier < 3; tier++) {
      const ty = flip > 0 ? y0 + tier * 11 : y0 - tier * 11 - 11;
      g.fillStyle = ['#122c50', '#0f2748', '#0b1e3a'][tier];
      g.fillRect(0, ty, W, 11);
      for (let x = 12 + tier * 9; x < W - 6; x += 21) {
        const jx = x + (rnd() - 0.5) * 6;
        const bob = Math.sin(time * 2.2 + jx * 0.05 + tier) * 0.8;
        const y = ty + 5.5 + bob * flip;
        const warm = rnd();
        g.fillStyle = warm > 0.94
          ? 'rgba(242,160,7,0.75)'
          : warm > 0.88 ? 'rgba(215,38,61,0.7)'
          : `rgba(${95 + rnd() * 45},${118 + rnd() * 38},${150 + rnd() * 38},0.62)`;
        g.beginPath(); g.arc(jx, y, 4.1, 0, 7); g.fill();          // head
        g.beginPath();                                              // shoulders
        g.ellipse(jx, y + flip * 5.5, 6.4, 3.2, 0, 0, 7); g.fill();
      }
    }
    // Gold rail at the front of the stand.
    g.fillStyle = GOLD;
    g.fillRect(0, flip > 0 ? y0 + 33 : y0 - 2, W, 2.5);
  };
  stand(ARENA.y, 1);
  stand(PANEL_Y, -1);

  // Floodlights: source discs in the corners, glow, and soft cones
  // raking down onto the ice.
  for (const [x, y, tx] of [[30, ARENA.y + 14, 420], [W - 30, ARENA.y + 14, W - 420],
      [30, PANEL_Y - 14, 420], [W - 30, PANEL_Y - 14, W - 420]]) {
    const cone = g.createLinearGradient(x, y, tx, ARENA.cy);
    cone.addColorStop(0, 'rgba(255,244,200,0.16)');
    cone.addColorStop(1, 'rgba(255,244,200,0)');
    g.fillStyle = cone;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(tx - 130, ARENA.cy + (y < ARENA.cy ? 150 : -150));
    g.lineTo(tx + 130, ARENA.cy + (y < ARENA.cy ? 150 : -150));
    g.closePath(); g.fill();
    const glow = g.createRadialGradient(x, y, 2, x, y, 170);
    glow.addColorStop(0, 'rgba(255,244,200,0.55)');
    glow.addColorStop(1, 'rgba(255,244,200,0)');
    g.fillStyle = glow;
    g.beginPath(); g.arc(x, y, 170, 0, 7); g.fill();
    g.fillStyle = '#fff3c4';
    g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill();
    g.strokeStyle = 'rgba(255,209,102,0.9)'; g.lineWidth = 2;
    g.beginPath(); g.arc(x, y, 10.5, 0, 7); g.stroke();
  }
}

// ------------------------------------------------------------------- stone
/** Granite stone, drawn a touch larger than its physics radius so the
 *  bevel, running band and handle read at thumbnail size. Handle: two
 *  posts and a grip bar, sized like a real curling handle — not a pill. */
function drawStone(g, s, countingRank, time, ghost = false) {
  const t = TEAMS[s.team];
  // Counting stones are drawn larger so the stones that matter read at
  // thumbnail size; the rank badge and pulse ring sit on top of that.
  const r = SHEET.stoneR + 2.5 + (countingRank ? 3.5 : 0);
  g.save();
  if (ghost) g.globalAlpha = 0.35;
  // Contact shadow: a tight dark ellipse where granite meets ice, plus
  // a softer cast shadow — the stone sits ON the sheet, not over it.
  g.beginPath();
  g.ellipse(s.x + 5, s.y + 8, r + 3, r - 3, 0, 0, 7);
  g.fillStyle = 'rgba(11,30,58,0.30)'; g.fill();
  g.beginPath();
  g.ellipse(s.x + 1.5, s.y + r * 0.62, r * 0.92, r * 0.34, 0, 0, 7);
  g.fillStyle = 'rgba(11,30,58,0.48)'; g.fill();
  // Bevel: dark outer ring, granite body, polished top plate.
  g.beginPath(); g.arc(s.x, s.y, r, 0, 7);
  g.fillStyle = '#4c5865'; g.fill();
  const body = g.createRadialGradient(s.x - 6, s.y - 7, 3, s.x, s.y, r);
  body.addColorStop(0, '#f7f9fb'); body.addColorStop(0.5, '#c3ccd4');
  body.addColorStop(0.85, '#8d99a5'); body.addColorStop(1, '#67727e');
  g.beginPath(); g.arc(s.x, s.y, r - 2, 0, 7);
  g.fillStyle = body; g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 1.6;
  g.beginPath(); g.arc(s.x, s.y, r - 0.8, 0, 7); g.stroke();
  const rnd = seeded(1000 + s.id * 37);
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * (r - 5);
    g.fillStyle = rnd() > 0.5 ? 'rgba(70,84,98,0.55)' : 'rgba(255,255,255,0.6)';
    g.beginPath();
    g.arc(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, 0.9 + rnd() * 1.1, 0, 7);
    g.fill();
  }
  g.beginPath(); g.arc(s.x, s.y, r - 5, 0, 7);
  g.strokeStyle = 'rgba(70,84,98,0.75)'; g.lineWidth = 2.2; g.stroke();
  g.beginPath(); g.arc(s.x, s.y, 10.5, 0, 7);
  g.fillStyle = 'rgba(232,237,241,0.9)'; g.fill();
  g.strokeStyle = 'rgba(70,84,98,0.5)'; g.lineWidth = 1.4; g.stroke();
  g.beginPath(); g.arc(s.x - 5, s.y - 6, 5.5, 0, 7);
  g.fillStyle = 'rgba(255,255,255,0.55)'; g.fill();
  // Handle: posts + grip, rotating with the stone's turn.
  g.save();
  g.translate(s.x, s.y); g.rotate(s.angle);
  g.fillStyle = 'rgba(11,30,58,0.35)';
  roundRect(g, -10, -1, 20, 7, 3.5); g.fill();           // handle shadow
  g.fillStyle = t.dark;
  g.beginPath(); g.arc(-7.5, 0, 3.4, 0, 7); g.fill();   // posts
  g.beginPath(); g.arc(7.5, 0, 3.4, 0, 7); g.fill();
  g.fillStyle = t.main;
  roundRect(g, -10.5, -4, 21, 8, 4); g.fill();          // grip bar
  g.fillStyle = t.light;
  roundRect(g, -8.5, -3.4, 12, 2.8, 1.4); g.fill();     // grip highlight
  g.restore();
  g.beginPath(); g.arc(s.x, s.y, 2.6, 0, 7);
  g.fillStyle = '#e8edf1'; g.fill();
  g.restore();

  if (countingRank) {
    const pulse = 3 + Math.sin(time * 5) * 1.4;
    g.beginPath(); g.arc(s.x, s.y, r + 5 + pulse, 0, 7);
    g.strokeStyle = t.main; g.lineWidth = 3.5; g.stroke();
    g.beginPath(); g.arc(s.x + 16, s.y - 16, 11, 0, 7);
    g.fillStyle = t.main; g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
    g.fillStyle = '#fff'; g.font = '900 14px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(countingRank), s.x + 16, s.y - 15);
    g.textBaseline = 'alphabetic';
  }
}

// ------------------------------------------------------------------ people
/** One curler from above, proportional: head, jersey torso with stripe,
 *  striding legs, arms, and a real broom — slim handle, brush head
 *  34x11 with bristles on the ice. pose: lunge|sweep|ready|point|stand. */
function drawPerson(g, p) {
  // Curlers are drawn 1.6-2x their old size in the cover and delivery
  // frames (peopleFor sets p.scale per camera) so they read as people
  // with brooms at thumbnail size, not as fallen blobs.
  const scale = p.scale || 1;
  if (scale !== 1) {
    g.save();
    g.translate(p.x, p.y);
    g.scale(scale, scale);
    g.translate(-p.x, -p.y);
  }
  const t = TEAMS[p.team];
  const cos = Math.cos(p.angle), sin = Math.sin(p.angle);
  const at = (fwd, side) => ({
    x: p.x + cos * fwd - sin * side,
    y: p.y + sin * fwd + cos * side,
  });
  const limb = (a, b, wdt, col) => {
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(11,30,58,0.85)'; g.lineWidth = wdt + 2.6;
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    g.strokeStyle = col; g.lineWidth = wdt;
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    g.lineCap = 'butt';
  };

  g.beginPath();
  g.ellipse(p.x + 4, p.y + 8, 21, 11, p.angle, 0, 7);
  g.fillStyle = 'rgba(11,30,58,0.3)'; g.fill();

  const hip = at(-4, 0);
  let shoulder = at(8, 0);
  let head = at(16, 0);
  if (p.pose === 'lunge') { shoulder = at(14, 0); head = at(24, 0); }
  if (p.pose === 'sweep') {
    const rock = Math.sin(p.phase * 42) * 2.2;
    shoulder = at(9 + rock * 0.4, rock);
    head = at(17 + rock * 0.4, rock * 1.1);
  }

  const trousers = '#1c2f4a';
  if (p.pose === 'lunge') {
    limb(hip, at(13, -11), 7.5, trousers);
    limb(at(13, -11), at(19, -3), 6.5, trousers);
    limb(hip, at(-32, 8), 7.5, trousers);
    limb(at(-32, 8), at(-44, 11), 6.5, trousers);
    g.fillStyle = '#101c2e';
    for (const f of [at(21, -2), at(-46, 12)]) {
      g.beginPath(); g.arc(f.x, f.y, 4.4, 0, 7); g.fill();
    }
  } else if (p.pose === 'sweep' || p.pose === 'ready') {
    const stride = Math.sin(p.phase * 10) * 5.5;
    limb(hip, at(-11 + stride, -10), 7.5, trousers);
    limb(hip, at(-15 - stride, 10), 7.5, trousers);
    g.fillStyle = '#101c2e';
    for (const f of [at(-13 + stride, -11), at(-17 - stride, 11)]) {
      g.beginPath(); g.arc(f.x, f.y, 4.4, 0, 7); g.fill();
    }
  } else {
    limb(hip, at(-16, -9), 7.5, trousers);
    limb(hip, at(-16, 9), 7.5, trousers);
    g.fillStyle = '#101c2e';
    for (const f of [at(-17, -9), at(-17, 9)]) {
      g.beginPath(); g.arc(f.x, f.y, 4.4, 0, 7); g.fill();
    }
  }

  // Torso: jersey, white stripe, team initial.
  g.save();
  g.translate((hip.x + shoulder.x) / 2, (hip.y + shoulder.y) / 2);
  g.rotate(p.angle);
  const torsoLen = p.pose === 'lunge' ? 34 : 27;
  g.fillStyle = t.dark;
  roundRect(g, -torsoLen / 2, -12, torsoLen, 24, 9); g.fill();
  g.strokeStyle = 'rgba(11,30,58,0.9)'; g.lineWidth = 2.4;
  roundRect(g, -torsoLen / 2, -12, torsoLen, 24, 9); g.stroke();
  g.fillStyle = t.main;
  roundRect(g, -torsoLen / 2, -12, torsoLen, 19, 9); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.fillRect(-2.5, -12, 7, 19);
  g.fillStyle = '#fff';
  g.font = '900 12px system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText(t.name[0], 8, 4.5);
  g.restore();

  // Broom: handle to the brush head on the ice. Sweepers brush toward
  // the stone's nose (inward), scrubbing side to side.
  // Long broom: the handle reaches well ahead of the sweeper and the
  // brush head works the ice in front of the stone's nose, scrubbing
  // across its line — not beside the sweeper's feet.
  let brushHead = null;
  if (p.pose === 'sweep') {
    const scrub = Math.sin(p.phase * 42) * 10;
    brushHead = at(44, -p.side * 27 + scrub);
  } else if (p.pose === 'ready') {
    brushHead = at(40, -p.side * 20);
  } else if (p.pose === 'point') {
    brushHead = at(52, 0);
  } else if (p.pose === 'stand') {
    brushHead = at(2, 20);
  } else if (p.pose === 'lunge') {
    brushHead = at(-30, 24);
  }
  if (brushHead) {
    const handTop = p.pose === 'point' ? at(22, 3)
      : p.pose === 'stand' ? at(7, 11)
      : p.pose === 'lunge' ? at(-6, 16)
      : { x: shoulder.x, y: shoulder.y };
    limb(handTop, brushHead, 3.6, '#b07a3e');
    g.save();
    g.translate(brushHead.x, brushHead.y);
    g.rotate(p.angle + (p.pose === 'sweep' ? p.side * 0.5 : 0.15));
    // Brush block with a team stripe and a pale bristle pad underneath.
    g.fillStyle = 'rgba(11,30,58,0.35)';
    roundRect(g, -13, -2.5, 28, 9, 3.5); g.fill();
    g.fillStyle = '#24384f';
    roundRect(g, -14, -4.5, 28, 9, 3.5); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 1.6;
    roundRect(g, -14, -4.5, 28, 9, 3.5); g.stroke();
    g.fillStyle = t.main;
    roundRect(g, -14, -4.5, 28, 3.8, 1.8); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.97)';
    roundRect(g, -14, 2, 28, 2.5, 1.2); g.fill();
    g.restore();
    if (p.pose === 'sweep') {
      for (const [rr, col, wdt] of [[23, 'rgba(29,95,174,0.6)', 4],
          [23, 'rgba(255,255,255,0.9)', 2.2]]) {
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
    limb(shoulder, at(38, -5), 6.5, sleeve);
    limb(shoulder, at(-6, 16), 6.5, sleeve);
    g.fillStyle = '#e8b48c';
    const hand = at(40, -5);
    g.beginPath(); g.arc(hand.x, hand.y, 4.2, 0, 7); g.fill();
  } else if (p.pose === 'sweep' || p.pose === 'ready') {
    limb(shoulder, at(24, -p.side * 9), 6.5, sleeve);
    limb(shoulder, at(13, p.side * 8), 6.5, sleeve);
  } else if (p.pose === 'point') {
    limb(shoulder, at(27, 3), 6.5, sleeve);
    limb(shoulder, at(1, -14), 6.5, sleeve);
  } else {
    limb(shoulder, at(7, -14), 6.5, sleeve);
    limb(shoulder, at(7, 12), 6.5, sleeve);
  }

  // Head with team cap, brim toward facing.
  g.beginPath(); g.arc(head.x, head.y, 10, 0, 7);
  g.fillStyle = '#e8b48c'; g.fill();
  g.strokeStyle = 'rgba(11,30,58,0.9)'; g.lineWidth = 2; g.stroke();
  g.beginPath();
  g.arc(head.x, head.y, 10, p.angle + 1.25, p.angle + 5.03);
  g.closePath();
  g.fillStyle = t.dark; g.fill();
  const brimBase = p.pose === 'lunge' ? 24 : 16;
  const brim = at(brimBase + 10, 0);
  g.beginPath(); g.ellipse(brim.x, brim.y, 6.5, 4.2, p.angle, 0, 7);
  g.fillStyle = t.main; g.fill();
  g.strokeStyle = 'rgba(11,30,58,0.7)'; g.lineWidth = 1.3; g.stroke();
  if (scale !== 1) g.restore();
}

/** Where everyone stands. In Daily there is no waiting team or GOLD
 *  skip — one curler, two sweepers, one ring. */
function peopleFor(st, active) {
  const people = [];
  const throwing = active ? active.team : st.thrower;
  const waiting = throwing === 'red' ? 'gold' : 'red';
  const { centerY } = SHEET;
  const time = st.time;
  const daily = st.mode === 'daily';

  // Curler scale per camera: big on the sheet (cover) and bigger still
  // in the delivery zoom; the house/end cameras keep them modest so
  // the counting stones stay the subject. No bench figures in the
  // corner (reviser pass) — only the two skips at the house, clear of
  // the rings.
  const scale = st.camMode === 'delivery' ? 1.3
    : st.camMode === 'sheet' ? 1.65 : 1.15;
  if (!daily && st.camMode === 'sheet') {
    const target = st.target && (st.phase === 'aim' || st.phase === 'aiAim')
      ? st.target : SHEET.house;
    people.push({
      team: waiting, x: 1184, y: centerY + 128, angle: Math.PI,
      pose: 'stand', phase: time, scale: 1.25,
    });
    people.push({
      team: throwing, x: 1184, y: centerY - 128,
      angle: Math.atan2(target.y - (centerY - 128), target.x - 1184),
      pose: 'point', phase: time, scale: 1.25,
    });
  }

  if (st.phase === 'aim' || st.phase === 'aiAim') {
    people.push({
      team: throwing, x: SHEET.releaseX - 82, y: centerY,
      angle: 0, pose: 'lunge', phase: time, scale,
    });
    for (const side of [-1, 1]) {
      people.push({
        team: throwing, x: SHEET.releaseX + 62, y: centerY + side * 58,
        angle: side * 0.3, pose: 'ready', side, phase: time + side, scale,
      });
    }
  } else if (active && (st.phase === 'slide' || st.phase === 'settle')) {
    if (st.camMode === 'sheet') {
      people.push({
        team: throwing, x: 104, y: centerY - 78, angle: 0.15,
        pose: 'stand', phase: time, scale: 1.35,
      });
    }
    const speed = Math.hypot(active.vx, active.vy) || 1;
    const ux = active.vx / speed, uy = active.vy / speed;
    const px = -uy, py = ux;
    const anchorX = Math.min(active.x, SHEET.house.x - SHEET.house.r - 8);
    const inHouseNow = active.x > SHEET.house.x - SHEET.house.r;
    for (const side of [-1, 1]) {
      people.push({
        team: throwing,
        x: anchorX - ux * 6 + px * side * 62,
        y: active.y - uy * 6 + py * side * 62,
        angle: Math.atan2(uy, ux),
        pose: st.sweeping && !inHouseNow ? 'sweep' : 'ready',
        side, phase: time + (side > 0 ? 0.04 : 0), scale,
      });
    }
  }
  // Between ends only the skips stay at the house; the ladder panel
  // carries the story and the ice stays readable.
  return people;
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

function pill(g, x, y, text, col, fontPx = 16) {
  g.font = `900 ${fontPx}px system-ui, sans-serif`;
  const w = g.measureText(text).width + 20;
  g.fillStyle = 'rgba(11,30,58,0.92)';
  roundRect(g, x - w / 2, y - fontPx * 0.85, w, fontPx * 1.7, 8); g.fill();
  g.strokeStyle = col; g.lineWidth = 2;
  roundRect(g, x - w / 2, y - fontPx * 0.85, w, fontPx * 1.7, 8); g.stroke();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, x, y + 1);
  g.textBaseline = 'alphabetic';
  return w;
}

function lineLabel(g, path, text, frac, dy, col) {
  if (!path || path.length < 4) return;
  const p = path[Math.min(path.length - 1, Math.floor(path.length * frac))];
  pill(g, p.x, p.y + dy, text, col, 16);
}

/** Label a line at a fixed world x (mid-sheet), so the pill never
 *  lands inside the house whether the path starts at the hack (aim)
 *  or mid-slide (cover). Falls back to the nearest path point. */
function lineLabelAtX(g, path, text, x, dy, col) {
  if (!path || path.length < 4) return;
  let best = path[0];
  for (const p of path) {
    if (Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
  }
  pill(g, best.x, best.y + dy, text, col, 16);
}

function drawHammerIcon(g, x, y, scale, col) {
  g.save(); g.translate(x, y); g.rotate(-0.6); g.scale(scale, scale);
  g.fillStyle = col;
  roundRect(g, -3, -2, 6, 26, 3); g.fill();
  roundRect(g, -13, -13, 26, 12, 3); g.fill();
  g.restore();
}

// --------------------------------------------------------------------- HUD
/** Clickable rectangles: call buttons, turn, throw, HUD mode chips and,
 *  when the ladder is open, its rival rows. main.js hit-tests these. */
export function buttonRects(st) {
  const rects = SHOT_CALLS.map((c, i) => ({
    id: `call:${c.key}`, x: 34 + i * 158, y: PANEL_Y + 56, w: 150, h: 42,
  }));
  rects.push({ id: 'turn', x: 666, y: PANEL_Y + 56, w: 118, h: 42 });
  rects.push({ id: 'throw', x: 1086, y: PANEL_Y + 56, w: 160, h: 42 });
  MODES.forEach((m, i) => {
    rects.push({ id: `mode:${m.key}`, x: 32 + i * 112, y: 46, w: 104, h: 30 });
  });
  if (st && st.showLadder) {
    // Must match drawLadder's row geometry exactly.
    RIVALS.forEach((r, i) => {
      rects.push({
        id: `rival:${i}`, x: 44, y: 104 + 56 + i * 41, w: 430,
        h: i === RIVALS.length - 1 ? 52 : 38,
      });
    });
  }
  return rects;
}

function drawHUD(g, st) {
  const grad = g.createLinearGradient(0, 0, 0, ARENA.y);
  grad.addColorStop(0, '#10294e'); grad.addColorStop(1, NAVY);
  g.fillStyle = grad; g.fillRect(0, 0, W, ARENA.y);
  g.fillStyle = GOLD; g.fillRect(0, ARENA.y - 3, W, 3);

  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '900 27px system-ui, sans-serif';
  g.fillText('HAMMERFALL SHEET', 32, 36);

  // Mode chips: the three ways to play, always visible, always clickable.
  MODES.forEach((m, i) => {
    const x = 32 + i * 112, y = 46;
    const active = st.mode === m.key;
    g.fillStyle = active ? GOLD : 'rgba(255,255,255,0.1)';
    roundRect(g, x, y, 104, 30, 8); g.fill();
    if (active) {
      g.strokeStyle = '#fff'; g.lineWidth = 2;
      roundRect(g, x, y, 104, 30, 8); g.stroke();
    }
    g.fillStyle = active ? NAVY : '#dcebf7';
    g.textAlign = 'center';
    g.font = '900 15px system-ui, sans-serif';
    g.fillText(m.label, x + 52, y + 20);
  });

  if (st.mode === 'daily') {
    g.textAlign = 'center';
    g.fillStyle = '#fff';
    g.font = '900 26px system-ui, sans-serif';
    g.fillText(`DAILY SHEET · ${st.daily ? st.daily.date : ''}`, 580, 38);
    g.fillStyle = '#ffd166';
    g.font = '800 17px system-ui, sans-serif';
    g.fillText(st.dailyResult
      ? (st.dailyResult.removed
        ? 'SCORE 0 · STONE OUT OF PLAY'
        : `SCORE ${st.dailyResult.score} · ${st.dailyResult.cm} cm FROM CENTRE`)
      : 'ONE STONE · FINISH IN THE RING', 580, 66);
  } else {
    const chip = (team, cx) => {
      const t = TEAMS[team];
      g.fillStyle = t.main;
      roundRect(g, cx - 82, 8, 164, 27, 8); g.fill();
      g.fillStyle = '#fff'; g.textAlign = 'center';
      g.font = '900 18px system-ui, sans-serif';
      g.fillText(team === 'red' ? 'RED · YOU' : 'GOLD · CPU', cx, 28);
      g.font = '900 37px system-ui, sans-serif';
      g.fillText(String(st.score[team]), cx, 70);
      const left = Math.max(0, 8 - st.thrown[team]);
      for (let i = 0; i < 8; i++) {
        const x = cx - 49 + i * 14, y = 79;
        g.beginPath(); g.arc(x, y, 4.6, 0, 7);
        g.fillStyle = i < left ? '#e8edf1' : 'rgba(255,255,255,0.16)';
        g.fill();
        if (i < left) {
          g.fillStyle = t.main;
          roundRect(g, x - 3.4, y - 1.6, 6.8, 3.2, 1.6); g.fill();
        }
      }
    };
    chip('red', 472);
    chip('gold', 688);
    g.fillStyle = '#fff'; g.textAlign = 'center';
    g.font = '900 32px system-ui, sans-serif';
    g.fillText('–', 580, 70);

    g.fillStyle = '#fff';
    g.font = '900 23px system-ui, sans-serif';
    g.fillText(`END ${Math.min(st.end, st.totalEnds)} / ${st.totalEnds}`, 852, 34);
    const ht = TEAMS[st.hammer];
    g.fillStyle = 'rgba(255,255,255,0.1)';
    roundRect(g, 782, 42, 140, 36, 9); g.fill();
    g.strokeStyle = ht.main; g.lineWidth = 2.5;
    roundRect(g, 782, 42, 140, 36, 9); g.stroke();
    drawHammerIcon(g, 806, 58, 0.85, ht.light);
    g.fillStyle = '#fff'; g.textAlign = 'left';
    g.font = '900 16px system-ui, sans-serif';
    g.fillText('HAMMER', 824, 58);
    g.fillStyle = ht.light;
    g.font = '900 15px system-ui, sans-serif';
    g.fillText(ht.name, 824, 75);
  }

  // Right stack: whose stone, the campaign rival, ice and camera.
  g.textAlign = 'right';
  const thrower = TEAMS[st.thrower];
  g.fillStyle = thrower.light;
  g.font = '900 19px system-ui, sans-serif';
  g.fillText(st.phase === 'matchEnd' ? 'MATCH OVER'
    : st.mode === 'daily' ? (st.phase === 'dailyDone' ? 'DAILY DONE' : 'YOUR ONE STONE')
    : st.phase === 'slide' ? `${thrower.name} THROWING`
    : st.phase === 'endScore' ? 'END SCORED'
    : `${thrower.name} TO THROW`, 1248, 30);
  if (st.mode !== 'daily' && st.opponent) {
    g.fillStyle = st.opponent.color || '#ffd166';
    g.font = '900 17px system-ui, sans-serif';
    g.fillText(`${st.opponent.name} · ${st.opponent.title}`, 1248, 54);
  } else {
    g.fillStyle = '#ffd166';
    g.font = '800 15px system-ui, sans-serif';
    g.fillText(st.dailyBest != null ? `BEST TODAY ${st.dailyBest}` : 'SEEDED BY DATE', 1248, 54);
  }
  g.fillStyle = '#bcd6ee';
  g.font = '700 14px system-ui, sans-serif';
  g.fillText(`${st.iceName} ICE · CAM ${CAMERAS[st.camMode].label} (C)${st.muted ? ' · MUTED' : ''}`, 1248, 75);
}

// ------------------------------------------------------------------- panel
function nextEndDecision(st) {
  const hammer = TEAMS[st.hammer].name;
  const { red, gold } = st.score;
  // A decided match says so in every phase (reviser pass): the strip
  // under the last end must never promise a FINAL END that will not
  // be played. A tied last end promises the extra end instead.
  if (st.phase === 'matchEnd' ||
      (st.end >= st.totalEnds && red !== gold)) {
    const winner = red > gold ? 'RED' : 'GOLD';
    return `MATCH DECIDED · ${winner} WINS ${Math.max(red, gold)}–${Math.min(red, gold)} · R FOR A REMATCH`;
  }
  if (st.end >= st.totalEnds && red === gold) {
    return `EXTRA END NEXT · HAMMER ${hammer} · TIED ${red}–${gold} · NEXT SCORE WINS`;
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
  if (st.mode === 'daily') {
    if (st.phase === 'dailyDone' && st.dailyResult) {
      if (st.dailyResult.removed) {
        return 'DAILY SCORE 0 · STONE OUT OF PLAY · ENTER = THROW AGAIN';
      }
      return `DAILY SCORE ${st.dailyResult.score} · ${st.dailyResult.cm} cm FROM THE CENTRE · ` +
        `${st.dailyResult.inRing ? 'INSIDE THE RING' : 'OUTSIDE THE RING'} · ENTER = THROW AGAIN`;
    }
    if (st.phase === 'slide' && st.curlCm != null) {
      return `CURL ${st.curlCm} cm · ${st.sweeping ? 'BRUSHES WORKING — LINE HELD' : 'HOLD SPACE / MOUSE TO SWEEP'}`;
    }
    return 'DAILY SHEET · ONE STONE · AIM WIDE, CURL IT INTO THE GOLD RING';
  }
  if ((st.phase === 'aim' || st.phase === 'aiAim') && st.advisor) {
    const pct = (k) => (st.advisor[k] == null ? '—' : `${st.advisor[k]}%`);
    const lane = st.laneReadout ? ` · ${st.laneReadout}` : '';
    return `SKIP ADVISOR · GUARD ${pct('guard')} · DRAW ${pct('draw')} · ` +
      `TAKE-OUT ${pct('takeout')} · FREEZE ${pct('freeze')}${lane}`;
  }
  if (st.phase === 'slide' && st.curlCm != null) {
    const gap = st.lineGapText ||
      (st.ghostGapCm != null ? `NO-SWEEP LINE ${st.ghostGapCm} cm WIDE AT THE HOUSE` : '');
    const lane = st.activeOnLane ? ' · ON POLISHED LANE' : '';
    return `CURL ${st.curlCm} cm${gap ? ` · ${gap}` : ''}${lane} · ` +
      `${st.sweeping ? 'BRUSHES WORKING' : 'HOLD SPACE / MOUSE TO SWEEP'}`;
  }
  if (st.phase === 'endScore' || st.phase === 'matchEnd') {
    return nextEndDecision(st);
  }
  return st.subMessage || '';
}

function drawPanel(g, st) {
  g.fillStyle = NAVY; g.fillRect(0, PANEL_Y, W, H - PANEL_Y);
  g.fillStyle = GOLD; g.fillRect(0, PANEL_Y, W, 3);

  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '800 20px system-ui, sans-serif';
  g.fillText(st.message, 34, PANEL_Y + 27);

  g.fillStyle = '#ffd166';
  g.font = '800 15px system-ui, sans-serif';
  g.fillText(advisorStrip(st), 34, PANEL_Y + 49);

  // Brush heat, right end of the advisor strip.
  const hy = PANEL_Y + 43;
  g.textAlign = 'right';
  g.fillStyle = st.overheated ? '#ff7a8a' : '#bcd6ee';
  g.font = '800 13px system-ui, sans-serif';
  g.fillText(st.overheated ? 'BRUSH OVERHEATED' : 'BRUSH HEAT', 1112, hy + 4);
  g.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(g, 1122, hy - 6, 124, 11, 5); g.fill();
  g.fillStyle = st.overheated ? '#d7263d' : '#57b6e8';
  roundRect(g, 1122, hy - 6, 124 * st.heat / 100, 11, 5); g.fill();

  const rects = buttonRects(st);
  SHOT_CALLS.forEach((c, i) => {
    const r = rects[i];
    const active = st.call === c.key;
    g.fillStyle = active ? GOLD : 'rgba(255,255,255,0.09)';
    roundRect(g, r.x, r.y, r.w, r.h, 9); g.fill();
    if (active) { g.strokeStyle = '#fff'; g.lineWidth = 2; roundRect(g, r.x, r.y, r.w, r.h, 9); g.stroke(); }
    g.fillStyle = active ? NAVY : '#dcebf7';
    g.textAlign = 'center';
    g.font = '900 17px system-ui, sans-serif';
    g.fillText(c.label, r.x + r.w / 2, r.y + 20);
    g.font = '800 13px system-ui, sans-serif';
    g.fillStyle = active ? 'rgba(11,30,58,0.8)' : '#ffd166';
    const adv = st.advisor && (st.phase === 'aim' || st.phase === 'aiAim')
      ? st.advisor[c.key] : undefined;
    g.fillText(st.mode === 'daily' ? `KEY ${i + 1}`
      : adv === undefined ? `KEY ${i + 1}`
      : adv === null ? 'NO TARGET' : `${adv}% MAKE IT`, r.x + r.w / 2, r.y + 37);
  });

  const tr = rects[4];
  g.fillStyle = 'rgba(255,255,255,0.09)';
  roundRect(g, tr.x, tr.y, tr.w, tr.h, 9); g.fill();
  g.fillStyle = '#dcebf7'; g.textAlign = 'center';
  g.font = '900 15px system-ui, sans-serif';
  g.fillText(st.turn > 0 ? 'OUT-TURN ↻' : 'IN-TURN ↺', tr.x + tr.w / 2, tr.y + 20);
  g.font = '700 12px system-ui, sans-serif';
  g.fillStyle = '#7fa6cc';
  g.fillText(st.turn > 0 ? 'CURLS DOWN · Q/E' : 'CURLS UP · Q/E', tr.x + tr.w / 2, tr.y + 37);

  // Weight bar with suggested-weight marker and zone ticks.
  const bx = 800, bw = 270, by = PANEL_Y + 68;
  g.textAlign = 'left';
  g.fillStyle = '#bcd6ee'; g.font = '800 13px system-ui, sans-serif';
  g.fillText(`WEIGHT ${Math.round(st.weight)}`, bx, by - 6);
  g.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(g, bx, by, bw, 13, 6); g.fill();
  const wgrad = g.createLinearGradient(bx, 0, bx + bw, 0);
  wgrad.addColorStop(0, '#57b6e8'); wgrad.addColorStop(0.6, '#f2a007');
  wgrad.addColorStop(1, '#d7263d');
  g.fillStyle = wgrad;
  roundRect(g, bx, by, bw * st.weight / 100, 13, 6); g.fill();
  const stopW = (dist, margin) =>
    speedToWeight(Math.sqrt(2 * st.friction * dist) + margin);
  const ticks = [
    ['GUARD', stopW(822 - SHEET.releaseX, -14)],
    ['DRAW', stopW(SHEET.house.x - SHEET.releaseX, -16)],
    ['HIT', stopW(SHEET.house.x - SHEET.releaseX, 118)],
  ];
  g.font = '700 11px system-ui, sans-serif';
  ticks.forEach(([label, w], i) => {
    const x = bx + bw * Math.max(0, Math.min(100, w)) / 100;
    g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x, by - 2); g.lineTo(x, by + 15); g.stroke();
    g.fillStyle = '#bcd6ee';
    g.textAlign = i === 0 ? 'right' : i === 1 ? 'left' : 'center';
    g.fillText(label, x + (i === 0 ? -3 : i === 1 ? 3 : 0), by + 27);
  });
  if (st.suggestedWeight != null) {
    const x = bx + bw * st.suggestedWeight / 100;
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(x, by - 3); g.lineTo(x - 6, by - 13); g.lineTo(x + 6, by - 13);
    g.closePath(); g.fill();
  }

  const th = rects[5];
  const canThrow = st.phase === 'aim';
  const betweenEnds = st.phase === 'endScore' || st.phase === 'matchEnd' ||
    st.phase === 'dailyDone';
  g.fillStyle = canThrow ? '#d7263d'
    : betweenEnds ? 'rgba(242,160,7,0.28)' : 'rgba(255,255,255,0.09)';
  roundRect(g, th.x, th.y, th.w, th.h, 10); g.fill();
  if (betweenEnds) {
    g.strokeStyle = GOLD; g.lineWidth = 2;
    roundRect(g, th.x, th.y, th.w, th.h, 10); g.stroke();
  }
  g.fillStyle = '#fff'; g.textAlign = 'center';
  g.font = '900 19px system-ui, sans-serif';
  const matchDecided = st.end >= st.totalEnds && st.score.red !== st.score.gold;
  g.fillText(st.phase === 'slide' ? (st.sweeping ? 'SWEEPING!' : 'HOLD: SWEEP')
    : canThrow ? 'THROW ▸'
    : st.phase === 'dailyDone' ? 'THROW AGAIN ▸'
    : st.phase === 'matchEnd' || (st.phase === 'endScore' && matchDecided)
      ? 'MATCH OVER'
    : st.phase === 'endScore'
      ? (st.end >= st.totalEnds ? 'EXTRA END ▸'
        : st.end + 1 >= st.totalEnds ? 'FINAL END ▸' : `END ${st.end + 1} NEXT ▸`)
    : '···', th.x + th.w / 2, th.y + 21);
  g.font = '700 11.5px system-ui, sans-serif';
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.fillText(st.phase === 'dailyDone' ? 'ENTER = SAME RING'
    : betweenEnds && st.phase !== 'matchEnd'
      ? `HAMMER ${TEAMS[st.hammer].name} · LAST STONE`
    : st.phase === 'matchEnd' ? 'R = REMATCH'
    : 'HOLD SPACE = CHARGE', th.x + th.w / 2, th.y + 37);
}

// ------------------------------------------------- campaign ladder + score
/** The campaign ladder with the score-by-end table under it. Shown
 *  between ends and on L; rival rows are clickable when unlocked. This
 *  panel fills the delivery end of the ice between ends — the frame is
 *  about the ladder you are climbing and the end that just finished. */
/** Small gold trophy: cup, handles, stem — the final boss's marker. */
function drawTrophy(g, x, y, s) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.fillStyle = '#ffd166';
  g.strokeStyle = '#ffd166';
  g.lineWidth = 2.4;
  g.beginPath(); g.arc(-11, -4, 5.5, Math.PI * 0.5, Math.PI * 1.6); g.stroke();
  g.beginPath(); g.arc(11, -4, 5.5, Math.PI * 1.4, Math.PI * 0.5); g.stroke();
  g.beginPath();
  g.moveTo(-10, -12); g.lineTo(10, -12); g.lineTo(7, 2);
  g.quadraticCurveTo(0, 7, -7, 2);
  g.closePath(); g.fill();
  g.fillRect(-2, 5, 4, 6);
  g.fillRect(-7, 11, 14, 3.4);
  g.restore();
}

function drawLadder(g, st) {
  const x = 24, y = 104, w = 470, h = 486;
  g.fillStyle = 'rgba(11,30,58,0.96)';
  roundRect(g, x, y, w, h, 16); g.fill();
  g.strokeStyle = GOLD; g.lineWidth = 2.5;
  roundRect(g, x, y, w, h, 16); g.stroke();

  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '900 24px system-ui, sans-serif';
  g.fillText('CAMPAIGN — 6 SKIPS', x + 22, y + 38);
  g.textAlign = 'right';
  g.fillStyle = '#ffd166';
  g.font = '800 14px system-ui, sans-serif';
  g.fillText(st.nextChip || '', x + w - 20, y + 38);

  RIVALS.forEach((r, i) => {
    // Compact rows; the last row is the final boss — taller, gold,
    // trophy-marked, impossible to mistake for another rung.
    const boss = i === RIVALS.length - 1;
    const ry = y + 56 + i * 41;
    const rh = boss ? 52 : 38;
    const current = i === st.rivalIndex;
    const beaten = st.campaign && st.campaign.beaten.includes(r.key);
    const locked = st.campaign && i >= st.campaign.unlocked;
    if (boss && !locked) {
      const grad = g.createLinearGradient(x + 20, ry, x + w - 20, ry);
      grad.addColorStop(0, 'rgba(242,160,7,0.55)');
      grad.addColorStop(1, 'rgba(242,160,7,0.18)');
      g.fillStyle = grad;
    } else {
      g.fillStyle = current ? 'rgba(242,160,7,0.22)' : 'rgba(255,255,255,0.06)';
    }
    roundRect(g, x + 20, ry, w - 40, rh, 9); g.fill();
    if (current || boss) {
      g.strokeStyle = GOLD; g.lineWidth = boss ? 3 : 2.5;
      roundRect(g, x + 20, ry, w - 40, rh, 9); g.stroke();
    }
    // Rival colour disc with ladder number (bigger for the champion).
    const discR = boss ? 19 : 14;
    const discY = ry + rh / 2;
    g.beginPath(); g.arc(x + 46, discY, discR, 0, 7);
    g.fillStyle = locked ? 'rgba(255,255,255,0.18)' : r.color; g.fill();
    if (boss && !locked) {
      g.strokeStyle = '#fff'; g.lineWidth = 2.5;
      g.beginPath(); g.arc(x + 46, discY, discR, 0, 7); g.stroke();
    }
    g.fillStyle = locked ? '#bcd6ee' : NAVY;
    g.textAlign = 'center';
    g.font = `900 ${boss ? 19 : 15}px system-ui, sans-serif`;
    g.fillText(String(i + 1), x + 46, discY + (boss ? 7 : 5.5));
    g.textAlign = 'left';
    g.fillStyle = locked ? '#7fa6cc' : '#fff';
    g.font = `900 ${boss ? 20 : 16}px system-ui, sans-serif`;
    g.fillText(locked ? 'LOCKED SKIP' : r.name, x + 74, ry + (boss ? 24 : 18));
    g.fillStyle = locked ? '#5f83a8' : boss ? '#ffe9b0' : '#bcd6ee';
    g.font = `700 ${boss ? 13.5 : 12}px system-ui, sans-serif`;
    g.fillText(locked ? 'Beat the skip above to unlock' : `${r.title} · ${r.blurb}`,
      x + 74, ry + (boss ? 43 : 33));
    if (boss && !locked) drawTrophy(g, x + 252, ry + 19, 0.95);
    g.textAlign = 'right';
    g.font = '900 14px system-ui, sans-serif';
    g.fillStyle = beaten ? '#7ac74f' : current ? '#ffd166' : '#7fa6cc';
    g.fillText(beaten ? 'BEATEN ✓' : current ? 'PLAYING' : locked ? 'LOCKED' : 'READY',
      x + w - 34, discY + 5);
  });

  // Score by end under the ladder. The header gets its OWN line
  // (reviser pass): it used to sit on the column numbers and swallow
  // the "1". Columns start below it, nothing overlaps.
  const sy = y + 56 + 5 * 41 + 52 + 30;
  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '900 17px system-ui, sans-serif';
  g.fillText('SCORE BY END', x + 22, sy);
  const cols = st.totalEnds;
  const cw = (w - 150) / (cols + 1);
  const cx0 = x + 104;
  g.textAlign = 'center';
  g.font = '800 13px system-ui, sans-serif';
  g.fillStyle = '#7fa6cc';
  for (let i = 0; i < cols; i++) {
    g.fillText(String(i + 1), cx0 + cw * i + cw / 2, sy + 24);
  }
  g.fillStyle = '#ffd166';
  g.fillText('TOT', cx0 + cw * cols + cw / 2, sy + 24);
  const row = (team, ry) => {
    const t = TEAMS[team];
    g.fillStyle = t.main;
    roundRect(g, x + 20, ry - 17, 56, 24, 7); g.fill();
    g.fillStyle = '#fff';
    g.font = '900 13px system-ui, sans-serif';
    g.fillText(t.name, x + 48, ry);
    g.font = '900 16px system-ui, sans-serif';
    for (let i = 0; i < cols; i++) {
      const e = st.endScores[i];
      g.fillStyle = e ? '#fff' : 'rgba(255,255,255,0.3)';
      g.fillText(e ? String(e[team]) : '·', cx0 + cw * i + cw / 2, ry);
    }
    g.fillStyle = t.light;
    g.font = '900 19px system-ui, sans-serif';
    g.fillText(String(st.score[team]), cx0 + cw * cols + cw / 2, ry);
  };
  row('red', sy + 52);
  row('gold', sy + 80);
  const ht = TEAMS[st.hammer];
  drawHammerIcon(g, x + 36, sy + 102, 0.8, ht.light);
  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '800 14.5px system-ui, sans-serif';
  g.fillText(`HAMMER → ${ht.name}`, x + 56, sy + 108);
  g.fillStyle = '#bcd6ee';
  g.font = '700 13px system-ui, sans-serif';
  g.fillText(st.nextDetail || '', x + 196, sy + 108);
}

/** Score table alone (T key, outside the ladder). */
function drawScoreTable(g, st) {
  const x = 28, y = ARENA.y + 52, w = 452, h = 172;
  g.fillStyle = 'rgba(11,30,58,0.95)';
  roundRect(g, x, y, w, h, 14); g.fill();
  g.strokeStyle = GOLD; g.lineWidth = 2.5;
  roundRect(g, x, y, w, h, 14); g.stroke();
  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '900 20px system-ui, sans-serif';
  g.fillText('SCORE BY END', x + 20, y + 34);
  g.textAlign = 'right';
  g.fillStyle = '#ffd166';
  g.font = '800 14px system-ui, sans-serif';
  g.fillText(st.nextChip || '', x + w - 18, y + 34);
  const cols = st.totalEnds;
  const cw = (w - 116) / (cols + 1);
  const cx0 = x + 88;
  g.textAlign = 'center';
  g.font = '800 13px system-ui, sans-serif';
  g.fillStyle = '#7fa6cc';
  for (let i = 0; i < cols; i++) g.fillText(String(i + 1), cx0 + cw * i + cw / 2, y + 60);
  g.fillStyle = '#ffd166';
  g.fillText('TOT', cx0 + cw * cols + cw / 2, y + 60);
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
      g.fillStyle = e ? '#fff' : 'rgba(255,255,255,0.3)';
      g.fillText(e ? String(e[team]) : '·', cx0 + cw * i + cw / 2, ry);
    }
    g.fillStyle = t.light;
    g.font = '900 20px system-ui, sans-serif';
    g.fillText(String(st.score[team]), cx0 + cw * cols + cw / 2, ry);
  };
  row('red', y + 94);
  row('gold', y + 128);
  const ht = TEAMS[st.hammer];
  drawHammerIcon(g, x + 34, y + 152, 0.8, ht.light);
  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '800 15px system-ui, sans-serif';
  g.fillText(`HAMMER → ${ht.name}`, x + 54, y + 158);
  g.fillStyle = '#bcd6ee';
  g.font = '700 13px system-ui, sans-serif';
  g.fillText(st.nextDetail || '', x + 190, y + 158);
}

// -------------------------------------------------------------------- help
function drawHelp(g) {
  g.fillStyle = 'rgba(7,20,38,0.96)';
  roundRect(g, 230, 118, 820, 548, 16); g.fill();
  g.strokeStyle = GOLD; g.lineWidth = 2.5;
  roundRect(g, 230, 118, 820, 548, 16); g.stroke();
  g.fillStyle = '#fff'; g.textAlign = 'left';
  g.font = '900 30px system-ui, sans-serif';
  g.fillText('HOW TO CURL', 274, 168);
  g.font = '600 17px system-ui, sans-serif';
  g.fillStyle = '#dcebf7';
  const lines = [
    'CAMPAIGN: climb a ladder of 6 named skips (L = ladder, [ ] = pick',
    'a rival). Each skip really plays differently — hitters, guarders,',
    'draw artists. Beat one to unlock the next; progress is saved.',
    'DAILY: one stone into a gold ring seeded by today’s date.',
    'BLITZ: a 20-second shot clock on every throw — at 0 the stone',
    'auto-delivers on your current aim, so decide before it decides.',
    '',
    'Aim WIDE of the button: rotation curls the stone about a metre.',
    'Bright line = swept; pale NO SWEEP ghost = nobody sweeping.',
    'Mouse aims. Q/E turn. Hold SPACE to charge, release to deliver;',
    'hold SPACE again while it slides to sweep (brush overheats).',
    '',
    'POLISHED LANE: ice your brushes work stays polished all end.',
    'The next stone over the glowing lane runs farther and straighter',
    '— plan your sweep to build a road for the stones that follow.',
    '',
    'Calls 1–4: Guard, Draw, Take-out, Freeze. The skip advisor',
    'simulates each call up to 24 times on the real ice, lane included.',
    'Only the team closest to the button scores. Blank end: hammer stays.',
    '',
    'C camera · Z house zoom · T table · I ice · M match length',
    'R restart · P pause · 0 mute',
  ];
  lines.forEach((l, i) => g.fillText(l, 274, 204 + i * 23.5));
}

function drawHouseZoom(g, st) {
  // In the delivery camera the inset sits bottom-right, filling the
  // frame the zoom leaves empty and showing where the lines finish;
  // elsewhere it keeps its bottom-left corner.
  const delivery = st.camMode === 'delivery';
  const cx = delivery ? 1096 : 172, cy = delivery ? 532 : 548;
  const r = delivery ? 122 : 104, scale = delivery ? 0.74 : 0.66;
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
  // Ghost stones where the swept and NO SWEEP lines finish, so the
  // delivery frame shows the consequence at the house, not just the
  // throw. Gold ring = swept finish, grey dashed = no-sweep finish.
  const ghostEnd = (path, col, dash) => {
    if (!path || path.length < 2) return;
    const end = path[path.length - 1];
    const x = cx + (end.x - SHEET.house.x) * scale;
    const y = cy + (end.y - SHEET.house.y) * scale;
    if (Math.hypot(x - cx, y - cy) > r + 10) return;
    g.beginPath(); g.arc(x, y, 13, 0, 7);
    g.fillStyle = 'rgba(255,255,255,0.35)'; g.fill();
    g.strokeStyle = col; g.lineWidth = 3;
    g.setLineDash(dash); g.stroke(); g.setLineDash([]);
    g.beginPath(); g.arc(x, y, 3.4, 0, 7);
    g.fillStyle = col; g.fill();
  };
  ghostEnd(st.ghostPath, '#5a7186', [4, 4]);
  ghostEnd(st.previewPath, '#b97a00', []);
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

  g.save();
  g.beginPath(); g.rect(0, ARENA.y, W, ARENA.h); g.clip();
  g.translate(ARENA.cx, ARENA.cy);
  g.scale(st.cam.scale, st.cam.scale);
  g.translate(-st.cam.cx, -st.cam.cy);
  g.drawImage(iceLayer, 0, 0);

  // Polished lane: the glowing cyan road previous stones' brushes
  // built this end — the ice the NEXT stone rides. Drawn under
  // everything else on the ice; it is physics, not decoration. The
  // bright band is the frozen lane (labelled, with a direction arrow);
  // points the current stone is laying for its successor are drawn
  // pale and thin, so nobody mistakes them for ice it is riding now.
  if (st.lanes && st.lanes.length > 1) {
    const frozenCount = st.phase === 'slide'
      ? st.laneFrozenCount : st.lanes.length;
    const frozen = st.lanes.slice(0, frozenCount);
    const laying = st.lanes.slice(Math.max(0, frozenCount - 1));
    if (frozen.length > 1) {
      drawPath(g, frozen, 44, 'rgba(34,211,238,0.20)');
      drawPath(g, frozen, 34, 'rgba(34,211,238,0.42)');
      drawPath(g, frozen, 20, 'rgba(103,232,249,0.55)');
      drawPath(g, frozen, 7, 'rgba(236,254,255,0.9)');
      // Direction arrow along the lane, toward the house.
      const ai = Math.floor(frozen.length * 0.58);
      const ap = frozen[ai], aq = frozen[Math.min(frozen.length - 1, ai + 2)];
      if (ap && aq) {
        const ang = Math.atan2(aq.y - ap.y, aq.x - ap.x);
        g.fillStyle = 'rgba(8,145,178,0.95)';
        g.beginPath();
        g.moveTo(ap.x + Math.cos(ang) * 22, ap.y + Math.sin(ang) * 22);
        g.lineTo(ap.x + Math.cos(ang + 2.55) * 17, ap.y + Math.sin(ang + 2.55) * 17);
        g.lineTo(ap.x + Math.cos(ang - 2.55) * 17, ap.y + Math.sin(ang - 2.55) * 17);
        g.closePath(); g.fill();
        g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
      }
      // Label on the band, clear of the house: mid-sheet in the sheet
      // camera, early in the delivery zoom. Not in the end camera,
      // where the ladder panel carries the story.
      if (st.camMode === 'sheet' || st.camMode === 'delivery') {
        const li = Math.floor(frozen.length *
          (st.camMode === 'delivery' ? 0.3 : 0.36));
        const lp = frozen[li];
        if (lp) {
          pill(g, lp.x, lp.y - (st.camMode === 'delivery' ? 36 : 58),
            'POLISHED LANE →', '#22d3ee',
            st.camMode === 'delivery' ? 13 : 19);
        }
      }
    }
    if (laying.length > 1 && st.phase === 'slide') {
      drawPath(g, laying, 12, 'rgba(103,232,249,0.28)');
      drawPath(g, laying, 4, 'rgba(236,254,255,0.6)');
    }
  }

  // Trail of the sliding stone, with two ghost stones along the arc.
  if (st.trail.length > 1) {
    const lane = st.trail.slice(-80);
    drawPath(g, lane, 15, 'rgba(11,30,58,0.45)');
    drawPath(g, lane, 9.5, 'rgba(29,95,174,0.75)');
    drawPath(g, lane, 4.5, 'rgba(255,255,255,0.9)');
    if (active) {
      for (const f of [0.35, 0.7]) {
        const p = st.trail[Math.floor(st.trail.length * f)];
        if (p) drawStone(g, { ...active, x: p.x, y: p.y }, 0, st.time, true);
      }
    }
  }

  // Daily target ring.
  if (st.mode === 'daily' && st.daily) {
    const t = st.daily.target;
    const pulse = 3 + Math.sin(st.time * 4) * 2;
    g.beginPath(); g.arc(t.x, t.y, t.r + pulse, 0, 7);
    g.strokeStyle = GOLD; g.lineWidth = 5; g.setLineDash([14, 9]); g.stroke();
    g.setLineDash([]);
    g.beginPath(); g.arc(t.x, t.y, t.r * 0.55, 0, 7);
    g.strokeStyle = 'rgba(242,160,7,0.75)'; g.lineWidth = 3; g.stroke();
    g.beginPath(); g.arc(t.x, t.y, 7, 0, 7);
    g.fillStyle = GOLD; g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
    pill(g, t.x, t.y - t.r - 24, 'DAILY TARGET', GOLD, 16);
  }

  // Guard threat line.
  if (st.threat) {
    const { from, guard } = st.threat;
    const dx = guard.x - from.x, dy = guard.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    const stub = { x: guard.x - dx / len * 170, y: guard.y - dy / len * 170 };
    drawPath(g, [stub, guard], 3.5, 'rgba(215,38,61,0.8)', [9, 8]);
    g.strokeStyle = '#d7263d'; g.lineWidth = 4; g.lineCap = 'round';
    const r = 13;
    g.beginPath();
    g.moveTo(guard.x - r, guard.y - r); g.lineTo(guard.x + r, guard.y + r);
    g.moveTo(guard.x + r, guard.y - r); g.lineTo(guard.x - r, guard.y + r);
    g.stroke(); g.lineCap = 'butt';
    // One label in the house area is enough (reviser pass): the guard
    // pill sits below-left of the guard, clear of the counting stones.
    pill(g, guard.x - 88, guard.y + 52, 'GUARD HOLDS', '#ff7a8a', 14);
  }

  // Called-shot target ring (not in Daily — the gold ring is the target).
  if (st.target && st.mode !== 'daily' &&
      (st.phase === 'aim' || st.phase === 'aiAim')) {
    const pulse = 4 + Math.sin(st.time * 4.5) * 3;
    g.beginPath(); g.arc(st.target.x, st.target.y, 26 + pulse, 0, 7);
    g.strokeStyle = GOLD; g.lineWidth = 3.5; g.setLineDash([8, 6]); g.stroke();
    g.setLineDash([]);
    pill(g, st.target.x, st.target.y - 48 - pulse, st.target.label, GOLD, 14);
  }

  // The two lines: NO SWEEP ghost under, swept line bright on top.
  if (st.ghostPath && st.ghostPath.length > 1) {
    drawPath(g, st.ghostPath, 7, 'rgba(70,100,135,0.55)', [5, 9]);
    drawPath(g, st.ghostPath, 3.4, 'rgba(140,175,210,0.9)', [5, 9]);
    const end = st.ghostPath[st.ghostPath.length - 1];
    g.beginPath(); g.arc(end.x, end.y, SHEET.stoneR, 0, 7);
    g.strokeStyle = 'rgba(70,100,135,0.95)'; g.lineWidth = 2.5;
    g.setLineDash([5, 5]); g.stroke(); g.setLineDash([]);
    lineLabelAtX(g, st.ghostPath, 'NO SWEEP', 800, 56, '#8fb6d9');
  }
  if (st.previewPath && st.previewPath.length > 1) {
    drawPath(g, st.previewPath, 9, 'rgba(11,30,58,0.85)');
    drawPath(g, st.previewPath, 5, '#ffd166', [13, 9]);
    const end = st.previewPath[st.previewPath.length - 1];
    g.beginPath(); g.arc(end.x, end.y, SHEET.stoneR + 2, 0, 7);
    g.strokeStyle = 'rgba(11,30,58,0.85)'; g.lineWidth = 2.5;
    g.setLineDash([5, 5]); g.stroke(); g.setLineDash([]);
    // Label mid-line, never inside the house (reviser pass): the house
    // keeps only its counting numbers.
    lineLabelAtX(g, st.previewPath,
      st.phase === 'slide' ? 'SWEEP' : 'SWEPT LINE', 760, -52, GOLD);
  }

  // Victim streak + dashed path out of the house.
  if (st.victimPath && st.victimPath.length > 1) {
    const victim = st.stones.find((s) => s.id === st.victimId);
    if (victim && st.impact) {
      const grad = g.createLinearGradient(st.impact.x, st.impact.y, victim.x, victim.y);
      grad.addColorStop(0, 'rgba(215,38,61,0)');
      grad.addColorStop(1, 'rgba(215,38,61,0.55)');
      g.strokeStyle = grad; g.lineWidth = 15; g.lineCap = 'round';
      g.beginPath(); g.moveTo(st.impact.x, st.impact.y);
      g.lineTo(victim.x, victim.y); g.stroke();
      g.lineCap = 'butt';
    }
    drawPath(g, st.victimPath, 4.5, 'rgba(215,38,61,0.9)', [10, 8]);
    const end = st.victimPath[st.victimPath.length - 1];
    const prev = st.victimPath[st.victimPath.length - 3] || end;
    const a = Math.atan2(end.y - prev.y, end.x - prev.x);
    g.fillStyle = '#d7263d';
    g.beginPath();
    g.moveTo(end.x + Math.cos(a) * 17, end.y + Math.sin(a) * 17);
    g.lineTo(end.x + Math.cos(a + 2.5) * 14, end.y + Math.sin(a + 2.5) * 14);
    g.lineTo(end.x + Math.cos(a - 2.5) * 14, end.y + Math.sin(a - 2.5) * 14);
    g.closePath(); g.fill();
    lineLabel(g, st.victimPath, 'OUT', 0.55, -40, '#ff7a8a');
  }

  // Stones, counting ones ringed and numbered.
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

  for (const p of peopleFor(st, active)) drawPerson(g, p);

  // Ice spray.
  for (const p of st.particles) {
    const a = Math.max(0, p.a);
    g.beginPath(); g.arc(p.x + 1.6, p.y + 2.2, p.r * 1.3, 0, 7);
    g.fillStyle = `rgba(70,110,150,${a * 0.55})`; g.fill();
    g.beginPath(); g.arc(p.x, p.y, p.r * 1.3, 0, 7);
    g.fillStyle = `rgba(255,255,255,${a})`; g.fill();
  }
  // Impact: small rings and short rays — granite meeting granite, with
  // the victim still clearly visible flying away from it.
  if (st.impact) {
    const { x, y } = st.impact;
    for (const rr of [11, 17]) {
      g.beginPath(); g.arc(x, y, rr, 0, 7);
      g.strokeStyle = 'rgba(255,209,102,0.9)'; g.lineWidth = 3; g.stroke();
    }
    g.strokeStyle = '#fff'; g.lineWidth = 2.6; g.lineCap = 'round';
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4 + 0.3;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * 8, y + Math.sin(a) * 8);
      g.lineTo(x + Math.cos(a) * 19, y + Math.sin(a) * 19);
      g.stroke();
    }
    g.lineCap = 'butt';
    if (active) drawStone(g, active, rank.get(active.id) || 0, st.time);
  }
  g.restore();
  drawCrowd(g, st.time);

  // ---- screen-space overlays ----
  // Stake banner: the cover's large type. Set by main.js on the last
  // stone of a match (and staged on the cover screenshot).
  if (st.stake) {
    g.font = '800 20px system-ui, sans-serif';
    const bw = Math.max(548, g.measureText(st.stake.sub).width + 52);
    g.fillStyle = 'rgba(11,30,58,0.92)';
    roundRect(g, 24, ARENA.y + 44, bw, 104, 14); g.fill();
    g.strokeStyle = GOLD; g.lineWidth = 3;
    roundRect(g, 24, ARENA.y + 44, bw, 104, 14); g.stroke();
    g.textAlign = 'left';
    g.fillStyle = '#ffd166';
    g.font = '900 46px system-ui, sans-serif';
    g.fillText(st.stake.title, 48, ARENA.y + 96);
    g.fillStyle = '#fff';
    g.font = '800 20px system-ui, sans-serif';
    g.fillText(st.stake.sub, 50, ARENA.y + 128);
  }

  // Blitz shot clock, big, top-right of the arena.
  if (st.mode === 'blitz' && (st.phase === 'aim' || st.phase === 'slide')) {
    const t = Math.max(0, st.shotClock);
    const urgent = st.phase === 'aim' && t < 5;
    g.fillStyle = urgent ? 'rgba(143,18,36,0.95)' : 'rgba(11,30,58,0.92)';
    roundRect(g, W - 268, ARENA.y + 44, 244, 84, 14); g.fill();
    g.strokeStyle = urgent ? '#ff7a8a' : GOLD; g.lineWidth = 3;
    roundRect(g, W - 268, ARENA.y + 44, 244, 84, 14); g.stroke();
    g.textAlign = 'center';
    g.fillStyle = '#fff';
    g.font = '900 40px system-ui, sans-serif';
    g.fillText(st.phase === 'aim' ? `${t.toFixed(1)}s` : 'AWAY', W - 138, ARENA.y + 92);
    g.fillStyle = '#ffd166';
    g.font = '800 14px system-ui, sans-serif';
    g.fillText('BLITZ CLOCK · 0 = AUTO-DELIVER', W - 138, ARENA.y + 116);
  }

  // Delivery camera: mark where the house is, off-frame right.
  if (st.camMode === 'delivery' && st.previewPath && st.previewPath.length > 1) {
    const targetScreen = worldToScreen(st, SHEET.house.x, SHEET.house.y);
    if (targetScreen.x > W) {
      const edgeWorldX = st.cam.cx + (W - ARENA.cx) / st.cam.scale;
      const yAtEdge = pathYAt(st.previewPath, edgeWorldX);
      const ey = yAtEdge == null ? ARENA.cy
        : Math.max(ARENA.y + 80, Math.min(PANEL_Y - 80,
            worldToScreen(st, edgeWorldX, yAtEdge).y));
      g.fillStyle = 'rgba(11,30,58,0.92)';
      roundRect(g, W - 210, ey - 30, 192, 60, 10); g.fill();
      g.strokeStyle = GOLD; g.lineWidth = 2.5;
      roundRect(g, W - 210, ey - 30, 192, 60, 10); g.stroke();
      for (const [rr, col] of [[19, '#1d5fae'], [13, '#f4f9fc'], [7.5, '#d7263d']]) {
        g.beginPath(); g.arc(W - 178, ey, rr, 0, 7);
        g.fillStyle = col; g.fill();
      }
      g.fillStyle = '#fff'; g.textAlign = 'left';
      g.font = '900 19px system-ui, sans-serif';
      g.fillText('HOUSE →', W - 148, ey - 2);
      g.fillStyle = '#ffd166';
      g.font = '800 13px system-ui, sans-serif';
      g.fillText('BUTTON THAT WAY', W - 148, ey + 19);
    }
  }

  // Delivery readout chip.
  if (st.camMode === 'delivery' &&
      (st.phase === 'aim' || st.phase === 'aiAim' || st.phase === 'slide')) {
    g.fillStyle = 'rgba(11,30,58,0.9)';
    roundRect(g, 18, ARENA.y + 44, 330, 70, 10); g.fill();
    g.strokeStyle = GOLD; g.lineWidth = 2.5;
    roundRect(g, 18, ARENA.y + 44, 330, 70, 10); g.stroke();
    g.fillStyle = '#fff'; g.textAlign = 'left';
    g.font = '900 24px system-ui, sans-serif';
    g.fillText(`${st.call.toUpperCase()} · WEIGHT ${Math.round(st.weight)}`, 36, ARENA.y + 78);
    g.fillStyle = '#ffd166';
    g.font = '800 16px system-ui, sans-serif';
    g.fillText(st.turn > 0 ? 'OUT-TURN ↻ · CURLS DOWN' : 'IN-TURN ↺ · CURLS UP',
      36, ARENA.y + 102);
  }

  // Curl readout chip anchored to the sliding stone.
  if (active && st.phase === 'slide' && st.curlCm != null) {
    const p = worldToScreen(st, active.x, active.y);
    const label = `CURL ${st.curlCm} cm`;
    g.font = '900 17px system-ui, sans-serif';
    const w = g.measureText(label).width + 22;
    const x = Math.max(14, Math.min(W - w - 14, p.x - w - 30));
    const y = Math.max(ARENA.y + 44, p.y - 104);
    g.fillStyle = 'rgba(11,30,58,0.92)';
    roundRect(g, x, y, w, 32, 8); g.fill();
    g.strokeStyle = '#57b6e8'; g.lineWidth = 2;
    roundRect(g, x, y, w, 32, 8); g.stroke();
    g.fillStyle = '#fff'; g.textAlign = 'center';
    g.fillText(label, x + w / 2, y + 22);
  }

  if (st.houseZoom) drawHouseZoom(g, st);
  if (st.showLadder) drawLadder(g, st);
  else if (st.showTable) drawScoreTable(g, st);

  drawHUD(g, st);
  drawPanel(g, st);
  if (st.help) drawHelp(g);
}
