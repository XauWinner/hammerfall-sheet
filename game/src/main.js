// main.js — Hammerfall Sheet game flow: match state, turn order, delivery and
// sweeping input, shot calls, end scoring, hammer passing, and the staged
// screenshot scenes (?shot=cover|delivery|takeout|endscore) which build real
// positions and pre-roll the same physics the live game uses.

import { W, H, SHEET, TEAMS, ICE, MATCH, SHOT_CALLS, other, speedToWeight } from './config.js';
import {
  makeStone, cloneStones, deliver, step, anyMoving, applyOutOfPlay,
  scoreHouse, distToButton, inHouse, simulate, speedOf, aimForTarget,
  autoSweeping,
} from './physics.js';
import { chooseShot } from './ai.js';
import { render, buttonRects } from './render.js';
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
  aim: 0, weight: 46, turn: 1, call: 'draw',
  target: null, suggestedWeight: null, previewPath: null,
  trail: [], particles: [], activeId: null, sweeping: false,
  heat: 0, overheated: false, form: 0,
  iceIndex: 1, iceName: ICE[1].name, friction: ICE[1].friction,
  message: '', subMessage: '', banner: null, help: false, muted: false,
  frozen: false, paused: false,
};

let aiShot = null;        // the GOLD delivery being lined up
let phaseTimer = 0;
let activeCall = 'draw';  // call attached to the stone currently sliding
let activeTargetId = null;
let touched = false;
let charging = false;
let holdSweep = false;
let trailClock = 0;
let lastResult = '';

const callHint = () => SHOT_CALLS.find((c) => c.key === st.call).hint;
const stopWeight = (dist, margin = 0) =>
  Math.max(2, Math.min(98, speedToWeight(Math.sqrt(2 * st.friction * dist) + margin)));

/** Where the called shot wants the stone, and the weight that gets it there. */
function callTarget(call, team) {
  const opp = other(team);
  const count = scoreHouse(st.stones);
  const oppShot = count.team === opp ? count.shot
    : st.stones.filter((s) => !s.removed && s.team === opp && inHouse(s))
        .sort((a, b) => distToButton(a) - distToButton(b))[0];
  const { house } = SHEET;
  if (call === 'guard') {
    const y = count.shot ? count.shot.y : SHEET.centerY;
    return { x: 822, y, label: 'GUARD', weight: stopWeight(822 - SHEET.releaseX, -2) };
  }
  if (call === 'takeout' && oppShot) {
    return {
      x: oppShot.x, y: oppShot.y, label: 'TAKE-OUT', targetId: oppShot.id,
      weight: stopWeight(Math.hypot(oppShot.x - SHEET.releaseX, oppShot.y - SHEET.centerY), 118),
    };
  }
  if (call === 'freeze' && oppShot) {
    const x = oppShot.x - 34, y = oppShot.y;
    return {
      x, y, label: 'FREEZE', targetId: oppShot.id,
      weight: stopWeight(Math.hypot(x - SHEET.releaseX, y - SHEET.centerY), 2),
    };
  }
  return {
    x: house.x, y: house.y, label: call === 'draw' ? 'DRAW' : 'DRAW (NO TARGET)',
    weight: stopWeight(house.x - SHEET.releaseX, 4),
  };
}

function aimAtTarget() {
  if (!st.target) return;
  // Solved at the suggested weight, so the preview line bends home at the
  // weight the call actually needs — heavy hits and light draws differ.
  st.aim = aimForTarget(st.target.x, st.target.y,
    st.suggestedWeight ?? st.weight, st.turn, st.friction);
}

function refreshPreview() {
  if (st.phase !== 'aim' && st.phase !== 'aiAim') { st.previewPath = null; return; }
  const trial = cloneStones(st.stones);
  const stone = makeStone(st.thrower, SHEET.releaseX, SHEET.centerY);
  trial.push(stone);
  const shot = st.phase === 'aiAim' && aiShot
    ? aiShot : { aim: st.aim, weight: st.weight, turn: st.turn };
  deliver(stone, shot.aim, shot.weight, shot.turn);
  st.previewPath = simulate(trial, st.friction, 1100, stone).path;
}

