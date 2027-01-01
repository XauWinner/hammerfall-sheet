// ai.js — the GOLD campaign skip and the player's skip advisor. The skip
// reads the house, names a plan (draw, guard, take-out, freeze) from its
// campaign character, then searches aim / weight / turn combinations by
// simulating each one with the live physics — frozen polished lane and
// brush-heat sweep model included — and keeping the line whose finishing
// position scores best.
//
// Campaign character is real (config.js RIVALS): aggression decides how
// readily a buried shot stone still gets hit, guardPref how readily the
// skip guards its own shot, drawPref how readily it freezes instead of
// hitting, errorScale how much execution error the chosen line carries,
// sweepEager when its sweepers start, searchLevel how wide and fine the
// shot search is, laneRead whether it plans on the polished lane.
// Difficulty rises monotonically up the ladder (errorScale down,
// searchLevel up) — measured against a fixed baseline skip in
// verify-v3.mjs, not asserted.
//
// The plan is a curling plan, not a hit reflex (reviser pass): a single
// counting stone far from the button is frozen on or drawn against, not
// automatically taken out — hitting it just opens the house. Take-outs
// are for big counts, shot stones sitting on the button, buried stones
// only the aggressive skips challenge, and last-stone desperation.

import { SHEET, MATCH, other, speedToWeight } from './config.js';
import {
  cloneStones, deliver, simulate, scoreHouse, distToButton, inHouse,
  applyOutOfPlay, makeStone, aimForTarget,
} from './physics.js';

/** How good a resting position is for `team`. */
export function evaluate(stones, team) {
  const opp = other(team);
  const count = scoreHouse(stones);
  let value = 0;
  if (count.team === team) value += 3.2 * count.points;
  if (count.team === opp) value -= 3.2 * count.points;
  for (const s of stones) {
    if (s.removed) continue;
    const d = distToButton(s);
    const sign = s.team === team ? 1 : -1;
    if (inHouse(s)) value += sign * Math.max(0, 1.5 - d / 130);
    if (s.x > SHEET.farHogX && s.x < SHEET.house.x - SHEET.house.r &&
        Math.abs(s.y - SHEET.centerY) < 78) {
      value += sign * 0.55;
    }
  }
  return value;
}

/** Is `shot` buried behind one of its own guards on the delivery line? */
function buriedBehindGuard(stones, shot, tightness = 34) {
  return stones.some((s) => !s.removed && s.team === shot.team &&
    s.id !== shot.id && s.x < shot.x - 40 &&
    Math.abs(s.y - shot.y) < tightness && s.x > SHEET.farHogX);
}

const DEFAULT_RIVAL = {
  aggression: 0.5, guardPref: 0.5, drawPref: 0.5,
  errorScale: 1, sweepEager: false, searchLevel: 2, laneRead: true,
};

/**
 * The skip's plan, in words, from the house and its character:
 *   - opponent counting 2+: hit it, unless buried deeper than this
 *     skip's aggression tolerates; then freeze on it.
 *   - opponent counting 1: hit only a shot stone on/near the button
 *     (or any shot, for the one true hitter), freeze or draw against
 *     the rest — taking out a loose single just opens the house.
 *   - own stone counting: guard it with probability-shaped preference
 *     (guardPref), else draw for a second counter.
 *   - empty house: guard-first skips open with a centre guard early;
 *     the rest draw.
 * `rival` is a RIVALS record (a bare key string is tolerated).
 */
