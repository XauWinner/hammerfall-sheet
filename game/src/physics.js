// physics.js — deterministic stone physics: ice friction, curl from
// rotation, elastic stone-on-stone collisions, sweeping, the polished
// lane, and the house scoring rule. Pure functions over plain stone
// objects; the AI, the skip advisor, the aim preview and the NO SWEEP
// ghost line all run the exact same step() the live game does, so what
// is predicted is what happens.
//
// The polished lane (v3): while a stone is swept, the ice under the
// brushes is recorded as lane points (main.js). For the rest of the end
// that ice stays polished — the NEXT stone travelling over it runs with
// LANE.frictionFactor of the friction and LANE.curlFactor of the curl,
// so it slides farther and straighter than the same stone on fresh ice.
// A stone never benefits from the lane it is laying itself: main.js
// freezes the lane index before each delivery and the live stone runs
// on that frozen index; newly recorded points only enter the index the
// following stone sees. The lane is passed to step()/simulate() as a
// grid index built by laneIndexFrom(); a stone is on the lane only
// within LANE.radius px of a recorded brush point (one brush-head wide).
//
// Sweeping is modelled once, here, for live play and every simulation:
// brush heat rises while sweeping, overheating drops sweep power to
// 0.45 until the brushes cool, and sweeping stops at the house edge
// (sweepLine). simulate() runs that exact model, so the preview line,
// the advisor and the AI search predict the stone the player will
// actually throw (verified preview-vs-live in verify-v3.mjs).

import { SHEET, MATCH, LANE, weightToSpeed } from './config.js';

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

/** Release a stone from the hack: aim angle (radians), weight, turn -1/+1. */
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

// ------------------------------------------------------------ polished lane
/** Grid index of lane points: Map cellKey -> [{x,y}, ...], plus a point
 *  count. onLane() measures real distance to the nearest recorded brush
 *  point and compares it with LANE.radius — the polished band is
 *  explicitly 2 x LANE.radius wide, about one brush-head. */
export const laneCellKey = (x, y) =>
  Math.floor(x / LANE.cell) * 64 + Math.floor(y / LANE.cell);

export function emptyLaneIndex() {
  return { cells: new Map(), size: 0 };
}

export function laneAdd(index, x, y) {
  const key = laneCellKey(x, y);
  let bucket = index.cells.get(key);
  if (!bucket) { bucket = []; index.cells.set(key, bucket); }
  bucket.push({ x, y });
  index.size++;
  return index;
}

export function laneIndexFrom(points) {
  const index = emptyLaneIndex();
  if (points) {
    for (const p of points) laneAdd(index, p.x, p.y);
  }
  return index;
}

/** Deep-enough copy: buckets are copied, points are immutable. This is
 *  the freeze main.js takes before a delivery, so points recorded
 *  during the throw cannot polish the ice under the throwing stone. */
export function cloneLaneIndex(index) {
  const copy = emptyLaneIndex();
  if (!index) return copy;
  copy.size = index.size;
  for (const [key, bucket] of index.cells) copy.cells.set(key, [...bucket]);
  return copy;
}

export function onLane(x, y, index) {
  if (!index || index.size === 0) return false;
  const cx = Math.floor(x / LANE.cell), cy = Math.floor(y / LANE.cell);
  const r2 = LANE.radius * LANE.radius;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const bucket = index.cells.get((cx + dx) * 64 + (cy + dy));
      if (!bucket) continue;
      for (const p of bucket) {
        const ddx = p.x - x, ddy = p.y - y;
        if (ddx * ddx + ddy * ddy <= r2) return true;
      }
    }
  }
  return false;
}

/** Total polished length in px, summed over consecutive recorded points
 *  (points from different throws can jump; long jumps are not counted). */
export function laneLengthPx(points) {
  let total = 0;
  if (!points) return 0;
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i].x - points[i - 1].x,
      points[i].y - points[i - 1].y);
    if (d <= LANE.spacing * 3) total += d;
  }
  return total;
}

/**
 * Advance every stone by dt seconds.
 * opts: { friction, sweepingId, sweepPower, laneIndex } — sweeping
 * applies to one moving stone; laneIndex is the polished-lane grid.
 * Returns collision events [{a, b, impact, x, y}].
 */