function setupThrow() {
  st.banner = null;
  st.impact = null;
  st.activeId = null;
  st.sweeping = false;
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
    aiShot = chooseShot(st.stones, 'gold', left, st.hammer === 'gold', st.friction, rng);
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
    st.message = 'GOLD is reading the house…';
    st.subMessage = lastResult || `GOLD calls ${aiShot.call.toUpperCase()}`;
  }
  refreshPreview();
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
  st.previewPath = null;
  st.message = st.thrower === 'red'
    ? 'Stone away — HOLD SPACE / mouse to sweep!'
    : `GOLD throws the ${call.toUpperCase()}…`;
  st.subMessage = 'Sweeping cuts friction and straightens the curl';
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
    if (calledIt(stone)) {
      st.form = Math.min(5, st.form + 1);
      lastResult = `Called it! The ${activeCall.toUpperCase()} lands ★ form ${st.form}`;
    } else {
      st.form = Math.max(0, st.form - 1);
      lastResult = hogged === 'hogged'
        ? 'Hogged — short of the hog line, stone removed'
        : stone && stone.removed ? 'Through the house — stone removed'
        : `The ${activeCall.toUpperCase()} misses its mark`;
    }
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
  if (count.team) {
    entry[count.team] = count.points;
    st.score[count.team] += count.points;
    st.hammer = other(count.team); // hammer passes to the team that did not score
  } // blank end: hammer stays where it is
  st.endScores.push(entry);
  st.phase = 'endScore';
  phaseTimer = 3.6;
  const tied = st.score.red === st.score.gold;
  const lastEnd = st.end >= st.totalEnds;
  st.banner = {
    text: count.team
      ? `END ${st.end} — ${TEAMS[count.team].name} +${count.points}`
      : `END ${st.end} — BLANK`,
    sub: lastEnd && !tied
      ? `Final: RED ${st.score.red}–${st.score.gold} GOLD`
      : `Counting stones ringed · Hammer ${count.team ? 'passes to' : 'stays with'} ${TEAMS[st.hammer].name} · RED ${st.score.red}–${st.score.gold} GOLD`,
  };
  st.message = st.banner.text;
  st.subMessage = st.banner.sub;
  chime(count.team === 'red');
}

function afterEnd() {
  const tied = st.score.red === st.score.gold;
  if (st.end >= st.totalEnds && !tied) {
    st.phase = 'matchEnd';
    const winner = st.score.red > st.score.gold ? 'RED' : 'GOLD';
    st.banner = {
      text: `${winner} WINS ${Math.max(st.score.red, st.score.gold)}–${Math.min(st.score.red, st.score.gold)}`,
      sub: winner === 'RED' ? 'You held the hammer when it mattered · R for a rematch'
        : 'The GOLD skip takes it · R for a rematch',
    };
    st.message = st.banner.text;
    st.subMessage = 'Press R to play again · M ends · I ice';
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
  st.form = 0;
  st.heat = 0;
  st.overheated = false;
  lastResult = 'GOLD holds the hammer in end 1 — you throw first';
  setupThrow();
}

function update(dt) {
  if (st.frozen || st.paused) return;
  st.time += dt;

  for (const p of st.particles) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt; p.a -= dt * 1.5;
  }
  st.particles = st.particles.filter((p) => p.a > 0);
  for (const p of st.trail) p.a -= dt * 0.22;
  st.trail = st.trail.filter((p) => p.a > 0);

  if (charging && st.phase === 'aim') {
    st.weight = Math.min(100, st.weight + 52 * dt);
    refreshPreview();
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
      }
    }
    if (st.sweeping && active && active.moving) {
      trailClock -= dt;
      if (trailClock <= 0) {
        trailClock = 0.028;
        st.trail.push({
          x: active.x, y: active.y, a: 1,
          rot: Math.atan2(active.vy, active.vx),
        });
        if (st.trail.length > 220) st.trail.shift();
      }
    }
    setSlide(active ? speedOf(active) : 0, st.sweeping);
    if (!anyMoving(st.stones)) {
      st.phase = 'settle';
      phaseTimer = 0.55;
      st.sweeping = false;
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
  refreshPreview();
}

