// main.js — Hammerfall Sheet game flow: match state, turn order, delivery and
// sweeping input, shot calls, the skip advisor, three cameras, end scoring,
// hammer passing, and the staged screenshot scenes
// (?shot=cover|delivery|takeout|endscore) which build real positions from one
// legal match and pre-roll the same physics the live game uses.
//
// The two predicted lines are the heart of it: every frame the game runs the
// live physics ahead twice from the stone's exact position and velocity —
// once with the brushes working (bright SWEEP line), once with nobody
// sweeping (pale NO SWEEP ghost). Where they split is the player's decision,
// and the CURL readout is the measured bend of the arc, in centimetres.

import {
  W, H, PANEL_Y, SHEET, TEAMS, ICE, MATCH, SHOT_CALLS, OPPONENTS,
  CAMERAS, CAMERA_ORDER, CM_PER_PX, other, speedToWeight,
} from './config.js';
import {
  makeStone, cloneStones, deliver, step, anyMoving, applyOutOfPlay,
  scoreHouse, distToButton, inHouse, simulate, speedOf, aimForTarget,
  autoSweeping, sweepLine, lateralDeviation, lineSplit, pathYAt,
} from './physics.js';
import { chooseShot, adviseCalls } from './ai.js';
import { render, buttonRects, screenToWorld } from './render.js';
import { initAudio, click, setSlide, chime, toggleMute, isMuted } from './audio.js';

const params = new URLSearchParams(location.search);
let rngState = (parseInt(params.get('seed') || '7', 10) >>> 0) || 7;
const rng = () => {
  rngState = (rngState * 1664525 + 1013904223) >>> 0;
  return rngState / 4294967296;
};

const canvas = document.getElementById('game');
const g = canvas.getContext('2d');
canvas.width = W; canvas.height = H;

const st = {
  stones: [], phase: 'aim', time: 0,
  end: 1, totalEnds: 8, endScores: [],
  score: { red: 0, gold: 0 }, thrown: { red: 0, gold: 0 },
  hammer: 'gold', thrower: 'red',
  aim: 0, weight: 34, turn: 1, call: 'draw',
  target: null, suggestedWeight: null,
  previewPath: null, ghostPath: null, victimPath: null,
  curlCm: null, ghostGapCm: null, lineGapText: '', advisor: null, threat: null,
  trail: [], particles: [], activeId: null, sweeping: false,
  heat: 0, overheated: false,
  iceIndex: 1, iceName: ICE[1].name, friction: ICE[1].friction,
  opponentIndex: 0, opponent: OPPONENTS[0],
  camMode: 'sheet', cam: { ...CAMERAS.sheet }, camManual: false,
  houseZoom: false, showTable: false,
  message: '', subMessage: '', nextChip: '', nextDetail: '',
  help: false, muted: false, frozen: false, paused: false, impact: null,
};

let aiShot = null;        // the GOLD delivery being lined up
let phaseTimer = 0;
let activeCall = 'draw';  // call attached to the stone currently sliding
let activeTargetId = null;
let touched = false;
let charging = false;
let holdSweep = false;
let trailClock = 0;
let sprayClock = 0;
let lastResult = '';

const callHint = () => SHOT_CALLS.find((c) => c.key === st.call).hint;
const stopWeight = (dist, margin = 0) =>
  Math.max(2, Math.min(98, speedToWeight(Math.sqrt(2 * st.friction * dist) + margin)));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Where the called shot wants the stone, and the weight that gets it there.
 *  Margins are honest about sweeping: a swept draw/guard/freeze needs less
 *  release speed than the bare friction sum, a take-out needs hitting pace.
 *  TAKE-OUT/FREEZE with no opposing stone in the house report noTarget, so
 *  the advisor shows a dash instead of inventing a percentage. */
function callTarget(call, team) {
  const opp = other(team);
  const count = scoreHouse(st.stones);
  const oppShot = count.team === opp ? count.shot
    : st.stones.filter((s) => !s.removed && s.team === opp && inHouse(s))
        .sort((a, b) => distToButton(a) - distToButton(b))[0];
  const { house } = SHEET;
  if (call === 'guard') {
    const y = count.shot && count.team === team ? count.shot.y : SHEET.centerY;
    return { x: 822, y, label: 'GUARD', weight: stopWeight(822 - SHEET.releaseX, -28) };
  }
  if (call === 'takeout') {
    if (!oppShot) {
      return {
        x: house.x, y: house.y, label: 'TAKE-OUT (NO TARGET)', noTarget: true,
        weight: stopWeight(house.x - SHEET.releaseX, 118),
      };
    }
    return {
      x: oppShot.x, y: oppShot.y, label: 'TAKE-OUT', targetId: oppShot.id,
      weight: stopWeight(Math.hypot(oppShot.x - SHEET.releaseX, oppShot.y - SHEET.centerY), 118),
    };
  }
  if (call === 'freeze') {
    if (!oppShot) {
      return {
        x: house.x, y: house.y, label: 'FREEZE (NO TARGET)', noTarget: true,
        weight: stopWeight(house.x - SHEET.releaseX, -8),
      };
    }
    const x = oppShot.x - 34, y = oppShot.y;
    return {
      x, y, label: 'FREEZE', targetId: oppShot.id,
      weight: stopWeight(Math.hypot(x - SHEET.releaseX, y - SHEET.centerY), -8),
    };
  }
  return {
    x: house.x, y: house.y, label: 'DRAW',
    weight: stopWeight(house.x - SHEET.releaseX, -12),
  };
}

