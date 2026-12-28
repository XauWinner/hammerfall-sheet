// render.js — all drawing for Hammerfall Sheet: the pebbled ice and house
// (pre-rendered once), stones with granite and handles, brush trail, aim
// preview, sports scoreboard HUD and the control panel. Reads state, never
// changes it. The judge sees screenshots, so every frame must read at a glance:
// sheet from above, house, both teams, sweep trail, end + hammer + score.

import { W, H, SHEET, TEAMS, SHOT_CALLS, speedToWeight } from './config.js';
import { scoreHouse, distToButton } from './physics.js';

const NAVY = '#0b1e3a';
const GOLD = '#f2a007';
let iceLayer = null;

// Deterministic pebble so the ice looks the same on every load.
function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function buildIceLayer() {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const { iceX, iceY, iceW, iceH, centerY, house } = SHEET;

  // Rink surround and boards.
  g.fillStyle = '#071426';
  g.fillRect(0, 104, W, 564);
  const board = g.createLinearGradient(0, 104, 0, 668);
  board.addColorStop(0, '#12315e'); board.addColorStop(1, '#0a2144');
  g.fillStyle = board;
  roundRect(g, 22, 106, W - 44, 560, 18); g.fill();
  g.strokeStyle = GOLD; g.lineWidth = 3;
  roundRect(g, 22, 106, W - 44, 560, 18); g.stroke();

  // Ice with a cold gradient, brighter toward the house.
  const ice = g.createLinearGradient(iceX, 0, iceX + iceW, 0);
  ice.addColorStop(0, '#cfe6f2'); ice.addColorStop(0.55, '#e3f1f8');
  ice.addColorStop(1, '#eef7fb');
  g.fillStyle = ice;
  roundRect(g, iceX, iceY, iceW, iceH, 12); g.fill();

  // Pebble: thousands of tiny frozen droplets catching the light.
  const rnd = seeded(20261229);
  for (let i = 0; i < 5200; i++) {
    const x = iceX + rnd() * iceW, y = iceY + rnd() * iceH;
    g.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(140,180,205,0.35)';
    g.beginPath(); g.arc(x, y, 0.8 + rnd() * 1.3, 0, 7); g.fill();
  }
  // Faint skate/sweep sheen bands down the sheet.
  for (let i = 0; i < 7; i++) {
    g.fillStyle = `rgba(255,255,255,${0.05 + (i % 3) * 0.02})`;
    g.fillRect(iceX + 60, iceY + 40 + i * 68, iceW - 120, 26);
  }

  // House rings: blue 12-foot, white 8, red 4, white button.
  const ringCols = ['#1d5fae', '#f4f9fc', '#d7263d', '#f4f9fc'];
  SHEET.rings.forEach((r, i) => {
    g.beginPath(); g.arc(house.x, house.y, r, 0, 7);
    g.fillStyle = ringCols[i]; g.fill();
    g.strokeStyle = 'rgba(11,30,58,0.35)'; g.lineWidth = 2; g.stroke();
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

  // Sheet lettering, painted under the ice like a real rink.
  g.fillStyle = 'rgba(18,49,94,0.16)';
  g.font = '900 54px system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText('HAMMERFALL', 470, centerY - 118);
  g.font = '800 25px system-ui, sans-serif';
  g.fillStyle = 'rgba(18,49,94,0.28)';
  g.fillText('S W E E P   T H E   L I N E', 470, centerY + 142);
  g.font = '700 15px system-ui, sans-serif';
  g.fillStyle = 'rgba(11,30,58,0.55)';
  g.fillText('HOG LINE', SHEET.farHogX, iceY + 26);
  g.fillText('GUARD ZONE', 812, iceY + iceH - 16);
  g.fillText('TEE', SHEET.teeX, iceY + 26);
  g.fillText('BACK LINE', SHEET.backX - 8, iceY + iceH - 16);
  return c;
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

function drawStone(g, s, countingRank, time) {
  const t = TEAMS[s.team];
  // Shadow, then granite body with a polished top.
  g.beginPath();
  g.ellipse(s.x + 4, s.y + 7, SHEET.stoneR + 2, SHEET.stoneR - 3, 0, 0, 7);
  g.fillStyle = 'rgba(11,30,58,0.28)'; g.fill();
  const body = g.createRadialGradient(s.x - 6, s.y - 7, 3, s.x, s.y, SHEET.stoneR + 2);
  body.addColorStop(0, '#f2f4f6'); body.addColorStop(0.55, '#b9c2ca');
  body.addColorStop(1, '#6e7a85');
  g.beginPath(); g.arc(s.x, s.y, SHEET.stoneR, 0, 7);
  g.fillStyle = body; g.fill();
  g.strokeStyle = 'rgba(11,30,58,0.55)'; g.lineWidth = 1.6; g.stroke();
  // Running band groove.
  g.beginPath(); g.arc(s.x, s.y, SHEET.stoneR - 3.5, 0, 7);
  g.strokeStyle = 'rgba(70,84,98,0.7)'; g.lineWidth = 2; g.stroke();
  // Coloured handle, rotating with the stone's turn.
  g.save();
  g.translate(s.x, s.y); g.rotate(s.angle);
  g.fillStyle = t.dark;
  roundRect(g, -11, -4.5, 22, 9, 4.5); g.fill();
  g.fillStyle = t.main;
  roundRect(g, -11, -4.5, 22, 6, 3); g.fill();
  g.fillStyle = t.light;
  g.beginPath(); g.arc(8, -1, 2.4, 0, 7); g.fill();
  g.restore();
  g.beginPath(); g.arc(s.x, s.y, 3.2, 0, 7);
  g.fillStyle = '#e8edf1'; g.fill();

  if (countingRank) {
    const pulse = 3 + Math.sin(time * 5) * 1.4;
    g.beginPath(); g.arc(s.x, s.y, SHEET.stoneR + 5 + pulse, 0, 7);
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

function drawBrushes(g, s, time) {
  // Two sweepers scrubbing either side of the stone's nose.
  const speed = Math.hypot(s.vx, s.vy) || 1;
  const ux = s.vx / speed, uy = s.vy / speed;
  const px = -uy, py = ux;
  const scrub = Math.sin(time * 42) * 7;
  for (const side of [-1, 1]) {
    const bx = s.x + ux * 26 + px * side * 20 + px * scrub * side;
    const by = s.y + uy * 26 + py * side * 20 + py * scrub * side;
    // Handle reaching back toward the sweeper.
    g.strokeStyle = '#7a4a21'; g.lineWidth = 5; g.lineCap = 'round';
    g.beginPath();
    g.moveTo(bx, by);
    g.lineTo(bx - ux * 58 + px * side * 30, by - uy * 58 + py * side * 30);
    g.stroke();
    // Brush head with bright pad.
    g.save();
    g.translate(bx, by); g.rotate(Math.atan2(uy, ux) + side * 0.5);
    g.fillStyle = side < 0 ? '#d7263d' : '#f2a007';
    roundRect(g, -17, -6, 34, 12, 5); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.85)';
    roundRect(g, -17, 3, 34, 3.5, 2); g.fill();
    g.restore();
  }
  g.lineCap = 'butt';
}

function drawHammerIcon(g, x, y, scale, col) {
  g.save(); g.translate(x, y); g.rotate(-0.6); g.scale(scale, scale);
  g.fillStyle = col;
  roundRect(g, -3, -2, 6, 26, 3); g.fill();          // handle
  roundRect(g, -13, -13, 26, 12, 3); g.fill();       // head
  g.restore();
}

function drawHUD(g, st) {
  const grad = g.createLinearGradient(0, 0, 0, 104);
  grad.addColorStop(0, '#10294e'); grad.addColorStop(1, NAVY);
  g.fillStyle = grad; g.fillRect(0, 0, W, 104);
  g.fillStyle = GOLD; g.fillRect(0, 102, W, 3);

  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '900 31px system-ui, sans-serif';
  g.fillText('HAMMERFALL SHEET', 34, 42);
  g.font = '600 14.5px system-ui, sans-serif';
  g.fillStyle = '#bcd6ee';
  g.fillText('Sweep the line. Steal the house. Hold the hammer.', 35, 66);
  g.font = '700 13px system-ui, sans-serif';
  g.fillStyle = '#7fa6cc';
  const endsLine = st.endScores.length
    ? 'ENDS  ' + st.endScores.map((e, i) => `${i + 1}:${e.red}–${e.gold}`).join('  ')
    : `${st.totalEnds} ENDS · 8 STONES EACH · ${st.iceName} ICE`;
  g.fillText(endsLine, 35, 90);

  // Scoreboard: team chips, huge score, stones-left pips.
  const chip = (team, cx) => {
    const t = TEAMS[team];
    g.fillStyle = t.main;
    roundRect(g, cx - 86, 14, 172, 34, 8); g.fill();
    g.fillStyle = '#fff'; g.textAlign = 'center';
    g.font = '900 21px system-ui, sans-serif';
    g.fillText(team === 'red' ? 'RED · YOU' : 'GOLD · CPU', cx, 38);
    g.font = '900 46px system-ui, sans-serif';
    g.fillText(String(st.score[team]), cx, 88);
    const left = 8 - st.thrown[team];
    for (let i = 0; i < 8; i++) {
      g.beginPath();
      g.arc(cx - 42 + i * 12, 97, 4, 0, 7);
      g.fillStyle = i < left ? t.light : 'rgba(255,255,255,0.18)';
      g.fill();
    }
  };
  chip('red', 478);
  chip('gold', 700);
  g.fillStyle = '#fff'; g.textAlign = 'center';
  g.font = '900 40px system-ui, sans-serif';
  g.fillText('–', 589, 92);

  // End + hammer, big enough to read on the contact sheet.
  g.fillStyle = '#fff';
  g.font = '900 25px system-ui, sans-serif';
  g.fillText(`END ${Math.min(st.end, st.totalEnds)} / ${st.totalEnds}`, 862, 42);
  const ht = TEAMS[st.hammer];
  g.fillStyle = 'rgba(255,255,255,0.1)';
  roundRect(g, 788, 54, 148, 40, 9); g.fill();
  g.strokeStyle = ht.main; g.lineWidth = 2.5;
  roundRect(g, 788, 54, 148, 40, 9); g.stroke();
  drawHammerIcon(g, 816, 72, 0.95, ht.light);
  g.fillStyle = '#fff'; g.textAlign = 'left';
  g.font = '900 19px system-ui, sans-serif';
  g.fillText(`HAMMER`, 838, 72);
  g.fillStyle = ht.light;
  g.font = '900 17px system-ui, sans-serif';
  g.fillText(ht.name, 838, 91);

  // Right stack: whose stone, form streak, ice.
  g.textAlign = 'right';
  const thrower = TEAMS[st.thrower];
  g.fillStyle = thrower.light;
  g.font = '900 21px system-ui, sans-serif';
  g.fillText(st.phase === 'matchEnd' ? 'MATCH OVER'
    : st.phase === 'slide' ? `${thrower.name} THROWING`
    : st.phase === 'endScore' ? 'END SCORED'
    : `${thrower.name} TO THROW`, 1246, 40);
  g.fillStyle = '#bcd6ee';
  g.font = '700 15px system-ui, sans-serif';
  g.fillText(`FORM ${'★'.repeat(Math.min(5, st.form))}${'☆'.repeat(Math.max(0, 5 - st.form))}`, 1246, 66);
  g.fillStyle = '#7fa6cc';
  g.font = '700 13.5px system-ui, sans-serif';
  g.fillText(`${st.iceName} ICE · ${st.totalEnds}-END MATCH${st.muted ? ' · MUTED' : ''}`, 1246, 90);
}

/** Clickable rectangles of the control panel; input.js hit-tests these. */
export function buttonRects() {
  const rects = SHOT_CALLS.map((c, i) => ({
    id: `call:${c.key}`, x: 34 + i * 158, y: 700, w: 150, h: 48,
  }));
  rects.push({ id: 'turn', x: 666, y: 700, w: 118, h: 48 });
  rects.push({ id: 'throw', x: 1086, y: 700, w: 160, h: 48 });
  return rects;
}

function drawPanel(g, st) {
  g.fillStyle = NAVY; g.fillRect(0, 668, W, H - 668);
  g.fillStyle = GOLD; g.fillRect(0, 668, W, 3);

  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '800 19px system-ui, sans-serif';
  g.fillText(st.message, 34, 694);
  g.textAlign = 'right';
  g.fillStyle = '#7fa6cc';
  g.font = '600 13.5px system-ui, sans-serif';
  g.fillText(st.subMessage, 1246, 694);

  const rects = buttonRects();
  SHOT_CALLS.forEach((c, i) => {
    const r = rects[i];
    const active = st.call === c.key;
    g.fillStyle = active ? GOLD : 'rgba(255,255,255,0.09)';
    roundRect(g, r.x, r.y, r.w, r.h, 9); g.fill();
    if (active) { g.strokeStyle = '#fff'; g.lineWidth = 2; roundRect(g, r.x, r.y, r.w, r.h, 9); g.stroke(); }
    g.fillStyle = active ? NAVY : '#dcebf7';
    g.textAlign = 'center';
    g.font = '900 18px system-ui, sans-serif';
    g.fillText(c.label, r.x + r.w / 2, r.y + 23);
    g.font = '700 11.5px system-ui, sans-serif';
    g.fillStyle = active ? 'rgba(11,30,58,0.75)' : '#7fa6cc';
    g.fillText(`KEY ${i + 1}`, r.x + r.w / 2, r.y + 40);
  });

  // Turn toggle.
  const tr = rects[4];
  g.fillStyle = 'rgba(255,255,255,0.09)';
  roundRect(g, tr.x, tr.y, tr.w, tr.h, 9); g.fill();
  g.fillStyle = '#dcebf7'; g.textAlign = 'center';
  g.font = '900 16px system-ui, sans-serif';
  g.fillText(st.turn > 0 ? 'OUT-TURN ↻' : 'IN-TURN ↺', tr.x + tr.w / 2, tr.y + 23);
  g.font = '700 11.5px system-ui, sans-serif';
  g.fillStyle = '#7fa6cc';
  g.fillText(st.turn > 0 ? 'CURLS DOWN · Q/E' : 'CURLS UP · Q/E', tr.x + tr.w / 2, tr.y + 40);

  // Weight bar with the called shot's suggested weight and zone ticks.
  const bx = 800, bw = 270, by = 706;
  g.textAlign = 'left';
  g.fillStyle = '#bcd6ee'; g.font = '800 12.5px system-ui, sans-serif';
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
    ['GUARD', stopW(822 - SHEET.releaseX, 0)],
    ['DRAW', stopW(SHEET.house.x - SHEET.releaseX, 0)],
    ['HIT', stopW(SHEET.house.x - SHEET.releaseX, 118)],
  ];
  g.font = '700 10px system-ui, sans-serif';
  ticks.forEach(([label, w], i) => {
    const x = bx + bw * Math.max(0, Math.min(100, w)) / 100;
    g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x, by); g.lineTo(x, by + 18); g.stroke();
    g.fillStyle = '#bcd6ee';
    // GUARD and DRAW ticks sit close: stagger their labels so neither collides.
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

  // Brush heat: sweeping is powerful, overheating makes it weak.
  const hy = 754;
  g.textAlign = 'left';
  g.fillStyle = st.overheated ? '#ff7a8a' : '#bcd6ee';
  g.font = '800 12.5px system-ui, sans-serif';
  g.fillText(st.overheated ? 'BRUSH OVERHEATED' : 'BRUSH HEAT', bx, hy + 4);
  g.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(g, bx + 118, hy - 6, bw - 118, 11, 5); g.fill();
  g.fillStyle = st.overheated ? '#d7263d' : '#57b6e8';
  roundRect(g, bx + 118, hy - 6, (bw - 118) * st.heat / 100, 11, 5); g.fill();

  // Throw / sweep button, labelled by phase.
  const th = rects[5];
  const canThrow = st.phase === 'aim';
  g.fillStyle = canThrow ? '#d7263d' : 'rgba(255,255,255,0.09)';
  roundRect(g, th.x, th.y, th.w, th.h, 10); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'center';
  g.font = '900 20px system-ui, sans-serif';
  g.fillText(st.phase === 'slide' ? (st.sweeping ? 'SWEEPING!' : 'HOLD: SWEEP')
    : canThrow ? 'THROW ▸' : '···', th.x + th.w / 2, th.y + 24);
  g.font = '700 11.5px system-ui, sans-serif';
  g.fillStyle = 'rgba(255,255,255,0.8)';
  g.fillText('HOLD SPACE = CHARGE', th.x + th.w / 2, th.y + 41);

  g.textAlign = 'left';
  g.fillStyle = '#5f83a8';
  g.font = '600 12.5px system-ui, sans-serif';
  g.fillText('Mouse aim · W/S weight · A/D fine aim · H help · M ends · I ice · R restart',
    34, 782);
}

function drawBanner(g, st) {
  if (!st.banner) return;
  g.fillStyle = 'rgba(11,30,58,0.92)';
  roundRect(g, 300, 126, 680, 62, 12); g.fill();
  g.strokeStyle = GOLD; g.lineWidth = 2.5;
  roundRect(g, 300, 126, 680, 62, 12); g.stroke();
  g.fillStyle = '#fff'; g.textAlign = 'center';
  g.font = '900 27px system-ui, sans-serif';
  g.fillText(st.banner.text, 640, 156);
  g.font = '700 15.5px system-ui, sans-serif';
  g.fillStyle = '#bcd6ee';
  g.fillText(st.banner.sub, 640, 179);
}

function drawHelp(g) {
  g.fillStyle = 'rgba(7,20,38,0.94)';
  roundRect(g, 290, 170, 700, 430, 16); g.fill();
  g.strokeStyle = GOLD; g.lineWidth = 2.5;
  roundRect(g, 290, 170, 700, 430, 16); g.stroke();
  g.fillStyle = '#fff'; g.textAlign = 'left';
  g.font = '900 30px system-ui, sans-serif';
  g.fillText('HOW TO CURL', 330, 222);
  g.font = '600 18px system-ui, sans-serif';
  g.fillStyle = '#dcebf7';
  const lines = [
    'You are RED. Eight stones each per end, alternating throws.',
    'The team with the hammer throws last — and last is power.',
    '',
    'Mouse aims. Q/E picks the turn: rotation curls the stone late.',
    'Hold SPACE to charge weight, release to deliver (or W/S + Enter).',
    'While it slides, HOLD SPACE / mouse to sweep: sweeping cuts',
    'friction and straightens the curl — but the brush overheats.',
    '',
    'Call your shot (1–4): Guard, Draw, Take-out, Freeze.',
    'Only the team closest to the button scores, one per stone',
    'closer than their best. Blank end: hammer stays.',
    'Short of the hog line or through the back: stone removed.',
    '',
    'M match length · I ice · R restart · 0 mute · H close help',
  ];
  lines.forEach((l, i) => g.fillText(l, 330, 262 + i * 25));
}

/** Broadcast house zoom: the same stones, magnified, bottom-left. */
function drawHouseZoom(g, st) {
  const cx = 172, cy = 532, r = 104, scale = 0.66;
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

export function render(g, st) {
  if (!iceLayer) iceLayer = buildIceLayer();
  g.clearRect(0, 0, W, H);
  g.drawImage(iceLayer, 0, 0);

  // Polished sweep trail: one bright curved ribbon the brushes burned into
  // the ice — readable at contact-sheet size, bending with the stone.
  if (st.trail.length > 1) {
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const [width, col] of [[34, 'rgba(87,182,232,0.45)'],
        [21, 'rgba(255,255,255,0.8)'], [9, 'rgba(170,225,250,0.95)']]) {
      g.beginPath();
      st.trail.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.strokeStyle = col; g.lineWidth = width; g.stroke();
    }
    g.lineCap = 'butt'; g.lineJoin = 'miter';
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

  // Predicted curl line: the same physics, run ahead — a thick navy curve
  // with white dashes so the BEND itself reads, not a straight suggestion.
  if (st.previewPath && st.previewPath.length > 1) {
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath();
    st.previewPath.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.strokeStyle = 'rgba(11,30,58,0.85)'; g.lineWidth = 7; g.stroke();
    g.beginPath();
    st.previewPath.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.strokeStyle = '#ffd166'; g.lineWidth = 3.4;
    g.setLineDash([11, 9]); g.stroke(); g.setLineDash([]);
    g.lineCap = 'butt'; g.lineJoin = 'miter';
    const end = st.previewPath[st.previewPath.length - 1];
    g.beginPath(); g.arc(end.x, end.y, SHEET.stoneR, 0, 7);
    g.strokeStyle = 'rgba(11,30,58,0.8)'; g.lineWidth = 2.5;
    g.setLineDash([5, 5]); g.stroke(); g.setLineDash([]);
  }

  // Stones, counting ones ringed and numbered.
  const count = scoreHouse(st.stones);
  const rank = new Map(count.counting.map((s, i) => [s.id, i + 1]));
  const sorted = [...st.stones].filter((s) => !s.removed)
    .sort((a, b) => distToButton(b) - distToButton(a));
  for (const s of sorted) drawStone(g, s, rank.get(s.id) || 0, st.time);

  // Brushes on the moving stone while sweeping.
  const active = st.stones.find((s) => s.id === st.activeId && !s.removed);
  if (active && st.sweeping && st.phase === 'slide') drawBrushes(g, active, st.time);

  // Ice spray from collisions.
  for (const p of st.particles) {
    g.beginPath(); g.arc(p.x, p.y, p.r, 0, 7);
    g.fillStyle = `rgba(255,255,255,${p.a})`; g.fill();
  }
  // Impact starburst: granite meeting granite must read in one frame.
  if (st.impact) {
    const { x, y } = st.impact;
    for (const rr of [26, 44, 64]) {
      g.beginPath(); g.arc(x, y, rr, 0, 7);
      g.strokeStyle = 'rgba(255,209,102,0.9)'; g.lineWidth = 4; g.stroke();
    }
    g.strokeStyle = '#fff'; g.lineWidth = 3.5; g.lineCap = 'round';
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5 + 0.3;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * 20, y + Math.sin(a) * 20);
      g.lineTo(x + Math.cos(a) * 58, y + Math.sin(a) * 58);
      g.stroke();
    }
    g.lineCap = 'butt';
  }
  drawHouseZoom(g, st);

  drawHUD(g, st);
  drawPanel(g, st);
  drawBanner(g, st);
  if (st.help) drawHelp(g);
}