canvas.addEventListener('pointermove', (ev) => {
  if (st.paused || st.phase !== 'aim') return;
  const p = canvasPos(ev);
  if (p.y > 660) return;
  st.aim = Math.max(-0.15, Math.min(0.15,
    Math.atan2(p.y - SHEET.centerY, Math.max(60, p.x - SHEET.releaseX))));
  refreshPreview();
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
      st.turn *= -1; aimAtTarget(); refreshPreview();
    } else if (hit.id === 'throw' && st.phase === 'aim') {
      deliverCurrent(st.aim, st.weight, st.turn, st.call);
    } else if (hit.id === 'throw' && st.phase === 'slide') holdSweep = true;
    return;
  }
  if (st.phase === 'aim') { charging = true; st.weight = 16; }
  else if (st.phase === 'slide') holdSweep = true;
});

window.addEventListener('pointerup', () => {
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
    if (st.phase === 'aim') { charging = true; st.weight = 16; }
    else if (st.phase === 'slide') holdSweep = true;
  } else if (k === 'enter' && st.phase === 'aim') {
    deliverCurrent(st.aim, st.weight, st.turn, st.call);
  } else if (['1', '2', '3', '4'].includes(k)) {
    setCall(SHOT_CALLS[Number(k) - 1].key);
  } else if (k === 'q' || k === 'e') {
    if (st.phase === 'aim') {
      st.turn = k === 'q' ? -1 : 1;
      aimAtTarget(); refreshPreview();
    }
  } else if (k === 'w' || k === 's') {
    if (st.phase === 'aim') {
      st.weight = Math.max(2, Math.min(100, st.weight + (k === 'w' ? 1.5 : -1.5)));
      refreshPreview();
    }
  } else if (k === 'a' || k === 'd' || k === 'arrowleft' || k === 'arrowright') {
    if (st.phase === 'aim') {
      const dir = (k === 'a' || k === 'arrowleft') ? -1 : 1;
      st.aim = Math.max(-0.15, Math.min(0.15, st.aim + dir * 0.0022));
      refreshPreview();
    }
  } else if (k === 'h') st.help = !st.help;
  else if (k === 'p') st.paused = !st.paused;
  else if (k === '0') st.muted = toggleMute() || isMuted();
  else if (k === 'r') newMatch();
  else if (k === 'm') {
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
  if (charging && st.phase === 'aim') {
    charging = false;
    deliverCurrent(st.aim, st.weight, st.turn, st.call);
  }
  charging = false;
  holdSweep = false;
});

// ---------- screenshot scenes: real positions, real physics, frozen frame ----------
function place(team, x, y, angle = 0.4) {
  const s = makeStone(team, x, y);
  s.angle = angle;
  s.delivered = true;
  st.stones.push(s);
  return s;
}

function sceneBase(end, score, hammer, thrown, endScores) {
  st.end = end; st.score = score; st.hammer = hammer;
  st.thrown = thrown; st.endScores = endScores;
  st.frozen = true; st.time = 1.35; st.form = 3;
}

function preRoll(active, untilX, sweep) {
  // Run the live physics forward, laying the brush trail as a sweeper would.
  let guard = 0;
  while (active.moving && active.x < untilX && guard++ < 1400) {
    step(st.stones, 1 / 120, {
      friction: st.friction, sweepingId: sweep ? active.id : null,
    });
    if (sweep && guard % 4 === 0) {
      st.trail.push({
        x: active.x, y: active.y, a: 0.45 + 0.55 * (guard / 700),
        rot: Math.atan2(active.vy, active.vx),
      });
    }
  }
  st.trail = st.trail.slice(-90);
}