function aimAtTarget() {
  if (!st.target) return;
  // Solved at the suggested weight on the swept line, so the preview bends
  // home at the weight the call actually needs.
  st.aim = aimForTarget(st.target.x, st.target.y,
    st.suggestedWeight ?? st.weight, st.turn, st.friction,
    { sweep: st.call !== 'takeout' });
}

/** Run the physics ahead twice — swept and NO SWEEP — and measure the bend
 *  and the split. Called on every aim change and every slide frame. */
function refreshLines() {
  const release = { x: SHEET.releaseX, y: SHEET.centerY };
  const button = { x: SHEET.house.x, y: SHEET.house.y };
  let swept = null;
  let ghost = null;

  if (st.phase === 'aim' || st.phase === 'aiAim') {
    const shot = st.phase === 'aiAim' && aiShot
      ? aiShot : { aim: st.aim, weight: st.weight, turn: st.turn };
    const trial = (sweep) => {
      const stones = cloneStones(st.stones);
      const stone = makeStone(st.thrower, SHEET.releaseX, SHEET.centerY);
      stones.push(stone);
      deliver(stone, shot.aim, shot.weight, shot.turn);
      return simulate(stones, st.friction, 1100, stone,
        sweep ? { sweepWhen: sweepLine, sweepStoneId: stone.id } : {}).path;
    };
    swept = trial(true);
    ghost = trial(false);
  } else if (st.phase === 'slide') {
    const trial = (sweep) => {
      const stones = cloneStones(st.stones);
      const stone = stones.find((s) => s.id === st.activeId);
      if (!stone || stone.removed || !stone.moving) return null;
      return simulate(stones, st.friction, 1100, stone,
        sweep ? { sweepWhen: sweepLine, sweepStoneId: stone.id } : {}).path;
    };
    swept = trial(true);
    ghost = trial(false);
  }

  st.previewPath = swept;
  st.ghostPath = ghost;
  if (swept && swept.length > 1) {
    const arc = st.phase === 'slide' ? [...st.trail, ...swept] : swept;
    st.curlCm = Math.round(lateralDeviation(arc, release, button) * CM_PER_PX);
    st.ghostGapCm = ghost
      ? Math.round(lineSplit(swept, ghost) * CM_PER_PX) : null;
    // The gap label must say where the split was measured. "WIDE AT THE
    // HOUSE" is only true when both lines actually reach the house; a
    // ghost that dies short of the rings is labelled short, with no
    // invented width (the endpoint fallback can read hundreds of cm).
    const reachesHouse = (path) => !!path && path.some((p) =>
      Math.hypot(p.x - button.x, p.y - button.y) <= SHEET.house.r + SHEET.stoneR);
    const sweptIn = reachesHouse(swept);
    const ghostIn = reachesHouse(ghost);
    if (ghost && sweptIn && ghostIn &&
        pathYAt(swept, 950) != null && pathYAt(ghost, 950) != null) {
      st.lineGapText = `NO-SWEEP LINE ${st.ghostGapCm} cm WIDE AT THE HOUSE`;
    } else if (ghost && sweptIn && ghostIn) {
      st.lineGapText = `LINES FINISH ${st.ghostGapCm} cm APART IN THE HOUSE`;
    } else if (ghost && sweptIn && !ghostIn) {
      st.lineGapText = 'NO SWEEP STOPS SHORT OF THE HOUSE';
    } else if (ghost && !sweptIn && ghostIn) {
      st.lineGapText = 'SWEPT LINE STOPS SHORT OF THE HOUSE';
    } else if (ghost) {
      st.lineGapText = 'NEITHER LINE REACHES THE HOUSE';
    } else {
      st.lineGapText = '';
    }
  } else {
    st.curlCm = null;
    st.ghostGapCm = null;
    st.lineGapText = '';
  }
}

/** Skip advisor percentages for all four calls, from simulation. */
function refreshAdvisor() {
  const targets = {};
  for (const c of SHOT_CALLS) targets[c.key] = callTarget(c.key, st.thrower);
  st.advisor = adviseCalls(st.stones, st.thrower, st.friction, st.turn, targets);
}

/** A guard that is visibly working: the thrower's guard stone sitting on the
 *  take-out line to their closest house stone. */