export function planFor(stones, team, stonesLeft, hasHammer, rival) {
  const r = (rival && typeof rival === 'object') ? rival : DEFAULT_RIVAL;
  const opp = other(team);
  const count = scoreHouse(stones);
  const lastStone = stonesLeft === 1;

  if (count.team === opp && count.shot) {
    // Aggression shrinks what counts as "buried": Cassius (0.95) hits
    // through a guard Mabel (0.2) would never challenge.
    const tightness = 44 - r.aggression * 30;
    const buried = buriedBehindGuard(stones, count.shot, tightness);
    const shotDist = distToButton(count.shot);
    if (count.points >= 2) {
      if (!buried || r.aggression >= 0.6) {
        return { call: 'takeout', target: count.shot };
      }
      return { call: 'freeze', target: count.shot };
    }
    // One counting stone. On the button it has to go (or be frozen on
    // by the draw artists); loose in the house, the strong skips hit
    // it and stay — measured in verify-v3.mjs, that is what wins ends
    // on this ice — while the bottom of the ladder freezes on it and
    // leaves it counting, which is exactly why they are the bottom.
    if (shotDist <= 40) {
      if (buried && r.aggression < 0.6) {
        // Draw artists bend around the guard; the rest freeze on it.
        return r.drawPref >= 0.9
          ? { call: 'draw', target: null }
          : { call: 'freeze', target: count.shot };
      }
      if (r.drawPref >= 0.9 && r.aggression < 0.6 && stonesLeft <= 3) {
        return { call: 'freeze', target: count.shot };
      }
      if (r.aggression >= 0.4 || lastStone) {
        return { call: 'takeout', target: count.shot };
      }
      return { call: 'freeze', target: count.shot };
    }
    if (lastStone) {
      // Last stone against one: hit a reachable shot and stay, else
      // draw to beat it.
      return !buried && shotDist <= 62
        ? { call: 'takeout', target: count.shot }
        : { call: 'draw', target: null };
    }
    // Early in the end a loose single is drawn against, not hit —
    // hitting early just trades stones. Only the true hitter
    // (Cassius) hits whenever he sees one.
    if (!buried && r.aggression >= 0.6 && shotDist <= 55 &&
        (stonesLeft <= 5 || r.aggression >= 0.9)) {
      return { call: 'takeout', target: count.shot };
    }
    if (r.drawPref >= 0.9 && shotDist <= 58 && stonesLeft <= 3) {
      return { call: 'freeze', target: count.shot }; // Vera, late only
    }
    if (r.aggression < 0.3 && r.drawPref >= 0.6) {
      return { call: 'freeze', target: count.shot }; // Mabel, always
    }
    return { call: 'draw', target: null };
  }

  if (count.team === team && count.shot) {
    if (lastStone) return { call: 'draw', target: null };
    const guarded = buriedBehindGuard(stones, count.shot, 40);
    // Otto guards everything (his identity, and his ceiling). The
    // stronger skips guard selectively — a big count, or late in the
    // end — and draw for a second counter the rest of the time,
    // because a guard in front of one stone mostly blocks their own
    // next draw on this ice (measured, verify-v3.mjs).
    const wantsGuard = !guarded && stonesLeft > 1 && (
      r.guardPref >= 0.9 ||
      (r.guardPref > 0.55 && (count.points >= 2 || stonesLeft <= 2)));
    if (wantsGuard) return { call: 'guard', target: count.shot };
    return { call: 'draw', target: null };
  }

  // Only the true guard-first skip opens an empty house with a centre
  // guard; the rest draw and make the opponent chase.
  if (!count.shot && stonesLeft >= 6 && r.guardPref >= 0.9) {
    return { call: 'guard', target: null };
  }
  void hasHammer;
  return { call: 'draw', target: null };
}

function aimPointsFor(plan) {
  const { house } = SHEET;
  if (plan.call === 'takeout' && plan.target) {
    return [
      { x: plan.target.x, y: plan.target.y, kind: 'hit' },
      { x: plan.target.x - 6, y: plan.target.y, kind: 'hit' },
    ];
  }
  if (plan.call === 'freeze' && plan.target) {
    return [
      { x: plan.target.x - 34, y: plan.target.y, kind: 'draw' },
      { x: plan.target.x - 30, y: plan.target.y + 14, kind: 'draw' },
    ];
  }
  if (plan.call === 'guard') {
    // Guard zone: between the far hog line and the house edge, centred
    // near x=812. The search is scored on stopping THERE (see the
    // guard shaping in chooseShot), never on sliding into the house.
    const gy = plan.target ? plan.target.y : SHEET.centerY;
    return [
      { x: 812, y: gy, kind: 'guard' },
      { x: 792, y: SHEET.centerY, kind: 'guard' },
    ];
  }
  return [
    { x: house.x, y: house.y, kind: 'draw' },
    { x: house.x - 18, y: house.y, kind: 'draw' },
  ];
}

const stopSpeed = (d, friction, margin) =>
  Math.sqrt(2 * friction * Math.max(40, d)) + margin;