function aheadPath(active) {
  const trial = cloneStones(st.stones);
  const clone = trial.find((s) => s.id === active.id);
  // The dotted line assumes the sweeping shown in the frame continues.
  return simulate(trial, st.friction, 1100, clone,
    st.sweeping ? { sweepId: clone.id } : {}).path;
}

function buildScene(name) {
  if (name === 'cover') {
    // Legal history: only one team scores an end; RED took end 4, so the
    // hammer passed to GOLD for end 5. Totals read 4–3.
    sceneBase(5, { red: 4, gold: 3 }, 'gold', { red: 6, gold: 5 },
      [{ red: 2, gold: 0 }, { red: 0, gold: 1 }, { red: 0, gold: 2 }, { red: 2, gold: 0 }]);
    place('gold', 1006, 366, 0.8);          // GOLD lying shot
    place('red', 1064, 424, 2.1);
    place('gold', 952, 452, 1.2);
    place('red', 1112, 328, 0.2);
    place('gold', 918, 298, 2.8);
    place('red', 826, 312, 1.7);           // guard, off the draw line
    place('gold', 868, 462, 0.5);
    const active = makeStone('red', SHEET.releaseX, SHEET.centerY);
    st.stones.push(active);
    // Thrown a touch light on purpose: the sweepers are carrying it home.
    // Aim solved for the curl, so trail and preview visibly bend.
    const coverW = stopWeight(SHEET.house.x - SHEET.releaseX, -18);
    deliver(active, aimForTarget(SHEET.house.x, SHEET.house.y, coverW, 1, st.friction), coverW, 1);
    st.activeId = active.id;
    preRoll(active, 806, true);
    st.phase = 'slide'; st.sweeping = true; st.heat = 46;
    st.call = 'draw'; st.weight = stopWeight(SHEET.house.x - SHEET.releaseX, -18); st.turn = 1;
    st.target = callTarget('draw', 'red');
    st.suggestedWeight = st.target.weight;
    st.previewPath = aheadPath(active);
    st.message = 'RED sweeping the draw — brush trail bending the line home';
    st.subMessage = 'GOLD lying shot · hammer GOLD · end 5 of 8';
  } else if (name === 'delivery') {
    // RED scored the only point of end 1, so GOLD holds the hammer in end 2
    // and RED (without hammer) has thrown one more stone.
    sceneBase(2, { red: 1, gold: 0 }, 'gold', { red: 4, gold: 3 },
      [{ red: 1, gold: 0 }]);
    place('gold', 1052, 442, 1.1);
    place('red', 1082, 330, 2.4);
    place('gold', 842, 306, 0.3);
    const active = makeStone('red', SHEET.releaseX, SHEET.centerY);
    st.stones.push(active);
    const delW = stopWeight(SHEET.house.x - SHEET.releaseX, -14);
    deliver(active, aimForTarget(SHEET.house.x, SHEET.house.y, delW, -1, st.friction), delW, -1);
    st.activeId = active.id;
    preRoll(active, 612, true);
    st.phase = 'slide'; st.sweeping = true; st.heat = 28;
    st.call = 'draw'; st.weight = stopWeight(SHEET.house.x - SHEET.releaseX, -14); st.turn = -1;
    st.target = callTarget('draw', 'red');
    st.suggestedWeight = st.target.weight;
    st.previewPath = aheadPath(active);
    st.message = 'In-turn delivery — watch the curl bend it to the button';
    st.subMessage = 'Dotted line is the live physics, run ahead';
  } else if (name === 'takeout') {
    // RED scored end 3, so GOLD holds the hammer in end 4.
    sceneBase(4, { red: 3, gold: 2 }, 'gold', { red: 6, gold: 6 },
      [{ red: 2, gold: 0 }, { red: 0, gold: 2 }, { red: 1, gold: 0 }]);
    const victim = place('gold', 1018, 380, 0.9);
    place('red', 1078, 432, 2.0);
    place('gold', 958, 434, 1.4);
    place('red', 1122, 348, 0.1);
    place('gold', 1092, 458, 2.9);
    place('red', 902, 456, 1.8);
    place('gold', 846, 296, 0.6);          // guards flank the take-out line
    place('red', 812, 472, 2.6);
    const active = makeStone('red', SHEET.releaseX, SHEET.centerY);
    st.stones.push(active);
    deliver(active,
      Math.atan2(victim.y - SHEET.centerY, victim.x - SHEET.releaseX) - 0.008,
      stopWeight(victim.x - SHEET.releaseX, 132), 1);
    st.activeId = active.id;
    // Pre-roll to just after granite meets granite.
    let guard = 0, hit = null;
    while (active.moving && guard++ < 1400 && !hit) {
      const events = step(st.stones, 1 / 120, { friction: st.friction, sweepingId: null });
      if (guard % 5 === 0 && active.x < 760) {
        st.trail.push({ x: active.x, y: active.y, a: 0.55, rot: Math.atan2(active.vy, active.vx) });
      }
      if (events.length) hit = events[0];
    }
    for (let i = 0; i < 44; i++) {
      step(st.stones, 1 / 120, { friction: st.friction, sweepingId: null });
    }
    if (hit) { spray(hit.x, hit.y, 240); st.impact = { x: hit.x, y: hit.y }; }
    for (const p of st.particles) { p.x += p.vx * 0.05; p.y += p.vy * 0.05; }
    st.phase = 'slide'; st.sweeping = false; st.heat = 61;
    st.call = 'takeout'; st.weight = 74; st.turn = 1;
    st.suggestedWeight = stopWeight(victim.x - SHEET.releaseX, 118);
    st.message = 'TAKE-OUT! RED smashes the GOLD shot stone out';
    st.subMessage = 'Counting stones ringed';
  } else if (name === 'endscore') {
    // Five legal ends, 4–4; RED scored end 5, GOLD holds hammer in end 6.
    sceneBase(6, { red: 4, gold: 4 }, 'gold', { red: 8, gold: 8 },
      [{ red: 2, gold: 0 }, { red: 0, gold: 2 }, { red: 1, gold: 0 },
       { red: 0, gold: 2 }, { red: 1, gold: 0 }]);
    place('red', 1012, 372, 0.7);          // counting 1
    place('red', 1058, 416, 2.2);          // counting 2
    place('gold', 1118, 358, 1.3);
    place('gold', 952, 456, 0.4);
    place('red', 828, 360, 1.9);           // the guard that held
    place('gold', 866, 446, 2.7);
    place('red', 1146, 448, 0.9);
    place('gold', 918, 296, 1.6);
    const count = scoreHouse(st.stones);   // the banner reads the real count
    st.score.red += count.points;
    st.endScores.push({ red: count.points, gold: 0 });
    st.hammer = 'gold';
    st.thrower = 'gold';
    st.phase = 'endScore';
    st.call = 'draw'; st.weight = 46; st.turn = 1;
    st.suggestedWeight = stopWeight(SHEET.house.x - SHEET.releaseX, 4);
    st.banner = {
      text: `END 6 — RED +${count.points}`,
      sub: `Counting stones ringed · Hammer passes to GOLD · RED ${st.score.red}–${st.score.gold} GOLD`,
    };
    st.message = 'End 6 scored — the guard held, the draw counted two';
    st.subMessage = 'Hammer to GOLD for end 7 of 8';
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

// A small handle for headless play-tests: read state, throw a real stone.
window.HAMMERFALL = {
  state: st,
  throwStone: (aim, weight, turn) => {
    if (st.phase === 'aim') deliverCurrent(aim, weight, turn, st.call);
  },
  setCall,
  newMatch,
};
