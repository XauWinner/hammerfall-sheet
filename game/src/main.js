// main.js — Hammerfall Sheet v3 game flow: campaign ladder of six named
// skips, Daily Sheet, Blitz shot clock, the polished lane, match state,
// delivery and sweeping input, shot calls, skip advisor, three cameras,
// end scoring, hammer passing, and the staged screenshot scenes
// (?shot=cover|delivery|takeout|campaign) built from real physics
// pre-rolls of one legal campaign final.
//
// The polished lane is recorded here: while the brushes work, the ice
// under them is remembered for the rest of the end, and every later
// simulation — preview lines, advisor, AI search — runs on that same
// polished ice. Sweep early to build a road; ride it later.

import {
  W, H, PANEL_Y, SHEET, TEAMS, ICE, MATCH, SHOT_CALLS, RIVALS, LANE,
  CAMERAS, CAMERA_ORDER, CM_PER_PX, BLITZ_SECONDS, dailyPuzzle, dailyScore,
  other, speedToWeight,
} from './config.js';
import {
  makeStone, cloneStones, deliver, step, anyMoving, applyOutOfPlay,
  scoreHouse, distToButton, inHouse, simulate, speedOf, aimForTarget,
  autoSweeping, sweepLine, brushTick, lateralDeviation, lineSplit, pathYAt,
  emptyLaneIndex, cloneLaneIndex, laneAdd, onLane, laneLengthPx,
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

// ------------------------------------------------------------ persistence
const SAVE_KEY = 'hammerfall-sheet-v3';
function loadSave() {
  // Every field is type-checked (reviser pass): a corrupt save — a
  // string dailyBest, a non-numeric score, junk in beaten — must fall
  // back to a fresh campaign, never freeze the game on boot.
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (!s || typeof s !== 'object' || Array.isArray(s)) {
        return { unlocked: 1, beaten: [], dailyBest: {} };
      }
      const unlocked = Number.isFinite(s.unlocked)
        ? Math.max(1, Math.min(RIVALS.length, Math.floor(s.unlocked))) : 1;
      const beaten = Array.isArray(s.beaten)
        ? s.beaten.filter((k) => RIVALS.some((r) => r.key === k)) : [];
      const dailyBest = {};
      if (s.dailyBest && typeof s.dailyBest === 'object' &&
          !Array.isArray(s.dailyBest)) {
        for (const [date, score] of Object.entries(s.dailyBest)) {
          if (Number.isFinite(score)) {
            dailyBest[date] = Math.max(0, Math.min(1000, Math.round(score)));
          }
        }
      }
      return { unlocked, beaten, dailyBest };
    }
  } catch { /* private mode etc: play without saving */ }
  return { unlocked: 1, beaten: [], dailyBest: {} };
}
const save = loadSave();
function persist() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* ignore */ }
}

const st = {
  stones: [], phase: 'aim', time: 0,
  mode: 'campaign',
  end: 1, totalEnds: 8, endScores: [],
  score: { red: 0, gold: 0 }, thrown: { red: 0, gold: 0 },
  hammer: 'gold', thrower: 'red',
  aim: 0, weight: 34, turn: 1, call: 'draw',
  target: null, suggestedWeight: null,
  previewPath: null, ghostPath: null, victimPath: null, victimId: null,
  curlCm: null, ghostGapCm: null, lineGapText: '', advisor: null, threat: null,
  trail: [], particles: [], activeId: null, sweeping: false,
  heat: 0, overheated: false,
  iceIndex: 1, iceName: ICE[1].name, friction: ICE[1].friction,
  rivalIndex: Math.min(save.unlocked - 1, RIVALS.length - 1),
  opponent: null, campaign: save, showLadder: false,
  // lanes/laneIndex: polished ice recorded this end, for the NEXT stone.
  // frozenLaneIndex/laneFrozenCount: the lane as it stood before the
  // current delivery — the only lane the live stone may ride.
  lanes: [], laneIndex: emptyLaneIndex(), laneReadout: '', activeOnLane: false,
  frozenLaneIndex: emptyLaneIndex(), laneFrozenCount: 0,
  shotClock: BLITZ_SECONDS,
  daily: null, dailyResult: null, dailyBest: null,
  stake: null,
  camMode: 'sheet', cam: { ...CAMERAS.sheet }, camManual: false,
  houseZoom: false, showTable: false,
  message: '', subMessage: '', nextChip: '', nextDetail: '',
  help: false, muted: false, frozen: false, paused: false, impact: null,
};
st.opponent = RIVALS[st.rivalIndex];

let aiShot = null;
let phaseTimer = 0;
let slideAcc = 0; // fixed-tick accumulator for the sliding stone
let activeCall = 'draw';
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

function callTarget(call, team) {
  if (st.mode === 'daily' && st.daily) {
    const t = st.daily.target;
    return {
      x: t.x, y: t.y, label: 'DAILY TARGET',
      weight: stopWeight(Math.hypot(t.x - SHEET.releaseX, t.y - SHEET.centerY), -12),
    };
  }
  const opp = other(team);
  const count = scoreHouse(st.stones);
  const oppShot = count.team === opp ? count.shot
    : st.stones.filter((s) => !s.removed && s.team === opp && inHouse(s))
        .sort((a, b) => distToButton(a) - distToButton(b))[0];
  const { house } = SHEET;
  if (call === 'guard') {
    const y = count.shot && count.team === team ? count.shot.y : SHEET.centerY;
    return { x: 812, y, label: 'GUARD', weight: stopWeight(812 - SHEET.releaseX, -30) };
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
      // Swept freeze: brushes carry it, so the dial sits well under the
      // bare friction sum or it bumps the stone it should touch.
      weight: stopWeight(Math.hypot(x - SHEET.releaseX, y - SHEET.centerY), -24),
    };
  }
  return {
    x: house.x, y: house.y, label: 'DRAW',
    weight: stopWeight(house.x - SHEET.releaseX, -12),
  };
}