function refreshThreat() {
  st.threat = null;
  const protectedStone = st.stones
    .filter((s) => !s.removed && s.team === st.thrower && inHouse(s))
    .sort((a, b) => distToButton(a) - distToButton(b))[0];
  if (!protectedStone) return;
  const from = { x: SHEET.releaseX, y: SHEET.centerY };
  const dx = protectedStone.x - from.x, dy = protectedStone.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  let best = null;
  for (const s of st.stones) {
    if (s.removed || s.team !== st.thrower || s.id === protectedStone.id) continue;
    if (s.x < SHEET.farHogX || s.x > SHEET.house.x - SHEET.house.r + 34) continue;
    const d = Math.abs((s.x - from.x) * dy - (s.y - from.y) * dx) / len;
    if (d < 34 && (!best || d < best.d)) best = { s, d };
  }
  if (best) {
    st.threat = {
      from, guard: { x: best.s.x, y: best.s.y },
      to: { x: protectedStone.x, y: protectedStone.y },
    };
  }
}

function setupThrow() {
  st.impact = null;
  st.victimPath = null;
  st.activeId = null;
  st.sweeping = false;
  if (!st.camManual) st.camMode = 'sheet';
  if (st.thrown.red >= MATCH.stonesPerTeam && st.thrown.gold >= MATCH.stonesPerTeam) {
    finishEnd();
    return;
  }
  if (st.thrower === 'red') {
    st.phase = 'aim';
    st.target = callTarget(st.call, 'red');
    st.suggestedWeight = st.target.weight;
    aimAtTarget();
    st.message = `RED to throw — ${st.call.toUpperCase()} called`;
    st.subMessage = lastResult || callHint();
  } else {
    const left = MATCH.stonesPerTeam - st.thrown.gold;
    aiShot = chooseShot(st.stones, 'gold', left, st.hammer === 'gold',
      st.friction, rng, st.opponent);
    st.phase = 'aiAim';
    phaseTimer = 1.05;
    st.call = aiShot.call;
    st.target = callTarget(aiShot.call, 'gold');
    // Ring the stone the skip actually planned against, not a re-picked one.
    if (aiShot.plan && aiShot.plan.target) {
      st.target = { ...st.target, x: aiShot.plan.target.x, y: aiShot.plan.target.y };
    }
    st.suggestedWeight = aiShot.weight;
    st.weight = aiShot.weight;
    st.turn = aiShot.turn;
    st.message = `GOLD ${st.opponent.label.toLowerCase()} is reading the house…`;
    st.subMessage = lastResult || `GOLD calls ${aiShot.call.toUpperCase()}`;
  }
  refreshThreat();
  refreshAdvisor();
  refreshLines();
}

function deliverCurrent(aim, weight, turn, call) {
  const stone = makeStone(st.thrower, SHEET.releaseX, SHEET.centerY);
  st.stones.push(stone);
  deliver(stone, aim, weight, turn);
  st.thrown[st.thrower]++;
  st.activeId = stone.id;
  activeCall = call;
  activeTargetId = st.target ? st.target.targetId || null : null;
  touched = false;
  st.heat = 0;            // fresh brushes every throw
  st.overheated = false;
  st.phase = 'slide';
  st.trail = [];
  if (!st.camManual) st.camMode = 'delivery'; // auto-follow the stone
  st.message = st.thrower === 'red'
    ? 'Stone away — HOLD SPACE / mouse to sweep!'
    : `GOLD throws the ${call.toUpperCase()}…`;
  st.subMessage = 'Sweeping holds the line and carries the stone';
  refreshLines();
}

function spray(x, y, impact) {
  const n = Math.min(26, 6 + impact / 9);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, v = 30 + rng() * impact * 0.55;
    st.particles.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 26,
      r: 1.4 + rng() * 2.4, a: 0.95,
    });
  }
}

/** Ice spray off the brush heads while sweeping: a proper fan of grains
 *  kicked sideways off each head, so the work reads at thumbnail size. */
function brushSpray(active) {
  const speed = speedOf(active) || 1;
  const ux = active.vx / speed, uy = active.vy / speed;
  const px = -uy, py = ux;
  for (const side of [-1, 1]) {
    const bx = active.x + ux * 34 + px * side * 26;
    const by = active.y + uy * 34 + py * side * 26;
    for (let i = 0; i < 4; i++) {
      st.particles.push({
        x: bx + (rng() - 0.5) * 24, y: by + (rng() - 0.5) * 24,
        vx: px * side * (34 + rng() * 62) - ux * 22,
        vy: py * side * (34 + rng() * 62) - uy * 22 - 16,
        r: 1.7 + rng() * 2.6, a: 0.95,
      });
    }
  }
}

function calledIt(stone) {
  if (!stone || stone.removed) return false;
  if (activeCall === 'guard') {
    return stone.x > SHEET.farHogX && stone.x < SHEET.house.x - SHEET.house.r + 34 &&
      Math.abs(stone.y - SHEET.centerY) < 118;
  }
  if (activeCall === 'draw') return inHouse(stone);
  const victim = st.stones.find((s) => s.id === activeTargetId);
  if (activeCall === 'takeout') return !!victim && (victim.removed || !inHouse(victim));
  if (activeCall === 'freeze') {
    return !!victim && Math.hypot(stone.x - victim.x, stone.y - victim.y) <= 54;
  }
  return false;
}

