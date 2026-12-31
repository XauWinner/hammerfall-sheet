// ai.js — the GOLD skip and the player's skip advisor. The skip does not
// throw at random: it reads the house, names a plan (draw, guard, take-out,
// freeze) according to its character, then searches aim / weight / turn
// combinations by simulating each one with the live physics and keeping the
// line whose finishing position scores best. The advisor runs the same
// simulation machinery for the player: for each of the four calls it throws
// the suggested line with human execution error, up to 24 times (a call
// with no target is not simulated), and reports how often the call
// actually comes off. Both numbers are measured, not written.

import { SHEET, MATCH, other, speedToWeight } from './config.js';
import {
  cloneStones, deliver, simulate, scoreHouse, distToButton, inHouse,
  applyOutOfPlay, makeStone, aimForTarget, sweepLine,
} from './physics.js';

/** How good a resting position is for `team`: the count, closeness to the
 *  button, guards in front, and a penalty for leaving the opponents shot. */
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
    // A centre guard in front of the house protects whatever sits behind it.
    if (s.x > SHEET.farHogX && s.x < SHEET.house.x - SHEET.house.r + 30 &&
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

/**
 * The skip's plan, in words, from the state of the house and its character:
 *   aggressive — hits the shot stone unless it is deeply buried, draws for a
 *                second counter instead of guarding, opens with a draw;
 *   patient    — guards its own shot stone, freezes buried stones, opens
 *                with a centre guard when it holds the hammer;
 *   artist     — freezes and draws around trouble, hits only when the shot
 *                stone is naked and close to the button.
 */
export function planFor(stones, team, stonesLeft, hasHammer, opponentKey = 'patient') {
  const opp = other(team);
  const count = scoreHouse(stones);
  const lastStone = stonesLeft === 1;

  if (count.team === opp && count.shot) {
    const buried = buriedBehindGuard(stones, count.shot,
      opponentKey === 'aggressive' ? 22 : 34);
    if (opponentKey === 'artist') {
      // The artist would rather freeze on it or draw past it than hit.
      return buried || distToButton(count.shot) > 62
        ? { call: 'freeze', target: count.shot }
        : { call: 'takeout', target: count.shot };
    }
    if (!buried) return { call: 'takeout', target: count.shot };
    return { call: 'freeze', target: count.shot };
  }

  if (count.team === team && count.shot) {
    if (lastStone) return { call: 'draw', target: null }; // add to the count
    const guarded = buriedBehindGuard(stones, count.shot, 40);
    const wantsGuard = opponentKey === 'patient'
      ? !guarded && stonesLeft > 1
      : opponentKey === 'aggressive'
        ? !guarded && count.points >= 2 && stonesLeft > 3
        : false; // the artist draws a second counter instead
    if (wantsGuard) return { call: 'guard', target: count.shot };
    return { call: 'draw', target: null };
  }

  // Empty house: the patient skip shapes the end with a centre guard when it
  // holds the hammer; the others draw and make the opponent chase.
  if (!count.shot && hasHammer && stonesLeft >= 6 && opponentKey === 'patient') {
    return { call: 'guard', target: null };
  }
  return { call: 'draw', target: null };
}

function aimPointsFor(plan) {
  const { house } = SHEET;
  const pts = [];
  if (plan.call === 'takeout' && plan.target) {
    pts.push({ x: plan.target.x, y: plan.target.y, kind: 'hit' });
    pts.push({ x: plan.target.x - 6, y: plan.target.y, kind: 'hit' });
  } else if (plan.call === 'freeze' && plan.target) {
    pts.push({ x: plan.target.x - 34, y: plan.target.y, kind: 'draw' });
    pts.push({ x: plan.target.x - 30, y: plan.target.y + 14, kind: 'draw' });
  } else if (plan.call === 'guard') {
    const gy = plan.target ? plan.target.y : SHEET.centerY;
    pts.push({ x: 822, y: gy, kind: 'guard' });
    pts.push({ x: 800, y: SHEET.centerY, kind: 'guard' });
  } else {
    pts.push({ x: house.x, y: house.y, kind: 'draw' });
    pts.push({ x: house.x - 26, y: house.y + 30, kind: 'draw' });
    pts.push({ x: house.x - 26, y: house.y - 30, kind: 'draw' });
  }
  // Always keep a plain draw in the search: sometimes the brave line is wrong.
  pts.push({ x: house.x - 10, y: house.y, kind: 'draw' });
  return pts;
}

/** Speed that stops a stone at distance d under this ice, plus a margin. */
const stopSpeed = (d, friction, margin) => Math.sqrt(2 * friction * Math.max(40, d)) + margin;

/**
 * Choose a delivery: { aim, weight, turn, call, plan }.
 * rng is injected so matches and screenshot scenes stay deterministic.
 * opponent is the skip's character record from config (error scale, plan).
 */
export function chooseShot(stones, team, stonesLeft, hasHammer, friction, rng, opponent) {
  const plan = planFor(stones, team, stonesLeft, hasHammer, opponent?.key);
  const aims = aimPointsFor(plan);
  let best = null;

  for (const pt of aims) {
    const dist = Math.hypot(pt.x - SHEET.releaseX, pt.y - SHEET.centerY);
    const baseSpeed = pt.kind === 'hit'
      ? stopSpeed(dist, friction, 118)          // arrive with hitting pace
      : stopSpeed(dist, friction, pt.kind === 'guard' ? -4 : 6);
    for (const turn of [1, -1]) {
      for (let wOff = -2; wOff <= 2; wOff++) {
        const weight = Math.max(2, Math.min(98,
          speedToWeight(baseSpeed + wOff * 9)));
        // Curl compensation solved at THIS weight: heavy hits barely bend,
        // light draws bend most. No fixed guess to miss by 50px.
        const baseAim = aimForTarget(pt.x, pt.y, weight, turn, friction);
        for (let aOff = -3; aOff <= 3; aOff++) {
          const aim = baseAim + aOff * 0.0038;
          const trial = cloneStones(stones);
          const stone = makeStone(team, SHEET.releaseX, SHEET.centerY);
          trial.push(stone);
          deliver(stone, aim, weight, turn);
          // Simulate WITH the GOLD sweepers, exactly as the stone will be
          // swept live — the search must not plan a line sweeping ruins.
          const { touched } = simulate(trial, friction, 1100, null,
            { autoSweepId: stone.id });
          applyOutOfPlay(trial, stone, touched);
          let value = evaluate(trial, team);
          if (stone.removed) value -= 2.5;      // hogged or through: a wasted stone
          // A called guard must rest AS a guard, not drift into the house
          // and leave the shot stone naked behind it.
          if (pt.kind === 'guard' && !stone.removed &&
              stone.x > SHEET.farHogX && stone.x < SHEET.house.x - SHEET.house.r + 30) {
            value += 1.6;
          }
          if (pt.kind === 'hit' && plan.target) {
            const victim = trial.find((s) => s.id === plan.target.id);
            if (victim && (victim.removed || !inHouse(victim))) value += 1.4;
          }
          if (!best || value > best.value) {
            best = { value, aim, weight, turn, call: plan.call };
          }
        }
      }
    }
  }

  // Human hands: a whisper of error on the chosen line, scaled by character —
  // the aggressive skip throws harder and misses wider than the patient one.
  const err = opponent?.errorScale ?? 1;
  best.aim += (rng() - 0.5) * 0.009 * err;
  best.weight = Math.max(2, Math.min(98, best.weight + (rng() - 0.5) * 3.6 * err));
  best.plan = plan;
  return best;
}

/** Did this simulated delivery actually make the call? Same marks the live
 *  game judges the player by, read off the resting position. */
function callMade(call, stones, stone, target) {
  if (!stone || stone.removed) return false;
  if (call === 'guard') {
    // A guard only counts if it rests near the spot the skip called, on the
    // line it is meant to protect — anywhere in front of the house is not
    // the same shot.
    return stone.x > SHEET.farHogX &&
      stone.x < SHEET.house.x - SHEET.house.r + 34 &&
      Math.hypot(stone.x - target.x, stone.y - target.y) <= 44;
  }
  if (call === 'draw') return inHouse(stone) && distToButton(stone) <= 62;
  const victim = stones.find((s) => s.id === target.targetId);
  if (call === 'takeout') return !!victim && (victim.removed || !inHouse(victim));
  if (call === 'freeze') {
    return !!victim && !victim.removed &&
      Math.hypot(stone.x - victim.x, stone.y - victim.y) <= 54;
  }
  return false;
}

/**
 * Skip advisor: for each call, throw the skip's suggested line up to
 * MATCH.advisorSamples times with human execution error (aim ±0.008 rad,
 * weight ±3.25 on the dial, sweepers working until the house on every
 * call except the take-out) and report the percentage that make the call.
 * "Make it" is judged stricter than the live game's called-it marks: a
 * guard must rest within 44px of the called spot and a draw within 62px
 * of the button, where live play accepts any guard-zone stone or any
 * stone in the house. targets maps call -> {x, y, weight, targetId} as
 * computed by the game; a call with no target reports null and runs no
 * simulations. The error stream is seeded from the position, so the
 * percentages are stable while the player reads them and change when the
 * house changes.
 */
export function adviseCalls(stones, team, friction, turn, targets) {
  let seed = 2166136261;
  for (const s of stones) {
    if (s.removed) continue;
    seed = Math.imul(seed ^ (Math.round(s.x) * 374761393 + Math.round(s.y) * 668265263), 1274126177);
  }
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const advice = {};
  for (const call of ['guard', 'draw', 'takeout', 'freeze']) {
    const target = targets[call];
    if (!target || target.noTarget) { advice[call] = null; continue; }
    const baseAim = aimForTarget(target.x, target.y, target.weight, turn,
      friction, { sweep: call !== 'takeout' });
    let made = 0;
    for (let i = 0; i < MATCH.advisorSamples; i++) {
      const trial = cloneStones(stones);
      const stone = makeStone(team, SHEET.releaseX, SHEET.centerY);
      trial.push(stone);
      deliver(stone,
        baseAim + (rng() - 0.5) * 0.016,
        Math.max(2, Math.min(98, target.weight + (rng() - 0.5) * 6.5)),
        turn);
      const { touched } = simulate(trial, friction, 1100, null,
        call === 'takeout' ? {} : { sweepWhen: sweepLine, sweepStoneId: stone.id });
      applyOutOfPlay(trial, stone, touched);
      if (callMade(call, trial, stone, target)) made++;
    }
    advice[call] = Math.round(100 * made / MATCH.advisorSamples);
  }
  return advice;
}