function aimAtTarget() {
  if (!st.target) return;
  // Every call is aimed on the swept line the player will actually
  // throw: brushes held, heat and house-edge stop included, on the
  // lane the previous stones left (the upcoming stone's frozen lane).
  st.aim = aimForTarget(st.target.x, st.target.y,
    st.suggestedWeight ?? st.weight, st.turn, st.friction,
    { sweep: true, laneIndex: st.laneIndex });
}

/** Record polished ice under the brushes for the NEXT stone. Points
 *  every LANE.spacing px. The live stone never sees these points: it
 *  runs on frozenLaneIndex, frozen in deliverCurrent(). */
function recordLane(x, y) {
  const last = st.lanes[st.lanes.length - 1];
  if (last && Math.hypot(x - last.x, y - last.y) < LANE.spacing) return;
  st.lanes.push({ x, y });
  laneAdd(st.laneIndex, x, y);
}

function clearLane() {
  st.lanes = [];
  st.laneIndex = emptyLaneIndex();
  st.frozenLaneIndex = emptyLaneIndex();
  st.laneFrozenCount = 0;
  st.laneReadout = '';
  st.activeOnLane = false;
}

/** Run the physics ahead twice — swept and NO SWEEP — exactly as live
 *  play will run it: brushes held with heat/overheat and the house-edge
 *  stop, on the frozen lane (previous stones' ice only; in the aim
 *  phase that is the current lane, mid-slide it is the index frozen at
 *  delivery, with the current brush heat carried in). Measure bend,
 *  split and lane coverage off those two honest lines. */