export function step(stones, dt, opts) {
  const events = [];
  for (const s of stones) {
    if (s.removed || !s.moving) continue;
    const speed = speedOf(s);
    if (speed <= 0) { s.moving = false; continue; }
    const swept = opts.sweepingId === s.id;
    const power = swept ? (opts.sweepPower ?? 1) : 0;
    // Polished ice: less friction, less curl. Sweeping and lane stack,
    // but each factor is applied once — the brushes cannot polish the
    // same ice twice in one pass.
    const polished = onLane(s.x, s.y, opts.laneIndex);
    s.onLane = polished;
    let friction = opts.friction *
      (1 - (1 - MATCH.sweepFrictionFactor) * power);
    if (polished) friction *= LANE.frictionFactor;

    if (s.spin !== 0) {
      const late = 0.3 + 0.7 * Math.max(0, 1 - speed / 460);
      let lat = s.spin * MATCH.curlAccel * late *
        (1 - (1 - MATCH.sweepCurlFactor) * power);
      if (polished) lat *= LANE.curlFactor;
      const px = -s.vy / speed, py = s.vx / speed;
      s.vx += px * lat * dt;
      s.vy += py * lat * dt;
      s.angle += s.spin * dt * (0.6 + speed / 300);
    }

    const ns = speed - friction * dt;
    if (ns <= 2.5) { s.vx = 0; s.vy = 0; s.moving = false; }
    else { s.vx *= ns / speed; s.vy *= ns / speed; }

    s.x += s.vx * dt;
    s.y += s.vy * dt;
    if (s.x - SHEET.stoneR > SHEET.backX ||
        s.y < SHEET.sideTop || s.y > SHEET.sideBottom) {
      s.removed = true; s.moving = false; s.vx = 0; s.vy = 0;
    }
  }

  // Stone-on-stone: equal masses, exchange the normal velocity components.
  // Pairs where neither stone moves cannot collide; skipping them keeps
  // the AI/advisor search fast with a full house on the ice.
  for (let i = 0; i < stones.length; i++) {
    const a = stones[i];
    if (a.removed) continue;
    for (let j = i + 1; j < stones.length; j++) {
      const b = stones[j];
      if (b.removed || (!a.moving && !b.moving)) continue;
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
      b.spin = a.spin * 0.35; a.spin *= 0.6;
      a.moving = speedOf(a) > 2.5;
      b.moving = speedOf(b) > 2.5;
      events.push({ a, b, impact: rel, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    }
  }
  return events;
}

export const anyMoving = (stones) => stones.some((s) => !s.removed && s.moving);

/** Remove stones that left play; a delivered stone that touched nothing
 *  and stopped short of the far hog line is hogged. */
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
    deliveredStone.removed = true;
    return 'hogged';
  }
  return null;
}

/** The real curling count: only the team closest to the button scores. */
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

/** Sweepers work the stone until it reaches the house, then step off.
 *  This is a hard rule in live play too (main.js): holding the sweep
 *  button inside the house does nothing, exactly as the preview says. */
export const sweepLine = (s) =>
  !!s && s.moving && !s.removed && s.x < SHEET.house.x - SHEET.house.r;

/** The GOLD sweepers' rule, live and in the AI search alike. Eager skips
 *  (campaign rivals with sweepEager) start sweeping at a higher speed.
 *  The house-edge stop (sweepLine) applies on top of the speed rule. */
export const autoSweeping = (s, eager = false) =>
  sweepLine(s) && speedOf(s) < (eager ? 235 : 185);

/**
 * The one brush-heat model, shared by live play and every simulation.
 * State {heat, overheated}; call once per 1/60s tick with whether the
 * brushes are working, BEFORE stepping physics with the returned power
 * — the same order main.js uses live. Heat rises while sweeping,
 * overheating at 100 drops power to 0.45 until heat falls under 35.
 */
export function brushTick(state, sweeping, dt = 1 / 60) {
  const power = sweeping ? (state.overheated ? 0.45 : 1) : 0;
  if (sweeping) {
    state.heat = Math.min(100, state.heat + MATCH.heatRise * dt);
    if (state.heat >= 100) state.overheated = true;
  } else {
    state.heat = Math.max(0, state.heat - MATCH.heatFall * dt);
    if (state.overheated && state.heat < 35) state.overheated = false;
  }
  return power;
}

/**
 * Run a cloned position to rest at the live tick (1/60s).
 * Sweeping model, opts.sweepModel:
 *   'hold' — brushes held the whole way (the player's swept line and
 *            the advisor): sweepLine stop + brush heat from opts.heat0.
 *   'auto' — the GOLD sweepers' rule (AI search): autoSweeping with
 *            opts.sweepEager, same heat model, same house-edge stop.
 *   null   — nobody sweeps (the NO SWEEP ghost).
 * opts.sweepStoneId names the stone being swept; opts.laneIndex is the
 * frozen polished lane, so previews, advisor and AI all see the same
 * ice — and the same brushes — the live stone will.
 */