function resolveThrow() {
  const stone = st.stones.find((s) => s.id === st.activeId);
  const hogged = applyOutOfPlay(st.stones, stone, touched);
  const count = scoreHouse(st.stones);
  if (st.thrower === 'red') {
    lastResult = calledIt(stone)
      ? `Called it! The ${activeCall.toUpperCase()} lands`
      : hogged === 'hogged'
        ? 'Hogged — short of the hog line, stone removed'
        : stone && stone.removed ? 'Through the house — stone removed'
        : `The ${activeCall.toUpperCase()} misses its mark`;
  } else {
    lastResult = hogged === 'hogged' ? 'GOLD hogs it — stone removed'
      : count.team ? `${TEAMS[count.team].name} lying ${count.points} in the house`
      : 'House is empty';
  }
  st.thrower = other(st.thrower);
  setupThrow();
}

function finishEnd() {
  const count = scoreHouse(st.stones);
  const entry = { red: 0, gold: 0 };
  const hammerBefore = st.hammer;
  if (count.team) {
    entry[count.team] = count.points;
    st.score[count.team] += count.points;
    st.hammer = other(count.team); // hammer goes to the team that did not score
  } // blank end: hammer stays where it is
  st.endScores.push(entry);
  st.phase = 'endScore';
  phaseTimer = 4.2;
  st.previewPath = null;
  st.ghostPath = null;
  st.lineGapText = '';
  if (!st.camManual) st.camMode = 'end'; // tight on the house between ends
  const tied = st.score.red === st.score.gold;
  const lastEnd = st.end >= st.totalEnds;
  // A steal keeps the hammer where it already was: say "stays", not
  // "passes", when the non-scoring team held it all along.
  st.message = count.team
    ? `End ${st.end} scored — ${TEAMS[count.team].name} +${count.points}, hammer ${st.hammer === hammerBefore ? 'stays with' : 'passes to'} ${TEAMS[st.hammer].name}`
    : `End ${st.end} blank — hammer stays with ${TEAMS[st.hammer].name}`;
  if (lastEnd && !tied) {
    const next = OPPONENTS[(st.opponentIndex + 1) % OPPONENTS.length];
    st.nextChip = 'MATCH OVER';
    st.nextDetail = `Next match vs GOLD ${next.label}`;
    st.subMessage = `Final: RED ${st.score.red}–${st.score.gold} GOLD`;
  } else {
    st.nextChip = `END ${st.end + 1} NEXT`;
    st.nextDetail = `${st.iceName} ICE · vs GOLD ${st.opponent.label.replace(' SKIP', '')}`;
    st.subMessage = `RED ${st.score.red}–${st.score.gold} GOLD · counting stones numbered`;
  }
  chime(count.team === 'red');
}

function afterEnd() {
  const tied = st.score.red === st.score.gold;
  if (st.end >= st.totalEnds && !tied) {
    st.phase = 'matchEnd';
    const winner = st.score.red > st.score.gold ? 'RED' : 'GOLD';
    const next = OPPONENTS[(st.opponentIndex + 1) % OPPONENTS.length];
    st.message = `${winner} wins ${Math.max(st.score.red, st.score.gold)}–${Math.min(st.score.red, st.score.gold)}`;
    st.subMessage = `Press R for a rematch vs GOLD ${next.label} · O opponent · I ice`;
    return;
  }
  if (st.end >= st.totalEnds && tied) st.totalEnds++; // extra end
  st.end++;
  st.stones = [];
  st.thrown = { red: 0, gold: 0 };
  st.trail = [];
  st.thrower = other(st.hammer);
  st.call = 'draw';
  lastResult = `End ${st.end}: ${TEAMS[st.hammer].name} holds the hammer`;
  setupThrow();
}

function newMatch() {
  st.end = 1;
  st.endScores = [];
  st.score = { red: 0, gold: 0 };
  st.thrown = { red: 0, gold: 0 };
  st.stones = [];
  st.trail = [];
  st.particles = [];
  st.hammer = 'gold';
  st.thrower = 'red';
  st.call = 'draw';
  st.heat = 0;
  st.overheated = false;
  st.camMode = 'sheet';
  st.camManual = false;
  // A restart must thaw everything: a screenshot scene is frozen, a paused
  // game is paused, and neither state may leak into the fresh match.
  st.frozen = false;
  st.paused = false;
  st.help = false;
  st.impact = null;
  st.victimPath = null;
  st.lineGapText = '';
  charging = false;
  holdSweep = false;
  st.opponent = OPPONENTS[st.opponentIndex];
  lastResult = `GOLD ${st.opponent.label.toLowerCase()} holds the hammer — you throw first`;
  setupThrow();
}

/** Camera target for this frame: fixed sheet/house views, delivery view
 *  following the sliding stone with the stone left of centre. */
function camTarget() {
  const base = CAMERAS[st.camMode];
  if (st.camMode !== 'delivery') return { ...base };
  const active = st.stones.find((s) => s.id === st.activeId && !s.removed);
  if (!active || st.phase !== 'slide') return { ...base };
  return {
    scale: base.scale,
    cx: clamp(active.x + 150, 340, 880),
    cy: 385 + (active.y - SHEET.centerY) * 0.35,
  };
}

