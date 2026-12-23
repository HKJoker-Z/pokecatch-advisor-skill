/**
 * Pokéblock Boss (10-Pokémon, 150s timed encounter) simulator & team optimizer.
 *
 * Game rules (from CONFIG.BLOC_BOSS):
 * - Party size: 10 unique species, max 1 Mega, unlimited Legendaries.
 * - Duration: 150 seconds.
 * - Player attack cadence: basic hit every 1.1s; Special every 12s (3x power).
 *   Slots 1-3 trigger slightly earlier -> 13 specials if surviving full 150s vs 12 for slots 4-10.
 * - Boss cadence: attacks every 5s (single-target or party-wide AOE at 0.5x spread multiplier).
 * - Rewards: Weekday mono-color cap (13 steps, Stage 8+ grants 3 Rainbow), Weekend all-color cap (17 steps, up to 5 Rainbow).
 */

import { computeStats, getUsableMoves, getEligibleBoxMons, typeEffectiveness } from '../stats.mjs';
import { createRng } from '../combat.mjs';

function buildBlocBossStats(boss, gameData, stepSpec = { lv: 100, r: 0 }) {
  const cfg = gameData.bosses.bloc;
  const bst =
    boss.stats.hp +
    boss.stats.atk +
    boss.stats.def +
    boss.stats.spa +
    boss.stats.spd +
    boss.stats.spe;
  const norm = cfg.bstTarget / Math.max(1, bst);
  const lv = stepSpec.lv || 100;
  const rankMult = (gameData.config?.rankStat ?? 1.15) ** (stepSpec.r || 0);
  const scale = norm * rankMult;

  const stats = {};
  for (const k of ['hp', 'atk', 'def', 'spa', 'spd', 'spe']) {
    const raw = Math.floor((2 * boss.stats[k] * lv) / 100) + (k === 'hp' ? lv + 10 : 5);
    stats[k] = Math.max(1, Math.floor(raw * scale));
  }
  return {
    ...boss,
    level: lv,
    rank: stepSpec.r || 0,
    stats,
    stageHp: Math.floor(stats.hp * cfg.hpK * 0.42),
  };
}

function bestMoveAgainstBoss(mon, monStats, boss, bossStats, gameData) {
  const moves = getUsableMoves(mon, gameData).filter((m) => m.power > 0);
  const sp = gameData.pokemon[mon.id];
  const base = ((2 * mon.level) / 5 + 2) / 50;
  let best = { key: 'struggle', name: 'Struggle', power: 50, expectedHit: 10, eff: 1 };

  for (const mv of moves) {
    const eff = typeEffectiveness(mv.type, boss.types, gameData);
    if (eff === 0) continue;
    const stab = sp.types.includes(mv.type) ? 1.5 : 1;
    const isPhys = mv.cat === 'phys';
    const atk = isPhys ? monStats.atk : monStats.spa;
    const def = isPhys ? bossStats.def : bossStats.spd;
    const power = mv.effectivePower || mv.power;
    const acc = Math.min(1, (mv.acc || 100) / 100);
    const hit = Math.max(1, (base * (atk / Math.max(1, def)) * power + 2) * eff * stab * 0.925 * acc);
    if (hit > best.expectedHit) {
      best = { key: mv.key, name: mv.name, type: mv.type, power, expectedHit: hit, eff };
    }
  }
  return best;
}

function bossHitDamageOnAlly(boss, bossStats, move, ally, allyStats, gameData) {
  const sp = gameData.pokemon[ally.id];
  const eff = typeEffectiveness(move.type, sp.types, gameData);
  if (eff === 0) return 0;
  const stab = boss.types.includes(move.type) ? 1.5 : 1;
  const base = ((2 * bossStats.level) / 5 + 2) / 50;
  const isPhys = move.cat === 'phys';
  const atk = isPhys ? bossStats.stats.atk : bossStats.stats.spa;
  const def = isPhys ? allyStats.def : allyStats.spd;
  const spread = move.aoe ? gameData.bosses.bloc.spreadMult : 1;
  return Math.max(1, (base * (atk / Math.max(1, def)) * move.power + 2) * eff * stab * spread * 0.925);
}

/**
 * Simulates a 10-Pokémon team against a Pokéblock Boss for 150 seconds.
 */
