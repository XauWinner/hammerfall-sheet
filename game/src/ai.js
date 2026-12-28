// ai.js — the GOLD skip. It does not throw at random: it reads the house,
// names a plan (draw, guard, take-out, freeze), then searches aim / weight /
// turn combinations by simulating each one with the live physics and keeping
// the line whose finishing position scores best. A small execution error is
// added so the search is strong, not perfect.

import { SHEET, other, speedToWeight } from './config.js';
import {
  cloneStones, deliver, simulate, scoreHouse, distToButton, inHouse,
  applyOutOfPlay, makeStone, aimForTarget,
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

/** The skip's plan, in words, from the state of the house. */
export function planFor(stones, team, stonesLeft, hasHammer) {
  const opp = other(team);
  const count = scoreHouse(stones);
  const lastStone = stonesLeft === 1;
  if (count.team === opp && count.shot) {
    // Their stone is shot: hit it out, unless it is buried behind a guard.
    const buried = stones.some((s) => !s.removed && s.team === opp &&
      s.x < count.shot.x - 40 && Math.abs(s.y - count.shot.y) < 34 &&
      s.x > SHEET.farHogX);
    if (!buried) return { call: 'takeout', target: count.shot };
    return { call: 'freeze', target: count.shot };
  }
  if (count.team === team && count.shot) {
    if (lastStone) return { call: 'draw', target: null }; // add to the count
    // Guard only a shot worth protecting and not already guarded; otherwise
    // draw a second counter instead of parking a stone for nothing.
    const guarded = stones.some((s) => !s.removed && s.team === team &&
      s.x < count.shot.x - 40 && Math.abs(s.y - count.shot.y) < 40 &&
      s.x > SHEET.farHogX);
    if (!guarded && count.points >= 1 && stonesLeft > 2) {
      return { call: 'guard', target: count.shot };
    }
    return { call: 'draw', target: null };
  }
  // Empty house: with hammer and stones to spare, a centre guard first
  // shapes the end; without hammer, draw and make them chase.
  if (!count.shot && hasHammer && stonesLeft >= 6) {
    return { call: 'guard', target: null };
  }
  return { call: 'draw', target: null };
}

function aimPointsFor(plan, stones, team) {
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
 */
export function chooseShot(stones, team, stonesLeft, hasHammer, friction, rng) {
  const plan = planFor(stones, team, stonesLeft, hasHammer);
  const aims = aimPointsFor(plan, stones, team);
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

  // Human hands: a whisper of error on the chosen line — enough that a
  // well-swept player stone can out-curl the skip, never enough to look silly.
  best.aim += (rng() - 0.5) * 0.009;
  best.weight = Math.max(2, Math.min(98, best.weight + (rng() - 0.5) * 3.6));
  best.plan = plan;
  return best;
}