function update(dt) {
  if (st.frozen || st.paused) return;
  st.time += dt;

  // Smooth camera glide toward its target.
  const target = camTarget();
  const k = 1 - Math.exp(-dt * 4.5);
  st.cam.cx += (target.cx - st.cam.cx) * k;
  st.cam.cy += (target.cy - st.cam.cy) * k;
  st.cam.scale += (target.scale - st.cam.scale) * k;

  for (const p of st.particles) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt; p.a -= dt * 1.5;
  }
  st.particles = st.particles.filter((p) => p.a > 0);
  for (const p of st.trail) p.a -= dt * 0.22;
  st.trail = st.trail.filter((p) => p.a > 0);

  if (charging && st.phase === 'aim') {
    st.weight = Math.min(100, st.weight + 52 * dt);
    refreshLines();
  }

  if (st.phase === 'aiAim') {
    phaseTimer -= dt;
    if (phaseTimer <= 0 && aiShot) {
      deliverCurrent(aiShot.aim, aiShot.weight, aiShot.turn, aiShot.call);
    }
  } else if (st.phase === 'slide') {
    const active = st.stones.find((s) => s.id === st.activeId);
    // Who sweeps: the player by hand, the GOLD skip when its stone runs short.
    let wantSweep = false;
    if (active && !active.removed) {
      if (active.team === 'red') wantSweep = holdSweep;
      else wantSweep = autoSweeping(active); // same rule the AI searched with
    }
    // Overheated brushes sweep weak, never dead: power drops, play goes on.
    st.sweeping = wantSweep && !!active && active.moving;
    const sweepPower = st.overheated ? 0.45 : 1;
    if (st.sweeping) {
      st.heat = Math.min(100, st.heat + MATCH.heatRise * dt);
      if (st.heat >= 100) st.overheated = true;
    } else {
      st.heat = Math.max(0, st.heat - MATCH.heatFall * dt);
      if (st.overheated && st.heat < 35) st.overheated = false;
    }

    const steps = Math.max(1, Math.round(dt / (1 / 240)));
    for (let i = 0; i < steps; i++) {
      const events = step(st.stones, dt / steps, {
        friction: st.friction,
        sweepingId: st.sweeping ? st.activeId : null,
        sweepPower,
      });
      for (const e of events) {
        touched = true;
        st.impact = { x: e.x, y: e.y };
        spray(e.x, e.y, e.impact);
        click(e.impact);
        // Dashed path for the struck stone, from the same physics run ahead.
        const victim = e.a.id === st.activeId ? e.b : e.a;
        if (victim.moving && speedOf(victim) > 60) {
          const trial = cloneStones(st.stones);
          const vClone = trial.find((s) => s.id === victim.id);
          st.victimPath = simulate(trial, st.friction, 700, vClone).path;
        }
      }
    }
    if (active && active.moving) {
      trailClock -= dt;
      if (trailClock <= 0) {
        trailClock = 0.028;
        st.trail.push({
          x: active.x, y: active.y, a: 1,
          rot: Math.atan2(active.vy, active.vx),
        });
        if (st.trail.length > 220) st.trail.shift();
      }
      if (st.sweeping) {
        sprayClock -= dt;
        if (sprayClock <= 0) { sprayClock = 0.05; brushSpray(active); }
      }
    }
    setSlide(active ? speedOf(active) : 0, st.sweeping);
    refreshLines();
    if (!anyMoving(st.stones)) {
      st.phase = 'settle';
      phaseTimer = 0.55;
      st.sweeping = false;
      st.previewPath = null;
      st.ghostPath = null;
      setSlide(0, false);
    }
  } else if (st.phase === 'settle') {
    phaseTimer -= dt;
    if (phaseTimer <= 0) resolveThrow();
  } else if (st.phase === 'endScore') {
    phaseTimer -= dt;
    if (phaseTimer <= 0) afterEnd();
  }
}

// ---------- input ----------
function canvasPos(ev) {
  const r = canvas.getBoundingClientRect();
  return {
    x: (ev.clientX - r.left) * W / r.width,
    y: (ev.clientY - r.top) * H / r.height,
  };
}

function setCall(call) {
  if (st.phase !== 'aim') return;
  st.call = call;
  st.target = callTarget(call, 'red');
  st.suggestedWeight = st.target.weight;
  aimAtTarget();
  st.message = `RED to throw — ${call.toUpperCase()} called`;
  st.subMessage = callHint();
  refreshLines();
}

canvas.addEventListener('pointermove', (ev) => {
  if (st.paused || st.phase !== 'aim') return;
  const p = canvasPos(ev);
  if (p.y > PANEL_Y) return;
  // Aim through the camera transform: the mouse point is a world point in
  // every camera, so the preview line is exact wherever you stand.
  const world = screenToWorld(st, p.x, p.y);
  st.aim = clamp(
    Math.atan2(world.y - SHEET.centerY, Math.max(60, world.x - SHEET.releaseX)),
    -0.26, 0.26);
  refreshLines();
});