export function simulateBlocBoss(teamMons, boss, gameData, { weekend = false, runs = 30, seed = 77 } = {}) {
  const cfg = gameData.bosses.bloc;
  const steps = weekend && cfg.weekendSteps.length ? cfg.weekendSteps : cfg.steps;
  const rng = createRng(seed);

  let totalDmgSum = 0;
  let totalStageSum = 0;
  let totalSurviveSum = 0;
  let blocksSum = 0;
  let rainbowSum = 0;

  for (let r = 0; r < runs; r++) {
    const units = teamMons.map((m, slotIdx) => {
      const stats = computeStats(m, gameData, { tier: 0, enemy: false });
      const hpFactor = Math.min(
        gameData.config.hpLevelMax ?? 2.5,
        1 + ((gameData.config.hpLevelScale ?? 1.5) * m.level) / 100
      );
      const maxHp = Math.floor(stats.hp * hpFactor * (gameData.config.hpBoost ?? 1.1));
      return {
        mon: m,
        slotIdx,
        stats,
        maxHp,
        hp: maxHp,
        nextHit: cfg.hitSec * (0.3 + slotIdx * 0.05),
        // Slots 1-3 fire their first special slightly sooner -> 13 specials over 150s vs 12
        nextSpecial: slotIdx < 3 ? cfg.specialSec - 6 : cfg.specialSec,
      };
    });

    let stageIdx = 0;
    let curBoss = buildBlocBossStats(boss, gameData, steps[0] || { lv: 50 });
    let stageHpLeft = curBoss.stageHp;
    let totalDamage = 0;
    let nextBossAtk = cfg.bossIntervalSec;
    let survivedSec = cfg.durationSec;
    let totalBlocks = 0;
    let totalRainbow = 0;

    // Precompute ally move hits per stage
    let allyMoves = units.map((u) => bestMoveAgainstBoss(u.mon, u.stats, boss, curBoss.stats, gameData));

    const dt = 0.5;
    for (let t = dt; t <= cfg.durationSec + 1e-6; t += dt) {
      const alive = units.filter((u) => u.hp > 0);
      if (!alive.length) {
        survivedSec = t - dt;
        break;
      }

      // Ally attacks & specials
      for (const u of alive) {
        const mv = allyMoves[u.slotIdx];
        let dealt = 0;
        if (t >= u.nextHit) {
          dealt += mv.expectedHit * (0.9 + rng() * 0.2) * cfg.teamK;
          u.nextHit += cfg.hitSec;
        }
        if (t >= u.nextSpecial) {
          dealt += mv.expectedHit * cfg.specialMult * (0.9 + rng() * 0.2) * cfg.teamK;
          u.nextSpecial += cfg.specialSec;
        }
        if (dealt > 0) {
          const dmg = Math.floor(dealt);
          totalDamage += dmg;
          stageHpLeft -= dmg;
          while (stageHpLeft <= 0 && stageIdx < steps.length - 1) {
            const cleared = steps[stageIdx];
            totalBlocks += Number(cleared.g || 0);
            totalRainbow += Number(cleared.rb || 0);
            stageIdx++;
            curBoss = buildBlocBossStats(boss, gameData, steps[stageIdx]);
            stageHpLeft += curBoss.stageHp;
            allyMoves = units.map((un) =>
              bestMoveAgainstBoss(un.mon, un.stats, boss, curBoss.stats, gameData)
            );
          }
        }
      }

      // Boss attack every 5s
      if (t >= nextBossAtk) {
        nextBossAtk += cfg.bossIntervalSec;
        const move = boss.moves[Math.floor(rng() * boss.moves.length)] || {
          type: boss.types[0],
          cat: 'phys',
          power: 80,
          aoe: false,
        };
        if (move.aoe) {
          for (const u of alive) {
            const d = bossHitDamageOnAlly(boss, curBoss, move, u.mon, u.stats, gameData);
            u.hp = Math.max(0, u.hp - Math.floor(d * (0.85 + rng() * 0.15) * cfg.bossK));
          }
        } else {
          const target = alive[Math.floor(rng() * alive.length)];
          const d = bossHitDamageOnAlly(boss, curBoss, move, target.mon, target.stats, gameData);
          target.hp = Math.max(0, target.hp - Math.floor(d * (0.85 + rng() * 0.15) * cfg.bossK));
        }
      }
    }

    totalDmgSum += totalDamage;
    totalStageSum += stageIdx + 1;
    totalSurviveSum += survivedSec;
    blocksSum += totalBlocks;
    rainbowSum += totalRainbow;
  }

  return {
    avgDamage: Math.round(totalDmgSum / runs),
    avgStage: Number((totalStageSum / runs).toFixed(1)),
    maxStages: steps.length,
    avgSurvivalSec: Number((totalSurviveSum / runs).toFixed(1)),
    avgBlocks: Number((blocksSum / runs).toFixed(1)),
    avgRainbow: Number((rainbowSum / runs).toFixed(1)),
  };
}