// Search grids by rival.searchLevel: wider and finer up the ladder.
// Level 5 is the full grid; it still runs in a few milliseconds
// because aimForTarget is solved once per aim point and turn (the
// weight offsets reuse that line) instead of once per candidate.
const SEARCH_GRIDS = [
  { wOffs: [0], aOffs: [0], wStep: 9, aStep: 0.0038 },
  { wOffs: [-1, 0, 1], aOffs: [0], wStep: 9, aStep: 0.0038 },
  { wOffs: [-1, 0, 1], aOffs: [-1, 0, 1], wStep: 9, aStep: 0.0038 },
  { wOffs: [-2, -1, 0, 1, 2], aOffs: [-1, 0, 1], wStep: 9, aStep: 0.0038 },
  { wOffs: [-2, -1, 0, 1, 2], aOffs: [-2, -1, 0, 1, 2], wStep: 9, aStep: 0.0038 },
  { wOffs: [-3, -2, -1, 0, 1, 2, 3], aOffs: [-2, -1, 0, 1, 2], wStep: 6, aStep: 0.0032 },
];

/**
 * Choose a delivery: { aim, weight, turn, call, plan }.
 * opts.laneIndex: the frozen polished lane. Skips who do not read the
 * lane (laneRead false, the bottom of the ladder) search on fresh ice
 * and are surprised by it live — one more rung of the ladder.
 * The search simulates the GOLD sweepers exactly as they sweep live:
 * autoSweeping rule, brush heat, house-edge stop.
 */
export function chooseShot(stones, team, stonesLeft, hasHammer, friction, rng, rival, opts = {}) {
  const r = (rival && typeof rival === 'object') ? rival : DEFAULT_RIVAL;
  const plan = planFor(stones, team, stonesLeft, hasHammer, r);
  const aims = aimPointsFor(plan);
  const laneIndex = r.laneRead === false ? undefined : opts.laneIndex;
  const grid = SEARCH_GRIDS[Math.max(0, Math.min(5, r.searchLevel ?? 2))];
  let best = null;

  for (const pt of aims) {
    const dist = Math.hypot(pt.x - SHEET.releaseX, pt.y - SHEET.centerY);
    // Weight margins are for the auto-swept stone: brushes carry a
    // guard/draw well past the bare friction sum, so the dial sits
    // under it; a hit needs real pace through the house.
    const baseSpeed = pt.kind === 'hit'
      ? stopSpeed(dist, friction, 118)
      : stopSpeed(dist, friction, pt.kind === 'guard' ? -34 : -10);
    const baseWeight = Math.max(2, Math.min(98, speedToWeight(baseSpeed)));
    for (const turn of [1, -1]) {
      const baseAim = aimForTarget(pt.x, pt.y, baseWeight, turn, friction,
        { laneIndex });
      for (const wOff of grid.wOffs) {
        const weight = Math.max(2, Math.min(98,
          speedToWeight(baseSpeed + wOff * grid.wStep)));
        for (const aOff of grid.aOffs) {
          const aim = baseAim + aOff * grid.aStep;
          const trial = cloneStones(stones);
          const stone = makeStone(team, SHEET.releaseX, SHEET.centerY);
          trial.push(stone);
          deliver(stone, aim, weight, turn);
          const { touched } = simulate(trial, friction, 1100, null, {
            sweepModel: 'auto', sweepStoneId: stone.id,
            sweepEager: r.sweepEager, laneIndex,
          });
          applyOutOfPlay(trial, stone, touched);
          let value = evaluate(trial, team);
          if (stone.removed) value -= 2.5;
          if (pt.kind === 'guard' && !stone.removed) {
            // A guard is scored on stopping in the guard zone in front
            // of its target. Sliding into the house is a failed guard,
            // however pretty the stone looks there.
            if (inHouse(stone)) value -= 2.6;
            else if (stone.x > SHEET.farHogX &&
                stone.x < SHEET.house.x - SHEET.house.r) {
              value += 2.2 - Math.hypot(stone.x - pt.x, stone.y - pt.y) / 55;
            } else value -= 1.2;
          }
          if (pt.kind === 'hit' && plan.target) {
            const victim = trial.find((s) => s.id === plan.target.id);
            if (victim && (victim.removed || !inHouse(victim))) value += 1.4;
          }
          if (plan.call === 'freeze' && plan.target && !stone.removed) {
            // A freeze is scored on finishing touching the shot stone.
            const victim = trial.find((s) => s.id === plan.target.id);
            if (victim && !victim.removed) {
              const d = Math.hypot(stone.x - victim.x, stone.y - victim.y);
              if (d <= 54) value += 1.2;
              else if (d <= 84) value += 0.4;
            }
          }
          if (plan.call === 'draw' && !stone.removed && inHouse(stone)) {
            value += Math.max(0, 1.1 - distToButton(stone) / 95);
          }
          // Character bias in the search itself: an aggressive skip's
          // hit lines and a guard-first skip's guard lines get a small
          // edge, so two skips facing the same house choose differently
          // even inside the same plan.
          if (pt.kind === 'hit') value += r.aggression * 0.15;
          if (pt.kind === 'guard') value += r.guardPref * 0.15;
          if (pt.kind === 'draw') value += r.drawPref * 0.1;
          if (!best || value > best.value) {
            best = { value, aim, weight, turn, call: plan.call };
          }
        }
      }
    }
  }

  const err = r.errorScale ?? 1;
  best.aim += (rng() - 0.5) * 0.013 * err;
  best.weight = Math.max(2, Math.min(98, best.weight + (rng() - 0.5) * 5.2 * err));
  best.plan = plan;
  return best;
}

