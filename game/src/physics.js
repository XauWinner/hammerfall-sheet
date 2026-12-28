// physics.js — deterministic stone physics: ice friction, curl from rotation,
// elastic stone-on-stone collisions, sweeping, and the house scoring rule.
// Pure functions over plain stone objects; the AI and the aim preview run the
// exact same step() the live game does, so what is predicted is what happens.

import { SHEET, MATCH, weightToSpeed } from './config.js';

let nextId = 1;
export function makeStone(team, x, y) {
  return {
    id: nextId++, team, x, y, vx: 0, vy: 0,
    spin: 0, angle: 0, moving: false, removed: false, delivered: false,
  };
}
export const cloneStones = (stones) => stones.map((s) => ({ ...s }));
export const speedOf = (s) => Math.hypot(s.vx, s.vy);
export const distToButton = (s) =>
  Math.hypot(s.x - SHEET.house.x, s.y - SHEET.house.y);
export const inHouse = (s) =>
  !s.removed && distToButton(s) <= SHEET.house.r + SHEET.stoneR;

/** Release a stone from the hack: aim angle (radians), weight dial, turn -1/+1. */
export function deliver(stone, aim, weight, turn) {
  const v = weightToSpeed(weight);
  stone.x = SHEET.releaseX;
  stone.y = SHEET.centerY;
  stone.vx = Math.cos(aim) * v;
  stone.vy = Math.sin(aim) * v;
  stone.spin = turn;
  stone.moving = true;
  stone.delivered = true;
  stone.removed = false;
}

/**
 * Advance every stone by dt seconds.
 * opts: { friction, sweepingId } — sweeping applies to one moving stone.
 * Returns collision events [{a, b, impact}] for sound and ice spray.
 */