export function simulate(stones, friction, maxSteps = 1400, recordPathOf = null, opts = {}) {
  const path = [];
  const dt = 1 / 60;
  let touched = false;
  const watched = opts.sweepModel
    ? stones.find((s) => s.id === opts.sweepStoneId)
    : null;
  const brush = { heat: opts.heat0 ?? 0, overheated: !!opts.overheated0 };
  for (let i = 0; i < maxSteps && anyMoving(stones); i++) {
    let sweepingId = null;
    let sweepPower = 1;
    if (watched && !watched.removed && watched.moving) {
      const want = opts.sweepModel === 'hold'
        ? sweepLine(watched)
        : autoSweeping(watched, opts.sweepEager);
      if (want) sweepingId = watched.id;
      sweepPower = brushTick(brush, !!sweepingId, dt);
    } else {
      brushTick(brush, false, dt);
    }
    const events = step(stones, dt, {
      friction, sweepingId, sweepPower, laneIndex: opts.laneIndex,
    });
    if (events.length) touched = true;
    if (recordPathOf && i % 3 === 0) path.push({ x: recordPathOf.x, y: recordPathOf.y });
  }
  if (recordPathOf) path.push({ x: recordPathOf.x, y: recordPathOf.y });
  return { path, touched, brush };
}

/** Aim angle that actually arrives at (tx, ty) at this weight and turn,
 *  solved by simulating an empty sheet (with the frozen polished lane,
 *  when opts.laneIndex is given, and the same brush-heat sweep model
 *  the live stone gets when opts.sweep) and correcting the line. */
export function aimForTarget(tx, ty, weight, turn, friction, opts = {}) {
  let aim = Math.atan2(ty - SHEET.centerY, tx - SHEET.releaseX);
  for (let i = 0; i < 5; i++) {
    const stone = makeStone('red', SHEET.releaseX, SHEET.centerY);
    deliver(stone, aim, weight, turn);
    const brush = { heat: 0, overheated: false };
    // Correct on where the stone crosses the target's x, not where it
    // finally stops: a heavy take-out is still curling after the hit
    // point, and solving on the finish line aims it a stone wide.
    let yAtTx = null;
    for (let k = 0; k < 1400 && stone.moving; k++) {
      const prevX = stone.x, prevY = stone.y;
      const sweeping = !!opts.sweep && sweepLine(stone);
      const sweepPower = brushTick(brush, sweeping);
      step([stone], 1 / 60, {
        friction,
        sweepingId: sweeping ? stone.id : null,
        sweepPower,
        laneIndex: opts.laneIndex,
      });
      if (yAtTx === null && prevX < tx && stone.x >= tx) {
        const f = (tx - prevX) / Math.max(1e-6, stone.x - prevX);
        yAtTx = prevY + (stone.y - prevY) * f;
      }
    }
    const errY = (yAtTx ?? stone.y) - ty;
    if (Math.abs(errY) < 0.6) break;
    aim -= errY / Math.max(160, tx - SHEET.releaseX);
  }
  return aim;
}

/** Largest lateral distance of a path from the straight line from->to. */
export function lateralDeviation(path, from, to) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  let max = 0;
  for (const p of path) {
    const d = Math.abs((p.x - from.x) * dy - (p.y - from.y) * dx) / len;
    if (d > max) max = d;
  }
  return max;
}

/** Interpolated y of a path at a given x, or null if it never gets there. */
export function pathYAt(path, x) {
  for (let i = 1; i < path.length; i++) {
    if (path[i - 1].x < x && path[i].x >= x) {
      const f = (x - path[i - 1].x) / Math.max(1e-6, path[i].x - path[i - 1].x);
      return path[i - 1].y + (path[i].y - path[i - 1].y) * f;
    }
  }
  return null;
}

/** How far apart the swept line and the NO SWEEP ghost are in the house. */
export function lineSplit(sweptPath, ghostPath) {
  for (const x of [980, 950, 920]) {
    const a = pathYAt(sweptPath, x), b = pathYAt(ghostPath, x);
    if (a != null && b != null) return Math.abs(a - b);
  }
  const a = sweptPath[sweptPath.length - 1], b = ghostPath[ghostPath.length - 1];
  if (!a || !b) return 0;
  return Math.hypot(a.x - b.x, a.y - b.y);
}