/**
 * Optimizes a 10-Pokémon team (unique species, max 1 Mega, top DPS survivors in slots 1-3)
 * for a given Pokéblock Boss.
 */
export function optimizeBlocBoss(box, boss, gameData, { runs = 25, includeDaycare = false } = {}) {
  const cfg = gameData.bosses.bloc;
  const eligible = getEligibleBoxMons(box, gameData, {
    levelCap: 100,
    includeDaycare,
    includeUnderground: true,
    expandMegas: true,
  });

  // Reference mid-boss stats (Stage 6: Lv100 R2) for scoring candidates
  const refBoss = buildBlocBossStats(boss, gameData, { lv: 100, r: 2 });

  const scored = eligible.map((m) => {
    const stats = computeStats(m, gameData, { tier: 0, enemy: false });
    const hpFactor = Math.min(
      gameData.config.hpLevelMax ?? 2.5,
      1 + ((gameData.config.hpLevelScale ?? 1.5) * m.level) / 100
    );
    const maxHp = Math.floor(stats.hp * hpFactor * (gameData.config.hpBoost ?? 1.1));
    const bestMv = bestMoveAgainstBoss(m, stats, boss, refBoss.stats, gameData);

    // Estimate incoming damage per boss attack
    let avgIncoming = 0;
    for (const bmv of boss.moves) {
      const dmg = bossHitDamageOnAlly(boss, refBoss, bmv, m, stats, gameData);
      avgIncoming += bmv.aoe ? dmg : dmg / 10;
    }
    avgIncoming /= Math.max(1, boss.moves.length);
    const expectedHitsToDie = maxHp / Math.max(1, avgIncoming);
    const expectedSurviveSec = Math.min(cfg.durationSec, expectedHitsToDie * cfg.bossIntervalSec);

    const basicCount = expectedSurviveSec / cfg.hitSec;
    const specialCount = Math.floor(expectedSurviveSec / cfg.specialSec);
    const soloDamage = bestMv.expectedHit * (basicCount + specialCount * cfg.specialMult);

    return {
      mon: m,
      bestMove: bestMv,
      expectedSurviveSec: Number(expectedSurviveSec.toFixed(1)),
      soloDamage: Math.round(soloDamage),
    };
  });

  scored.sort((a, b) => b.soloDamage - a.soloDamage);

  // Pick top 10 enforcing unique base species and max 1 Mega
  const picked = [];
  const usedBase = new Set();
  let hasMega = false;

  for (const cand of scored) {
    if (picked.length >= cfg.teamSize) break;
    const baseId = cand.mon.baseId ?? cand.mon.id;
    if (usedBase.has(baseId)) continue;
    if (cand.mon.mega && hasMega) continue;
    usedBase.add(baseId);
    if (cand.mon.mega) hasMega = true;
    picked.push(cand);
  }

  // Order slots 1-3: highest special burst among units likely to survive full 150s
  picked.sort((a, b) => {
    const aFull = a.expectedSurviveSec >= 135 ? 1 : 0;
    const bFull = b.expectedSurviveSec >= 135 ? 1 : 0;
    if (aFull !== bFull) return bFull - aFull;
    return b.bestMove.expectedHit - a.bestMove.expectedHit;
  });

  const teamMons = picked.map((p) => p.mon);
  const weekday = simulateBlocBoss(teamMons, boss, gameData, { weekend: false, runs });
  const weekend = simulateBlocBoss(teamMons, boss, gameData, { weekend: true, runs: Math.max(12, Math.floor(runs / 2)) });

  return {
    mode: 'bloc',
    boss: {
      id: boss.id,
      name: boss.name,
      types: boss.types,
      hasAoe: boss.hasAoe,
      moves: boss.moves,
    },
    weekday,
    weekend,
    team: picked.map((p, idx) => ({
      slot: idx + 1,
      extraSpecialSlot: idx < 3,
      id: p.mon.id,
      name: p.mon.name,
      level: p.mon.level,
      rank: p.mon.rank,
      shiny: p.mon.shiny,
      mega: !!p.mon.mega,
      megaStoneName: p.mon.megaStoneName || null,
      source: p.mon.source,
      bestMove: p.bestMove.name,
      effectiveness: p.bestMove.eff,
      estSoloDamage: p.soloDamage,
      estSurvivalSec: p.expectedSurviveSec,
    })),
    notes: [
      'Keep this exact slot order: Slots 1–3 get 13 specials over 150s (vs. 12 for Slots 4–10) if they survive.',
      'Max 1 Mega and unique species enforced automatically.',
    ],
  };
}