export function step(stones, dt, opts) {
  const events = [];
  for (const s of stones) {
    if (s.removed || !s.moving) continue;
    const speed = speedOf(s);
    if (speed <= 0) { s.moving = false; continue; }
    const swept = opts.sweepingId === s.id;
    // sweepPower 1 = fresh brushes; an overheated brush still works, weakly.
    const power = swept ? (opts.sweepPower ?? 1) : 0;
    const friction = opts.friction *
      (1 - (1 - MATCH.sweepFrictionFactor) * power);

    // Curl: rotation bends the line, and the bend grows as the stone slows —
    // the late curl every curler plays for. Sweeping straightens it out.
    if (s.spin !== 0) {
      const late = 0.3 + 0.7 * Math.max(0, 1 - speed / 460);
      const lat = s.spin * MATCH.curlAccel * late *
        (1 - (1 - MATCH.sweepCurlFactor) * power);
      // Right-hand perpendicular of travel: spin +1 curls toward +y (down-sheet
      // on screen) travelling east, spin -1 curls up-sheet. In/out turn.
      const px = -s.vy / speed, py = s.vx / speed;
      s.vx += px * lat * dt;
      s.vy += py * lat * dt;
      s.angle += s.spin * dt * (0.6 + speed / 300);
    }

    // Friction opposes travel; a stone slower than one step of friction stops.
    const ns = speed - friction * dt;
    if (ns <= 2.5) { s.vx = 0; s.vy = 0; s.moving = false; }
    else { s.vx *= ns / speed; s.vy *= ns / speed; }

    s.x += s.vx * dt;
    s.y += s.vy * dt;
    // Out of play the moment it crosses: through the back or over a sideline
    // the stone is gone, not still live until everything stops.
    if (s.x - SHEET.stoneR > SHEET.backX ||
        s.y < SHEET.sideTop || s.y > SHEET.sideBottom) {
      s.removed = true; s.moving = false; s.vx = 0; s.vy = 0;
    }
  }

  // Stone-on-stone: equal masses, exchange the normal velocity components.
  for (let i = 0; i < stones.length; i++) {
    const a = stones[i];
    if (a.removed) continue;
    for (let j = i + 1; j < stones.length; j++) {
      const b = stones[j];
      if (b.removed) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d2 = dx * dx + dy * dy, min = SHEET.stoneR * 2;
      if (d2 >= min * min || d2 === 0) continue;
      const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
      const push = (min - d) / 2;
      a.x -= nx * push; a.y -= ny * push;
      b.x += nx * push; b.y += ny * push;
      const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
      if (rel <= 0) continue;
      const impulse = rel * (1 + MATCH.restitution) / 2;
      a.vx -= impulse * nx; a.vy -= impulse * ny;
      b.vx += impulse * nx; b.vy += impulse * ny;
      // A struck stone picks up a whisper of the striker's rotation.
      b.spin = a.spin * 0.35; a.spin *= 0.6;
      a.moving = speedOf(a) > 2.5;
      b.moving = speedOf(b) > 2.5;
      events.push({ a, b, impact: rel, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    }
  }
  return events;
}

export const anyMoving = (stones) => stones.some((s) => !s.removed && s.moving);

/** Remove stones that left play: through the back, over a sideline, or — for a
 *  delivered stone that touched nothing — short of the far hog line. */
export function applyOutOfPlay(stones, deliveredStone, touched) {
  for (const s of stones) {
    if (s.removed || s.moving) continue;
    if (s.x - SHEET.stoneR > SHEET.backX ||
        s.y < SHEET.sideTop || s.y > SHEET.sideBottom ||
        s.x < SHEET.iceX + 6) {
      s.removed = true;
    }
  }
  if (deliveredStone && !deliveredStone.removed && !touched &&
      deliveredStone.x + SHEET.stoneR < SHEET.farHogX) {
    deliveredStone.removed = true; // hogged: never crossed the far hog line
    return 'hogged';
  }
  return null;
}

/** The real curling count: only the team closest to the button scores, one
 *  point per stone closer than the opponents' best. */
export function scoreHouse(stones) {
  const live = stones.filter(inHouse)
    .sort((a, b) => distToButton(a) - distToButton(b));
  if (!live.length) return { team: null, points: 0, counting: [], shot: null };
  const team = live[0].team;
  const counting = [];
  for (const s of live) {
    if (s.team !== team) break;
    counting.push(s);
  }
  return { team, points: counting.length, counting, shot: live[0] };
}

/** The GOLD sweepers' rule, shared by live play and every simulation of it:
 *  they work when their stone runs slow and is still short of the house. */
export const autoSweeping = (s) =>
  !!s && s.moving && !s.removed &&
  speedOf(s) < 185 && s.x < SHEET.house.x - 110;

/** Run a cloned position to rest; used by the aim preview and the AI search.
 *  opts.autoSweepId: that stone gets the GOLD sweepers in simulation exactly
 *  as it will live — the search never plans a line its sweepers then ruin. */
export function simulate(stones, friction, maxSteps = 1400, recordPathOf = null, opts = {}) {
  const path = [];
  const dt = 1 / 60;
  let touched = false;
  const sweptStone = opts.autoSweepId
    ? stones.find((s) => s.id === opts.autoSweepId) : null;
  for (let i = 0; i < maxSteps && anyMoving(stones); i++) {
    const events = step(stones, dt, {
      friction,
      sweepingId: opts.sweepId ??
        (sweptStone && autoSweeping(sweptStone) ? sweptStone.id : null),
    });
    if (events.length) touched = true;
    if (recordPathOf && i % 3 === 0) path.push({ x: recordPathOf.x, y: recordPathOf.y });
  }
  if (recordPathOf) path.push({ x: recordPathOf.x, y: recordPathOf.y });
  return { path, touched };
}

/** Aim angle that actually arrives at (tx, ty) at this weight and turn.
 *  Curl compensation is not a constant: a heavy take-out barely bends, a
 *  light draw bends a lot, so solve it by simulating an empty sheet and
 *  correcting the line three times. Used by the player target and the AI. */
export function aimForTarget(tx, ty, weight, turn, friction) {
  let aim = Math.atan2(ty - SHEET.centerY, tx - SHEET.releaseX);
  for (let i = 0; i < 3; i++) {
    const stone = makeStone('red', SHEET.releaseX, SHEET.centerY);
    deliver(stone, aim, weight, turn);
    let yAtTarget = null;
    for (let k = 0; k < 1400 && stone.moving; k++) {
      const px = stone.x, py = stone.y;
      step([stone], 1 / 60, { friction, sweepingId: null });
      if (px < tx && stone.x >= tx) {
        const f = (tx - px) / Math.max(1e-6, stone.x - px);
        yAtTarget = py + (stone.y - py) * f;
        break;
      }
    }
    const errY = (yAtTarget ?? stone.y) - ty;
    if (Math.abs(errY) < 0.5) break;
    aim -= errY / Math.max(120, tx - SHEET.releaseX);
  }
  return aim;
}