canvas.addEventListener('pointerdown', (ev) => {
  if (st.paused) return; // paused means paused: no throws behind the freeze
  initAudio();
  const p = canvasPos(ev);
  const hit = buttonRects().find((r) =>
    p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h);
  if (hit) {
    if (hit.id.startsWith('call:')) setCall(hit.id.slice(5));
    else if (hit.id === 'turn' && st.phase === 'aim') {
      st.turn *= -1; aimAtTarget(); refreshAdvisor(); refreshLines();
    } else if (hit.id === 'throw' && st.phase === 'aim') {
      deliverCurrent(st.aim, st.weight, st.turn, st.call);
    } else if (hit.id === 'throw' && st.phase === 'slide') holdSweep = true;
    return;
  }
  if (st.phase === 'aim') { charging = true; st.weight = 14; }
  else if (st.phase === 'slide') holdSweep = true;
});

window.addEventListener('pointerup', () => {
  // Paused means paused on release too: letting go behind the pause must
  // never deliver the stone.
  if (st.paused) { charging = false; holdSweep = false; return; }
  if (charging && st.phase === 'aim') {
    charging = false;
    deliverCurrent(st.aim, st.weight, st.turn, st.call);
  }
  charging = false;
  holdSweep = false;
});

window.addEventListener('keydown', (ev) => {
  const k = ev.key.toLowerCase();
  if (st.paused && k !== 'p' && k !== 'h') return;
  initAudio();
  if (k === ' ') {
    ev.preventDefault();
    if (ev.repeat) return;
    if (st.phase === 'aim') { charging = true; st.weight = 14; }
    else if (st.phase === 'slide') holdSweep = true;
  } else if (k === 'enter' && st.phase === 'aim') {
    deliverCurrent(st.aim, st.weight, st.turn, st.call);
  } else if (['1', '2', '3', '4'].includes(k)) {
    setCall(SHOT_CALLS[Number(k) - 1].key);
  } else if (k === 'q' || k === 'e') {
    if (st.phase === 'aim') {
      st.turn = k === 'q' ? -1 : 1;
      aimAtTarget(); refreshAdvisor(); refreshLines();
    }
  } else if (k === 'w' || k === 's') {
    if (st.phase === 'aim') {
      st.weight = clamp(st.weight + (k === 'w' ? 1.5 : -1.5), 2, 100);
      refreshLines();
    }
  } else if (k === 'a' || k === 'd' || k === 'arrowleft' || k === 'arrowright') {
    if (st.phase === 'aim') {
      const dir = (k === 'a' || k === 'arrowleft') ? -1 : 1;
      st.aim = clamp(st.aim + dir * 0.0022, -0.26, 0.26);
      refreshLines();
    }
  } else if (k === 'c') {
    // Cycle cameras. Locking delivery/house stops the auto-follow; cycling
    // back to sheet hands control back to the auto camera.
    const i = CAMERA_ORDER.indexOf(st.camMode);
    st.camMode = CAMERA_ORDER[(i + 1) % CAMERA_ORDER.length];
    st.camManual = st.camMode !== 'sheet';
  } else if (k === 'z') st.houseZoom = !st.houseZoom;
  else if (k === 't') st.showTable = !st.showTable;
  else if (k === 'o') {
    st.opponentIndex = (st.opponentIndex + 1) % OPPONENTS.length;
    newMatch();
  } else if (k === 'h') st.help = !st.help;
  else if (k === 'p') st.paused = !st.paused;
  else if (k === '0') st.muted = toggleMute() || isMuted();
  else if (k === 'r') {
    if (st.phase === 'matchEnd') {
      st.opponentIndex = (st.opponentIndex + 1) % OPPONENTS.length;
    }
    newMatch();
  } else if (k === 'm') {
    st.totalEnds = st.totalEnds === 8 ? 4 : 8;
    newMatch();
  } else if (k === 'i') {
    st.iceIndex = (st.iceIndex + 1) % ICE.length;
    st.iceName = ICE[st.iceIndex].name;
    st.friction = ICE[st.iceIndex].friction;
    newMatch();
  }
});

window.addEventListener('keyup', (ev) => {
  if (ev.key !== ' ') return;
  if (st.paused) { charging = false; holdSweep = false; return; }
  if (charging && st.phase === 'aim') {
    charging = false;
    deliverCurrent(st.aim, st.weight, st.turn, st.call);
  }
  charging = false;
  holdSweep = false;
});

// ---------- screenshot scenes: one legal match, real physics, frozen frame --
// End 3 delivery (2–2) -> end 6 take-out (RED 6–4) -> end 7 scored GOLD +2
// (RED 6–7, hammer RED) -> end 8 last stone. Scores, hammer and stone counts
// are consistent across all four frames; positions are pre-rolled, not drawn.
const MATCH_ENDS = [
  { red: 2, gold: 0 }, { red: 0, gold: 2 }, { red: 1, gold: 0 },
  { red: 0, gold: 2 }, { red: 3, gold: 0 }, { red: 0, gold: 1 },
  { red: 0, gold: 2 },
];