function refreshLines() {
  const release = { x: SHEET.releaseX, y: SHEET.centerY };
  const button = { x: SHEET.house.x, y: SHEET.house.y };
  let swept = null;
  let ghost = null;
  const simLane = st.phase === 'slide' ? st.frozenLaneIndex : st.laneIndex;

  if (st.phase === 'aim' || st.phase === 'aiAim') {
    const shot = st.phase === 'aiAim' && aiShot
      ? aiShot : { aim: st.aim, weight: st.weight, turn: st.turn };
    const trial = (sweep) => {
      const stones = cloneStones(st.stones);
      const stone = makeStone(st.thrower, SHEET.releaseX, SHEET.centerY);
      stones.push(stone);
      deliver(stone, shot.aim, shot.weight, shot.turn);
      return simulate(stones, st.friction, 1100, stone,
        sweep
          ? { sweepModel: 'hold', sweepStoneId: stone.id, laneIndex: simLane }
          : { laneIndex: simLane }).path;
    };
    swept = trial(true);
    ghost = trial(false);
  } else if (st.phase === 'slide') {
    const trial = (sweep) => {
      const stones = cloneStones(st.stones);
      const stone = stones.find((s) => s.id === st.activeId);
      if (!stone || stone.removed || !stone.moving) return null;
      return simulate(stones, st.friction, 1100, stone,
        sweep
          ? {
              sweepModel: 'hold', sweepStoneId: stone.id, laneIndex: simLane,
              heat0: st.heat, overheated0: st.overheated,
            }
          : { laneIndex: simLane }).path;
    };
    swept = trial(true);
    ghost = trial(false);
  }

  st.previewPath = swept;
  st.ghostPath = ghost;

  // Honest lane readout: polished metres the NEXT stone inherits, and
  // what share of the swept line actually rides the frozen lane
  // (within LANE.radius of a brush point, measured off the preview).
  const frozenPoints = st.lanes.slice(0, st.phase === 'slide'
    ? st.laneFrozenCount : st.lanes.length);
  if (frozenPoints.length > 2 && swept && swept.length > 4) {
    const metres = (laneLengthPx(frozenPoints) * CM_PER_PX / 100).toFixed(1);
    const covered = swept.filter((p) => onLane(p.x, p.y, simLane)).length;
    const pct = Math.round(100 * covered / swept.length);
    st.laneReadout = `POLISHED LANE ${metres} m · COVERS ${pct}% OF LINE`;
  } else {
    st.laneReadout = '';
  }

  if (swept && swept.length > 1) {
    const arc = st.phase === 'slide' ? [...st.trail, ...swept] : swept;
    st.curlCm = Math.round(lateralDeviation(arc, release, button) * CM_PER_PX);
    st.ghostGapCm = ghost
      ? Math.round(lineSplit(swept, ghost) * CM_PER_PX) : null;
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

function refreshAdvisor() {
  if (st.mode === 'daily') { st.advisor = null; return; }
  const targets = {};
  for (const c of SHOT_CALLS) targets[c.key] = callTarget(c.key, st.thrower);
  st.advisor = adviseCalls(st.stones, st.thrower, st.friction, st.turn, targets,
    { laneIndex: st.laneIndex });
}

function refreshThreat() {
  st.threat = null;
  if (st.mode === 'daily') return;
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

/** Large-type stakes for the last stone of a match, computed from the
 *  actual house count (reviser pass): never claim a draw wins points
 *  the counting stones say it cannot — state what must be scored, what
 *  is currently lying, and what a smaller score would do. */
function refreshStake() {
  st.stake = null;
  if (st.mode === 'daily') return;
  const lastStone = st.end >= st.totalEnds &&
    st.thrown[st.thrower] === MATCH.stonesPerTeam - 1 &&
    st.hammer === st.thrower;
  if (!lastStone) return;
  const { red, gold } = st.score;
  const count = scoreHouse(st.stones);
  const lying = count.team
    ? `${TEAMS[count.team].name} COUNTING ${count.points}` : 'HOUSE EMPTY';
  let sub;
  if (st.thrower !== 'red') {
    sub = `${st.opponent.name} THROWS LAST · RED ${red}–${gold} GOLD · ${lying}`;
  } else if (red > gold) {
    sub = `RED LEADS ${red}–${gold} · ${lying} · HOLD THE HOUSE`;
  } else if (red === gold) {
    sub = `TIED ${red}–${gold} · SCORE 1 TO WIN · ${lying}`;
  } else {
    const need = gold - red + 1;
    const tieNote = need - 1 >= 1
      ? ` · ${need - 1} FORCES AN EXTRA END` : '';
    sub = `SCORE ${need} TO WIN ${red + need}–${gold}${tieNote} · ${lying}`;
  }
  st.stake = { title: 'LAST STONE', sub };
}

function setupThrow() {
  st.impact = null;
  st.victimPath = null;
  st.victimId = null;
  st.activeId = null;
  st.sweeping = false;
  st.showLadder = false;
  if (!st.camManual) st.camMode = 'sheet';
  if (st.thrown.red >= MATCH.stonesPerTeam && st.thrown.gold >= MATCH.stonesPerTeam) {
    finishEnd();
    return;
  }
  if (st.thrower === 'red') {
    st.phase = 'aim';
    st.shotClock = BLITZ_SECONDS;
    st.target = callTarget(st.call, 'red');
    st.suggestedWeight = st.target.weight;
    // The dial starts on the suggestion for THIS call — never on the
    // weight the AI just threw with (reviser pass). This is also what
    // a Blitz clock auto-delivers if the player never touches it.
    st.weight = st.suggestedWeight;
    aimAtTarget();
    st.message = st.mode === 'blitz'
      ? `RED to throw — ${st.call.toUpperCase()} called, clock running`
      : `RED to throw — ${st.call.toUpperCase()} called`;
    st.subMessage = lastResult || callHint();
  } else {
    const left = MATCH.stonesPerTeam - st.thrown.gold;
    aiShot = chooseShot(st.stones, 'gold', left, st.hammer === 'gold',
      st.friction, rng, st.opponent, { laneIndex: st.laneIndex });
    st.phase = 'aiAim';
    phaseTimer = 1.05;
    st.call = aiShot.call;
    st.target = callTarget(aiShot.call, 'gold');
    if (aiShot.plan && aiShot.plan.target) {
      st.target = { ...st.target, x: aiShot.plan.target.x, y: aiShot.plan.target.y };
    }
    st.suggestedWeight = aiShot.weight;
    st.weight = aiShot.weight;
    st.turn = aiShot.turn;
    st.message = `${st.opponent.name} is reading the house…`;
    st.subMessage = lastResult || `GOLD calls ${aiShot.call.toUpperCase()}`;
  }
  refreshStake();
  refreshThreat();
  refreshAdvisor();
  refreshLines();
}

function deliverCurrent(aim, weight, turn, call) {
  // Freeze the polished lane BEFORE the stone moves: this stone rides
  // only the ice previous stones polished. Points its own brushes lay
  // are recorded for the next stone, never for itself.
  st.frozenLaneIndex = cloneLaneIndex(st.laneIndex);
  st.laneFrozenCount = st.lanes.length;
  const stone = makeStone(st.thrower, SHEET.releaseX, SHEET.centerY);
  st.stones.push(stone);
  deliver(stone, aim, weight, turn);
  st.thrown[st.thrower]++;
  st.activeId = stone.id;
  activeCall = call;
  activeTargetId = st.target ? st.target.targetId || null : null;
  touched = false;
  st.heat = 0;
  st.overheated = false;
  st.phase = 'slide';
  st.trail = [];
  if (!st.camManual) st.camMode = 'delivery';
  st.message = st.mode === 'daily'
    ? 'Daily stone away — HOLD SPACE / mouse to sweep!'
    : st.thrower === 'red'
      ? 'Stone away — HOLD SPACE / mouse to sweep!'
      : `${st.opponent.name} throws the ${call.toUpperCase()}…`;
  st.subMessage = 'Sweeping holds the line, carries the stone, polishes the lane';
  refreshLines();
}

function spray(x, y, impact) {
  const n = Math.min(22, 5 + impact / 11);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, v = 26 + rng() * impact * 0.45;
    st.particles.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 22,
      r: 1.3 + rng() * 2.2, a: 0.95,
    });
  }
}

function brushSpray(active) {
  const speed = speedOf(active) || 1;
  const ux = active.vx / speed, uy = active.vy / speed;
  const px = -uy, py = ux;
  for (const side of [-1, 1]) {
    const bx = active.x + ux * 32 + px * side * 24;
    const by = active.y + uy * 32 + py * side * 24;
    for (let i = 0; i < 4; i++) {
      st.particles.push({
        x: bx + (rng() - 0.5) * 22, y: by + (rng() - 0.5) * 22,
        vx: px * side * (32 + rng() * 58) - ux * 20,
        vy: py * side * (32 + rng() * 58) - uy * 20 - 14,
        r: 1.6 + rng() * 2.4, a: 0.95,
      });
    }
  }
}