/** Did this simulated delivery actually make the call? Honest
 *  definitions (reviser pass): a draw must finish in the house close
 *  to the button AND closer than the opponent's best stone — drawing
 *  into a house the opponent already owns is not "making" the draw. */
function callMade(call, stones, stone, target, team) {
  if (!stone || stone.removed) return false;
  if (call === 'guard') {
    return stone.x > SHEET.farHogX &&
      stone.x < SHEET.house.x - SHEET.house.r &&
      Math.hypot(stone.x - target.x, stone.y - target.y) <= 38;
  }
  if (call === 'draw') {
    if (!inHouse(stone) || distToButton(stone) > 62) return false;
    const oppBest = stones
      .filter((s) => !s.removed && s.id !== stone.id &&
        s.team !== team && inHouse(s))
      .reduce((m, s) => Math.min(m, distToButton(s)), Infinity);
    return distToButton(stone) < oppBest;
  }
  const victim = stones.find((s) => s.id === target.targetId);
  if (call === 'takeout') return !!victim && (victim.removed || !inHouse(victim));
  if (call === 'freeze') {
    return !!victim && !victim.removed &&
      Math.hypot(stone.x - victim.x, stone.y - victim.y) <= 54;
  }
  return false;
}

// Human execution error the advisor prices in, exported so the live
// distribution test throws with exactly the same spread.
export const ADVISOR_ERROR = { aim: 0.016, weight: 6.5 };

/** Stratified error grid: the advisor's samples sit on a fixed 6x4
 *  lattice over the execution-error rectangle (aim x weight), so the
 *  quoted percentage tracks the true make rate over that rectangle
 *  far closer than 24 random throws — and never swings on a seed. */
function errorGridPoint(i, samples) {
  const cols = 6;
  const rows = Math.max(1, Math.round(samples / cols));
  return {
    u: ((i % cols) + 0.5) / cols,
    v: (Math.floor(i / cols) % rows + 0.5) / rows,
  };
}

/**
 * Skip advisor: each call thrown MATCH.advisorSamples times with human
 * execution error, on the real ice (opts.laneIndex, the frozen lane)
 * with the brushes held exactly as live sweeping works — heat,
 * overheat and the house-edge stop included — reporting how often the
 * call honestly comes off. A call with no target reports null.
 */
export function adviseCalls(stones, team, friction, turn, targets, opts = {}) {
  const advice = {};
  for (const call of ['guard', 'draw', 'takeout', 'freeze']) {
    const target = targets[call];
    if (!target || target.noTarget) { advice[call] = null; continue; }
    const baseAim = aimForTarget(target.x, target.y, target.weight, turn,
      friction, { sweep: true, laneIndex: opts.laneIndex });
    let made = 0;
    for (let i = 0; i < MATCH.advisorSamples; i++) {
      const { u, v } = errorGridPoint(i, MATCH.advisorSamples);
      const trial = cloneStones(stones);
      const stone = makeStone(team, SHEET.releaseX, SHEET.centerY);
      trial.push(stone);
      deliver(stone,
        baseAim + (u - 0.5) * ADVISOR_ERROR.aim,
        Math.max(2, Math.min(98, target.weight + (v - 0.5) * ADVISOR_ERROR.weight)),
        turn);
      const { touched } = simulate(trial, friction, 1100, null, {
        sweepModel: 'hold', sweepStoneId: stone.id, laneIndex: opts.laneIndex,
      });
      applyOutOfPlay(trial, stone, touched);
      if (callMade(call, trial, stone, target, team)) made++;
    }
    advice[call] = Math.round(100 * made / MATCH.advisorSamples);
  }
  return advice;
}