function place(team, x, y, angle = 0.4) {
  const s = makeStone(team, x, y);
  s.angle = angle;
  s.delivered = true;
  st.stones.push(s);
  return s;
}

function sceneBase(end, score, hammer, thrown, endsPlayed) {
  st.end = end; st.score = score; st.hammer = hammer;
  st.thrown = thrown; st.endScores = MATCH_ENDS.slice(0, endsPlayed);
  st.frozen = true; st.time = 1.35;
  st.opponent = OPPONENTS[0];
  st.iceName = ICE[1].name; st.friction = ICE[1].friction;
}

function snapCam(mode) {
  st.camMode = mode;
  st.cam = { ...CAMERAS[mode] };
  st.camManual = mode !== 'sheet';
}

function preRoll(active, untilX, sweep) {
  // Run the live physics forward, laying the brush lane as a sweeper would.
  // Spray particles age and drift exactly as update() ages them live, so
  // the frozen frame shows spray at the brush heads — not every grain
  // emitted since the hack piled up along the whole trail.
  let guard = 0;
  while (active.moving && active.x < untilX && guard++ < 1600) {
    step(st.stones, 1 / 120, {
      friction: st.friction, sweepingId: sweep ? active.id : null,
    });
    for (const p of st.particles) {
      p.x += p.vx / 120; p.y += p.vy / 120; p.vy += 260 / 120; p.a -= 1.5 / 120;
    }
    st.particles = st.particles.filter((p) => p.a > 0);
    if (guard % 4 === 0) {
      st.trail.push({
        x: active.x, y: active.y, a: 1,
        rot: Math.atan2(active.vy, active.vx),
      });
    }
    // Same 0.05s spray cadence as live play (sprayClock in update).
    if (sweep && guard % 6 === 0) brushSpray(active);
  }
}