function calledIt(stone) {
  if (!stone || stone.removed) return false;
  if (activeCall === 'guard') {
    return stone.x > SHEET.farHogX && stone.x < SHEET.house.x - SHEET.house.r &&
      Math.abs(stone.y - SHEET.centerY) < 118;
  }
  if (activeCall === 'draw') {
    // Same honest definition as the advisor: in the house, and closer
    // than the opponent's best stone.
    if (!inHouse(stone)) return false;
    const oppBest = st.stones
      .filter((s) => !s.removed && s.id !== stone.id &&
        s.team !== stone.team && inHouse(s))
      .reduce((m, s) => Math.min(m, distToButton(s)), Infinity);
    return distToButton(stone) < oppBest;
  }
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
  if (st.mode === 'daily') {
    const t = st.daily.target;
    // A removed stone has no distance to report (reviser pass): it is
    // out of play, not "1235 cm from the centre".
    const gone = !stone || stone.removed;
    const distPx = gone ? null : Math.hypot(stone.x - t.x, stone.y - t.y);
    const cm = gone ? null : Math.round(distPx * CM_PER_PX);
    const score = gone ? 0 : dailyScore(distPx);
    st.dailyResult = { score, cm, inRing: !gone && distPx <= t.r, removed: gone };
    if (st.dailyBest == null || score > st.dailyBest) {
      st.dailyBest = score;
      save.dailyBest[st.daily.date] = score;
      persist();
    }
    st.phase = 'dailyDone';
    st.message = gone
      ? 'Stone out of play — no score. Enter throws again'
      : st.dailyResult.inRing
        ? `In the ring! ${cm} cm from the centre — ${score} points`
        : `${cm} cm from the centre — ${score} points`;
    st.subMessage = 'Enter throws again at the same ring';
    chime(st.dailyResult.inRing);
    return;
  }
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
    st.hammer = other(count.team);
  }
  st.endScores.push(entry);
  st.phase = 'endScore';
  phaseTimer = 4.6;
  st.previewPath = null;
  st.ghostPath = null;
  st.lineGapText = '';
  st.stake = null;
  st.showLadder = true; // ladder + score fill the delivery end
  if (!st.camManual) st.camMode = 'end';
  const tied = st.score.red === st.score.gold;
  const lastEnd = st.end >= st.totalEnds;
  st.message = count.team
    ? `End ${st.end} scored — ${TEAMS[count.team].name} +${count.points}, hammer ${st.hammer === hammerBefore ? 'stays with' : 'passes to'} ${TEAMS[st.hammer].name}`
    : `End ${st.end} blank — hammer stays with ${TEAMS[st.hammer].name}`;
  if (lastEnd && !tied) {
    st.nextChip = 'MATCH OVER';
    st.nextDetail = `vs ${st.opponent.name}`;
    st.subMessage = `Final: RED ${st.score.red}–${st.score.gold} GOLD`;
  } else if (lastEnd && tied) {
    st.nextChip = 'EXTRA END NEXT';
    st.nextDetail = `${st.iceName} ICE · vs ${st.opponent.name}`;
    st.subMessage = `Tied ${st.score.red}–${st.score.gold} · next score wins`;
  } else {
    st.nextChip = st.end + 1 >= st.totalEnds ? 'FINAL END NEXT' : `END ${st.end + 1} NEXT`;
    st.nextDetail = `${st.iceName} ICE · vs ${st.opponent.name}`;
    st.subMessage = `RED ${st.score.red}–${st.score.gold} GOLD · counting stones numbered`;
  }
  chime(count.team === 'red');
}

function afterEnd() {
  const tied = st.score.red === st.score.gold;
  if (st.end >= st.totalEnds && !tied) {
    st.phase = 'matchEnd';
    const redWon = st.score.red > st.score.gold;
    if (redWon && !save.beaten.includes(st.opponent.key)) {
      save.beaten.push(st.opponent.key);
      save.unlocked = Math.max(save.unlocked,
        Math.min(RIVALS.length, st.rivalIndex + 2));
      persist();
    }
    const next = RIVALS[Math.min(st.rivalIndex + 1, RIVALS.length - 1)];
    st.message = redWon
      ? `RED beats ${st.opponent.name} ${st.score.red}–${st.score.gold}!`
      : `${st.opponent.name} wins ${st.score.gold}–${st.score.red}`;
    st.subMessage = redWon && st.rivalIndex < RIVALS.length - 1
      ? `${next.name} unlocked — press R to climb the ladder`
      : redWon ? 'Campaign champion! Press R for a rematch'
      : 'Press R for a rematch · L for the ladder';
    return;
  }
  if (st.end >= st.totalEnds && tied) st.totalEnds++;
  st.end++;
  st.stones = [];
  st.thrown = { red: 0, gold: 0 };
  st.trail = [];
  clearLane(); // fresh ice next end: the lane must be built again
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
  st.frozen = false;
  st.paused = false;
  st.help = false;
  st.impact = null;
  st.victimPath = null;
  st.victimId = null;
  st.lineGapText = '';
  st.stake = null;
  st.daily = null;
  st.dailyResult = null;
  st.showLadder = false;
  clearLane();
  charging = false;
  holdSweep = false;
  st.opponent = RIVALS[st.rivalIndex];
  lastResult = st.mode === 'blitz'
    ? `Blitz vs ${st.opponent.name} — 20 seconds a throw, 0 auto-delivers`
    : `${st.opponent.name} (${st.opponent.title.toLowerCase()}) holds the hammer — you throw first`;
  setupThrow();
}