function buildScene(name) {
  if (name === 'cover') {
    // End 8 of 8. RED trails 6–7 with the hammer; GOLD is counting two
    // (shot stone 34px from the button, second 54px, RED's best 59px) and
    // a RED guard sits on the take-out line to that RED stone. The last
    // stone is thrown wide and curling in, swept: the swept line taps the
    // GOLD shot stone into its partner and both finish behind RED's stone,
    // so RED counts two and wins 8–7. Without sweeping the ghost line curls
    // under the house and stops short — the split is the picture.
    sceneBase(8, { red: 6, gold: 7 }, 'red', { red: 8, gold: 8 }, 7);
    place('gold', 1046, 358, 0.8);          // GOLD counting 1
    place('gold', 1074, 408, 2.1);          // GOLD counting 2
    place('red', 1052, 438, 1.2);           // RED best, behind both
    place('red', 862, 426, 1.7);            // guard on the take-out line
    place('gold', 950, 452, 0.5);
    place('red', 1120, 430, 0.2);
    place('red', 896, 478, 2.6);
    place('gold', 1148, 318, 2.8);
    place('gold', 880, 262, 1.9);
    place('red', 1160, 470, 0.9);
    const active = makeStone('red', SHEET.releaseX, SHEET.centerY);
    st.stones.push(active);
    const aim = -10.9 * Math.PI / 180, weight = 34.5;
    deliver(active, aim, weight, 1);
    st.activeId = active.id;
    st.thrower = 'red';
    preRoll(active, 680, true);
    st.phase = 'slide'; st.sweeping = true; st.heat = 46;
    st.call = 'draw'; st.weight = weight; st.turn = 1; st.aim = aim;
    st.target = callTarget('draw', 'red');
    st.suggestedWeight = st.target.weight;
    snapCam('sheet');
    refreshThreat();
    refreshLines();
    st.message = 'Last stone. Draw to the button wins 8–7.';
    st.subMessage = 'GOLD counting 2 · hammer RED';
  } else if (name === 'delivery') {
    // End 3, 2–2, RED holds the hammer and is lining up the draw. Delivery
    // camera on the curler in the lunge; the swept line bends wide of the
    // button and curls back, the ghost bends under it, and the advisor
    // prices all four calls from simulation.
    sceneBase(3, { red: 2, gold: 2 }, 'red', { red: 3, gold: 4 }, 2);
    place('gold', 1038, 372, 1.1);          // GOLD shot
    place('red', 1096, 452, 2.4);
    place('gold', 856, 398, 0.3);           // GOLD guard
    place('red', 968, 448, 1.8);
    place('gold', 1112, 330, 2.9);
    place('red', 896, 252, 0.6);
    place('gold', 940, 478, 1.4);
    st.thrower = 'red';
    st.phase = 'aim';
    st.call = 'draw'; st.turn = 1;
    st.target = callTarget('draw', 'red');
    st.suggestedWeight = st.target.weight;
    st.weight = st.suggestedWeight;
    aimAtTarget();
    snapCam('delivery');
    refreshThreat();
    refreshAdvisor();
    refreshLines();
    st.message = 'Delivery — aim wide, let the curl bring it home';
    st.subMessage = 'Advisor prices every call';
  } else if (name === 'takeout') {
    // End 6, RED leads 6–4, GOLD holds the hammer. House camera: RED's
    // take-out has just met the GOLD shot stone, which is on its dashed way
    // to the back line while RED's counters stand numbered.
    sceneBase(6, { red: 6, gold: 4 }, 'gold', { red: 7, gold: 6 }, 5);
    const victim = place('gold', 1022, 366, 0.9);
    place('red', 1078, 432, 2.0);
    place('gold', 958, 434, 1.4);
    place('red', 1122, 348, 0.1);
    // 36px from the RED at (1078,432): clear of the 32px stone diameter,
    // so no two resting stones overlap in the staged house.
    place('gold', 1097, 463, 2.9);
    place('red', 902, 456, 1.8);
    place('gold', 846, 296, 0.6);
    place('red', 812, 472, 2.6);
    const active = makeStone('red', SHEET.releaseX, SHEET.centerY);
    st.stones.push(active);
    st.thrower = 'red';
    // In-turn hit with real pace: the victim leaves toward the back line.
    // At the frozen frame RED counts two (the shooter, then the stone at
    // (1078,432)); run to rest the shooter rolls on through and out, and
    // RED is left counting one — both verified against this physics, and
    // the caption claims only what the frame shows.
    const weight = stopWeight(victim.x - SHEET.releaseX, 150);
    deliver(active,
      aimForTarget(victim.x, victim.y, weight, -1, st.friction) - 0.008,
      weight, -1);
    st.activeId = active.id;
    // Pre-roll to just after granite meets granite.
    let guard = 0, hit = null;
    while (active.moving && guard++ < 1600 && !hit) {
      const events = step(st.stones, 1 / 120, { friction: st.friction, sweepingId: null });
      if (guard % 4 === 0) {
        st.trail.push({ x: active.x, y: active.y, a: 1, rot: Math.atan2(active.vy, active.vx) });
      }
      if (events.length) hit = events[0];
    }
    for (let i = 0; i < 30; i++) {
      step(st.stones, 1 / 120, { friction: st.friction, sweepingId: null });
    }
    if (hit) {
      spray(hit.x, hit.y, 240);
      st.impact = { x: hit.x, y: hit.y };
      const trial = cloneStones(st.stones);
      const vClone = trial.find((s) => s.id === victim.id);
      st.victimPath = simulate(trial, st.friction, 700, vClone).path;
    }
    for (const p of st.particles) { p.x += p.vx * 0.05; p.y += p.vy * 0.05; }
    st.phase = 'slide'; st.sweeping = false; st.heat = 40;
    st.call = 'takeout'; st.weight = weight; st.turn = -1;
    st.suggestedWeight = weight;
    snapCam('house');
    st.message = 'Take-out — GOLD shot stone on its way out';
    st.subMessage = 'Counting stones numbered';
  } else if (name === 'endscore') {
    // End 7 scored: GOLD steals +2 to lead 7–6. RED held the hammer for
    // end 7, so the hammer STAYS with RED for the final end — it does not
    // pass. The frame stays alive — house with numbered counters, a RED
    // freeze touching the GOLD shot stone, the guard that held — shot
    // tight on the end camera with the score-by-end table clear of the
    // house and the final-end decision in the panel. No modal banner.
    sceneBase(7, { red: 6, gold: 7 }, 'red', { red: 8, gold: 8 }, 7);
    place('gold', 1018, 372, 0.7);          // counting 1
    place('gold', 1052, 406, 2.2);          // counting 2
    place('red', 986, 364, 1.9);            // freeze, touching the shot stone
    place('red', 1096, 340, 0.4);
    place('gold', 950, 452, 1.6);
    place('red', 862, 426, 2.7);            // the guard that held
    place('gold', 1148, 318, 0.9);
    place('red', 896, 478, 1.3);
    st.thrower = 'gold';
    st.phase = 'endScore';
    st.call = 'draw'; st.weight = 34; st.turn = 1;
    st.suggestedWeight = stopWeight(SHEET.house.x - SHEET.releaseX, -12);
    st.nextChip = 'END 8 NEXT';
    st.nextDetail = 'STANDARD ICE · vs GOLD AGGRESSIVE';
    snapCam('end');
    st.message = 'End 7 scored — GOLD +2, hammer stays RED';
    st.subMessage = 'Final end next · RED needs two to win 8–7';
  }
}

// ---------- boot ----------
const shot = params.get('shot');
if (shot) buildScene(shot);
else newMatch();

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);
  render(g, st);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// A small handle for headless play-tests: read state, throw a real stone,
// and re-run the same simulations the screen is showing.
window.HAMMERFALL = {
  state: st,
  throwStone: (aim, weight, turn) => {
    if (st.phase === 'aim') deliverCurrent(aim, weight, turn, st.call);
  },
  setCall,
  newMatch,
  debug: {
    scoreHouse, simulate, cloneStones, adviseCalls, lateralDeviation,
    lineSplit, refreshLines, refreshAdvisor, callTarget,
  },
};