function todayStr() {
  const override = params.get('date');
  if (override) return override;
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function startDaily() {
  st.mode = 'daily';
  st.daily = dailyPuzzle(todayStr());
  st.dailyResult = null;
  st.dailyBest = save.dailyBest[st.daily.date] ?? null;
  st.stones = [];
  for (const gd of st.daily.guards) {
    const s = makeStone('gold', gd.x, gd.y);
    s.delivered = true;
    s.angle = 0.6;
    st.stones.push(s);
  }
  st.thrown = { red: 0, gold: 0 };
  st.thrower = 'red';
  st.hammer = 'red';
  st.call = 'draw';
  st.turn = st.daily.turn;
  st.trail = [];
  st.particles = [];
  st.heat = 0;
  st.overheated = false;
  st.frozen = false;
  st.paused = false;
  st.help = false;
  st.impact = null;
  st.victimPath = null;
  st.stake = null;
  st.showLadder = false;
  st.advisor = null;
  clearLane();
  charging = false;
  holdSweep = false;
  st.camMode = 'sheet';
  st.camManual = false;
  st.cam = { ...CAMERAS.sheet };
  st.phase = 'aim';
  st.target = callTarget('draw', 'red');
  st.suggestedWeight = st.target.weight;
  st.weight = st.suggestedWeight;
  aimAtTarget();
  st.message = `Daily Sheet ${st.daily.date} — one stone into the gold ring`;
  st.subMessage = 'Seeded by date: same ring for everyone today';
  refreshThreat();
  refreshLines();
}

function setMode(mode) {
  if (mode === 'daily') { startDaily(); return; }
  st.mode = mode;
  newMatch();
}

function selectRival(index) {
  if (index < 0 || index >= RIVALS.length) return;
  if (index >= save.unlocked) return; // locked skips stay locked
  st.rivalIndex = index;
  if (st.mode === 'daily') st.mode = 'campaign';
  newMatch();
}

function camTarget() {
  const base = CAMERAS[st.camMode];
  if (st.camMode !== 'delivery') return { ...base };
  const active = st.stones.find((s) => s.id === st.activeId && !s.removed);
  if (!active || st.phase !== 'slide') return { ...base };
  // Follow the stone right and ease the diagonal framing back toward
  // the sheet centre as it approaches the house.
  return {
    scale: base.scale,
    cx: clamp(active.x + 170, base.cx, 880),
    cy: base.cy + (385 - base.cy) *
      clamp((active.x - SHEET.releaseX) / 560, 0, 1) +
      (active.y - SHEET.centerY) * 0.25,
  };
}

function update(dt) {
  if (st.frozen || st.paused) return;
  st.time += dt;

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

  // Blitz shot clock: 20 seconds per player throw; at zero the stone
  // auto-delivers on the current aim and weight (which setupThrow and
  // setCall keep on the call's suggestion until the player changes
  // it). Reading the help overlay pauses the clock (reviser pass).
  if (st.mode === 'blitz' && st.phase === 'aim' && !st.help) {
    st.shotClock -= dt;
    if (st.shotClock <= 0) {
      st.shotClock = 0;
      charging = false;
      deliverCurrent(st.aim, st.weight, st.turn, st.call);
      st.message = 'Clock hit zero — stone auto-delivered! Sweep it home!';
      return;
    }
  }

  if (st.phase === 'aiAim') {
    phaseTimer -= dt;
    if (phaseTimer <= 0 && aiShot) {
      deliverCurrent(aiShot.aim, aiShot.weight, aiShot.turn, aiShot.call);
    }
  } else if (st.phase === 'slide') {
    // Fixed 1/60s physics ticks — the same tick simulate() runs — so
    // the preview line is the live stone's future, not an approximation
    // of it. Sweeping: the player holds, GOLD follows autoSweeping;
    // both stop at the house edge (sweepLine) and both run the shared
    // brush-heat model (brushTick). The stone rides the frozen lane;
    // points recorded now polish the ice for the next stone only.
    slideAcc = Math.min(slideAcc + dt, 4 / 60);
    const active = st.stones.find((s) => s.id === st.activeId);
    while (slideAcc >= 1 / 60) {
      slideAcc -= 1 / 60;
      let wantSweep = false;
      if (active && !active.removed && active.moving) {
        wantSweep = active.team === 'red'
          ? holdSweep && sweepLine(active)
          : autoSweeping(active, st.opponent?.sweepEager);
      }
      st.sweeping = wantSweep;
      const brush = { heat: st.heat, overheated: st.overheated };
      const sweepPower = brushTick(brush, st.sweeping);
      st.heat = brush.heat;
      st.overheated = brush.overheated;
      const events = step(st.stones, 1 / 60, {
        friction: st.friction,
        sweepingId: st.sweeping ? st.activeId : null,
        sweepPower,
        laneIndex: st.frozenLaneIndex,
      });
      for (const e of events) {
        touched = true;
        st.impact = { x: e.x, y: e.y };
        spray(e.x, e.y, e.impact);
        click(e.impact);
        const victim = e.a.id === st.activeId ? e.b : e.a;
        st.victimId = victim.id;
        if (victim.moving && speedOf(victim) > 60) {
          const trial = cloneStones(st.stones);
          const vClone = trial.find((s) => s.id === victim.id);
          st.victimPath = simulate(trial, st.friction, 700, vClone,
            { laneIndex: st.frozenLaneIndex }).path;
        }
      }
      if (active && active.moving) {
        st.activeOnLane = onLane(active.x, active.y, st.frozenLaneIndex);
        if (st.sweeping) recordLane(active.x, active.y);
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
      slideAcc = 0;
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
  if (st.phase !== 'aim' || st.mode === 'daily') return;
  st.call = call;
  st.target = callTarget(call, 'red');
  st.suggestedWeight = st.target.weight;
  st.weight = st.suggestedWeight; // dial follows the new call (reviser)
  aimAtTarget();
  st.message = `RED to throw — ${call.toUpperCase()} called`;
  st.subMessage = callHint();
  refreshLines();
}

canvas.addEventListener('pointermove', (ev) => {
  if (st.paused || st.phase !== 'aim') return;
  const p = canvasPos(ev);
  if (p.y > PANEL_Y || p.y < 84) return;
  const world = screenToWorld(st, p.x, p.y);
  st.aim = clamp(
    Math.atan2(world.y - SHEET.centerY, Math.max(60, world.x - SHEET.releaseX)),
    -0.26, 0.26);
  refreshLines();
});

canvas.addEventListener('pointerdown', (ev) => {
  if (st.paused) return;
  initAudio();
  const p = canvasPos(ev);
  const hit = buttonRects(st).find((r) =>
    p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h);
  if (hit) {
    if (hit.id.startsWith('call:')) setCall(hit.id.slice(5));
    else if (hit.id.startsWith('mode:')) setMode(hit.id.slice(5));
    else if (hit.id.startsWith('rival:')) selectRival(Number(hit.id.slice(6)));
    else if (hit.id === 'turn' && st.phase === 'aim') {
      st.turn *= -1; aimAtTarget(); refreshAdvisor(); refreshLines();
    } else if (hit.id === 'throw' && st.phase === 'aim') {
      deliverCurrent(st.aim, st.weight, st.turn, st.call);
    } else if (hit.id === 'throw' && st.phase === 'slide') holdSweep = true;
    else if (hit.id === 'throw' && st.phase === 'dailyDone') startDaily();
    return;
  }
  if (st.phase === 'aim' && p.y > 84 && p.y < PANEL_Y) {
    charging = true; st.weight = 14;
  } else if (st.phase === 'slide') holdSweep = true;
});

window.addEventListener('pointerup', () => {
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
  } else if (k === 'enter') {
    if (st.phase === 'aim') deliverCurrent(st.aim, st.weight, st.turn, st.call);
    else if (st.phase === 'dailyDone') startDaily();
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
    const i = CAMERA_ORDER.indexOf(st.camMode);
    st.camMode = CAMERA_ORDER[(i + 1) % CAMERA_ORDER.length];
    st.camManual = st.camMode !== 'sheet';
  } else if (k === 'z') st.houseZoom = !st.houseZoom;
  else if (k === 't') st.showTable = !st.showTable;
  else if (k === 'l') st.showLadder = !st.showLadder;
  else if (k === 'b') setMode(st.mode === 'blitz' ? 'campaign' : 'blitz');
  else if (k === 'y') setMode(st.mode === 'daily' ? 'campaign' : 'daily');
  else if (k === '[' || k === ']') {
    const dir = k === '[' ? -1 : 1;
    const next = clamp(st.rivalIndex + dir, 0, save.unlocked - 1);
    if (next !== st.rivalIndex) selectRival(next);
  } else if (k === 'o') {
    selectRival((st.rivalIndex + 1) % save.unlocked);
  } else if (k === 'h') st.help = !st.help;
  else if (k === 'p') st.paused = !st.paused;
  else if (k === '0') st.muted = toggleMute() || isMuted();
  else if (k === 'r') {
    if (st.mode === 'daily') { startDaily(); return; }
    if (st.phase === 'matchEnd' && st.score.red > st.score.gold &&
        st.rivalIndex < RIVALS.length - 1) {
      st.rivalIndex++; // climb to the newly unlocked skip
    }
    newMatch();
  } else if (k === 'm') {
    if (st.mode === 'daily') return;
    st.totalEnds = st.totalEnds === 8 ? 4 : 8;
    newMatch();
  } else if (k === 'i') {
    st.iceIndex = (st.iceIndex + 1) % ICE.length;
    st.iceName = ICE[st.iceIndex].name;
    st.friction = ICE[st.iceIndex].friction;
    if (st.mode === 'daily') startDaily(); else newMatch();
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

// ---------- screenshot scenes: one legal campaign final, real physics ---
// End 3 delivery (2–2) -> end 6 take-out (RED 6–4) -> end 7 scored GOLD
// +2 (RED 6–7, hammer RED) -> end 8 last stone, all against AURIC VALE
// in the campaign final. Scores, hammer, stone counts and the ladder
// (five skips beaten, champion playing) agree across all four frames.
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

function sceneBase(end, score, hammer, thrown, endsPlayed, rivalIndex) {
  st.mode = 'campaign';
  st.rivalIndex = rivalIndex;
  st.opponent = RIVALS[rivalIndex];
  st.campaign = {
    unlocked: RIVALS.length,
    beaten: RIVALS.slice(0, rivalIndex).map((r) => r.key),
    dailyBest: {},
  };
  st.end = end; st.score = score; st.hammer = hammer;
  st.thrown = thrown; st.endScores = MATCH_ENDS.slice(0, endsPlayed);
  st.frozen = true; st.time = 1.35;
  st.iceName = ICE[1].name; st.friction = ICE[1].friction;
  st.stake = null;
  st.showLadder = false;
  st.daily = null;
  st.dailyResult = null;
  clearLane();
}

function snapCam(mode) {
  st.camMode = mode;
  st.cam = { ...CAMERAS[mode] };
  st.camManual = mode !== 'sheet';
}

/** A polished lane left by an earlier swept stone this end: simulated,
 *  not drawn — the path of a real swept draw (brushes held, heat and
 *  house-edge stop included), recorded as lane points. Returns where
 *  that earlier stone finished, so a scene can place it honestly.
 *  Afterwards the lane is frozen: it is the NEXT stone's ice. */
function seedLane(weight = 33, turn = 1, aimOverride = null) {
  const stone = makeStone('red', SHEET.releaseX, SHEET.centerY);
  const aim = aimOverride ?? aimForTarget(SHEET.house.x, SHEET.house.y,
    weight, turn, st.friction, { sweep: true });
  deliver(stone, aim, weight, turn);
  const { path } = simulate([stone], st.friction, 1100, stone,
    { sweepModel: 'hold', sweepStoneId: stone.id });
  for (const p of path) {
    if (p.x < 880) recordLane(p.x, p.y);
  }
  st.frozenLaneIndex = cloneLaneIndex(st.laneIndex);
  st.laneFrozenCount = st.lanes.length;
  return stone;
}

/** Pre-roll the active stone to untilX with the live rules: fixed
 *  1/60 ticks, frozen lane, brush heat. Sets st.heat/overheated to the
 *  state the brushes are in at the freeze moment. */
function preRoll(active, untilX, sweep) {
  const brush = { heat: 0, overheated: false };
  let guard = 0;
  while (active.moving && active.x < untilX && guard++ < 1600) {
    const sweeping = sweep && sweepLine(active);
    const sweepPower = brushTick(brush, sweeping);
    step(st.stones, 1 / 60, {
      friction: st.friction,
      sweepingId: sweeping ? active.id : null,
      sweepPower,
      laneIndex: st.frozenLaneIndex,
    });
    if (sweeping) recordLane(active.x, active.y);
    for (const p of st.particles) {
      p.x += p.vx / 60; p.y += p.vy / 60; p.vy += 260 / 60; p.a -= 1.5 / 60;
    }
    st.particles = st.particles.filter((p) => p.a > 0);
    if (guard % 2 === 0) {
      st.trail.push({
        x: active.x, y: active.y, a: 1,
        rot: Math.atan2(active.vy, active.vx),
      });
    }
    if (sweeping && guard % 3 === 0) brushSpray(active);
  }
  st.heat = brush.heat;
  st.overheated = brush.overheated;
}

function buildScene(name) {
  if (name === 'cover') {
    // Campaign final, end 8: RED trails 6–7 with the hammer, GOLD
    // counting two. The previous RED stone (placed where its simulated
    // swept draw actually finished) polished the lane; the last stone
    // rides that lane — it does not benefit from its own brushes. The
    // swept preview scores RED +2, the NO SWEEP ghost leaves GOLD +2
    // (both measured in verify-v3.mjs, not staged by hand).
    sceneBase(8, { red: 6, gold: 7 }, 'red', { red: 8, gold: 8 }, 7, 5);
    const layer = seedLane(32, 1, -8 * Math.PI / 180);
    place('gold', 1046, 358, 0.8);
    place('gold', 1070, 405, 2.1);
    place('red', Math.round(layer.x), Math.round(layer.y), 1.2);
    place('red', 862, 426, 1.7);
    place('gold', 950, 452, 0.5);
    place('red', 1120, 430, 0.2);
    place('red', 896, 478, 2.6);
    place('gold', 1148, 318, 2.8);
    place('gold', 880, 262, 1.9);
    place('red', 1160, 470, 0.9);
    const active = makeStone('red', SHEET.releaseX, SHEET.centerY);
    st.stones.push(active);
    const aim = -8 * Math.PI / 180, weight = 34;
    deliver(active, aim, weight, 1);
    st.activeId = active.id;
    st.thrower = 'red';
    preRoll(active, 680, true);
    st.phase = 'slide'; st.sweeping = true; // heat set by preRoll
    st.call = 'draw'; st.weight = weight; st.turn = 1; st.aim = aim;
    st.target = callTarget('draw', 'red');
    st.suggestedWeight = st.target.weight;
    st.activeOnLane = onLane(active.x, active.y, st.frozenLaneIndex);
    st.stake = {
      title: 'LAST STONE',
      sub: 'SCORE 2 TO WIN 8–7 · GOLD COUNTING 2',
    };
    snapCam('sheet');
    refreshThreat();
    refreshLines();
    st.message = 'Last stone on a polished lane — sweep the curl home';
    st.subMessage = 'GOLD counting 2 · hammer RED';
  } else if (name === 'delivery') {
    // End 3, 2–2, RED lining up the draw over the polished lane an
    // earlier RED stone left (placed where that draw finished). Zoomed
    // delivery camera: thrower and stone large at left-centre, the aim
    // line diagonal, house inset bottom-right, advisor on the panel.
    sceneBase(3, { red: 2, gold: 2 }, 'red', { red: 3, gold: 4 }, 2, 5);
    const layer = seedLane(30, 1, -7 * Math.PI / 180);
    place('gold', 1038, 372, 1.1);
    place('red', 1096, 452, 2.4);
    place('gold', 856, 398, 0.3);
    place('red', Math.round(layer.x), Math.round(layer.y), 1.8);
    place('gold', 1112, 330, 2.9);
    place('red', 896, 252, 0.6);
    place('gold', 940, 478, 1.4);
    st.thrower = 'red';
    st.phase = 'aim';
    st.call = 'draw'; st.turn = 1;
    st.target = callTarget('draw', 'red');
    st.suggestedWeight = st.target.weight;
    st.weight = st.suggestedWeight;
    st.houseZoom = true; // house inset fills the delivery frame
    aimAtTarget();
    snapCam('delivery');
    refreshThreat();
    refreshAdvisor();
    refreshLines();
    st.message = 'Delivery — aim wide, ride the polished lane home';
    st.subMessage = 'Advisor prices every call on the real ice';
  } else if (name === 'takeout') {
    // End 6, RED leads 6–4. House camera, frozen just after impact with
    // the GOLD shot stone clearly flying out on its streak, RED
    // counting two, no white blob swallowing the frame.
    sceneBase(6, { red: 6, gold: 4 }, 'gold', { red: 7, gold: 6 }, 5, 5);
    const victim = place('gold', 1022, 366, 0.9);
    place('red', 1078, 432, 2.0);
    place('gold', 958, 434, 1.4);
    place('red', 1122, 348, 0.1);
    place('gold', 1097, 463, 2.9);
    place('red', 902, 456, 1.8);
    place('gold', 846, 296, 0.6);
    place('red', 812, 472, 2.6);
    seedLane(31, -1);
    const active = makeStone('red', SHEET.releaseX, SHEET.centerY);
    st.stones.push(active);
    st.thrower = 'red';
    const weight = stopWeight(victim.x - SHEET.releaseX, 150);
    deliver(active,
      aimForTarget(victim.x, victim.y, weight, -1, st.friction,
        { laneIndex: st.frozenLaneIndex }) - 0.008,
      weight, -1);
    st.activeId = active.id;
    let guard = 0, hit = null;
    while (active.moving && guard++ < 1600 && !hit) {
      const events = step(st.stones, 1 / 60,
        { friction: st.friction, sweepingId: null, laneIndex: st.frozenLaneIndex });
      if (guard % 2 === 0) {
        st.trail.push({ x: active.x, y: active.y, a: 1, rot: Math.atan2(active.vy, active.vx) });
      }
      if (events.length) hit = events[0];
    }
    // ~0.45s past impact: victim separated and flying, shooter rolling in.
    for (let i = 0; i < 27; i++) {
      step(st.stones, 1 / 60,
        { friction: st.friction, sweepingId: null, laneIndex: st.frozenLaneIndex });
    }
    if (hit) {
      spray(hit.x, hit.y, 200);
      st.impact = { x: hit.x, y: hit.y };
      st.victimId = victim.id;
      const trial = cloneStones(st.stones);
      const vClone = trial.find((s) => s.id === victim.id);
      st.victimPath = simulate(trial, st.friction, 700, vClone,
        { laneIndex: st.frozenLaneIndex }).path;
    }
    for (const p of st.particles) { p.x += p.vx * 0.04; p.y += p.vy * 0.04; }
    st.phase = 'slide'; st.sweeping = false; st.heat = 40;
    st.call = 'takeout'; st.weight = weight; st.turn = -1;
    st.suggestedWeight = weight;
    snapCam('house');
    st.message = 'Take-out — GOLD shot stone on its way out';
    st.subMessage = 'RED counting two · counting stones numbered';
  } else if (name === 'campaign' || name === 'endscore') {
    // End 7 scored in the campaign final: GOLD steals +2 to lead 7–6,
    // hammer stays RED. The ladder (five beaten, champion playing) and
    // the score table fill the delivery end; the house holds the right.
    sceneBase(7, { red: 6, gold: 7 }, 'red', { red: 8, gold: 8 }, 7, 5);
    place('gold', 1018, 372, 0.7);
    place('gold', 1052, 406, 2.2);
    place('red', 986, 364, 1.9);
    place('red', 1096, 340, 0.4);
    place('gold', 950, 452, 1.6);
    place('red', 862, 426, 2.7);
    place('gold', 1148, 318, 0.9);
    place('red', 896, 478, 1.3);
    const layer = seedLane(30, 1, -7 * Math.PI / 180);
    place('red', Math.round(layer.x), Math.round(layer.y), 2.4);
    st.thrower = 'gold';
    st.phase = 'endScore';
    st.call = 'draw'; st.weight = 34; st.turn = 1;
    st.suggestedWeight = stopWeight(SHEET.house.x - SHEET.releaseX, -12);
    st.nextChip = 'FINAL END NEXT';
    st.nextDetail = 'STANDARD ICE · vs AURIC VALE';
    st.showLadder = true;
    snapCam('end');
    st.message = 'Campaign final — GOLD +2, hammer stays RED';
    st.subMessage = 'Final end next · RED needs two to win 8–7';
  }
}

// ---------- boot ----------
const shot = params.get('shot');
if (shot) buildScene(shot);
else if (params.get('mode') === 'daily') startDaily();
else if (params.get('mode') === 'blitz') { st.mode = 'blitz'; newMatch(); }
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

window.HAMMERFALL = {
  state: st,
  throwStone: (aim, weight, turn) => {
    if (st.phase === 'aim') deliverCurrent(aim, weight, turn, st.call);
  },
  setCall, setMode, startDaily, selectRival, newMatch,
  debug: {
    scoreHouse, simulate, cloneStones, adviseCalls, lateralDeviation,
    lineSplit, refreshLines, refreshAdvisor, callTarget,
    cloneLaneIndex, onLane, dailyPuzzle,
  },
};
