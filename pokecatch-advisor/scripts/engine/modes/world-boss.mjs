/**
 * Exact Arceus World Boss (Shield Phase) power & 3x6 daily team optimizer.
 *
 * Game rules (from WorldBoss & CONFIG.WORLDBOSS):
 * - Power = max(floor((floor(2*Atk*Lv/100) + 5) * mult), floor((floor(2*SpA*Lv/100) + 5) * mult))
 *   where mult = (shiny ? 1.1 : 1) * (1.15 ** rank)
 *   NOTE: Regional Shiny Dex, Taste, moves, type matchups, Speed, and defenses do NOT count!
 * - 3 rounds per day, 6 Pokémon per round = 18 unique Pokémon (used mons rest until tomorrow).
 * - Duration = clamp(20, 80, 60 * (teamPower / 1300) ** 0.5)
 *   -> Caps at 80s at Team Power ~2,312.
 * - Expected round damage = teamPower * duration * DPS * catchUpBoost
 * - Moving excess power above 2,312 from a capped round into an uncapped round increases total daily damage!
 */

import { getEligibleBoxMons } from '../stats.mjs';

export function computeWorldBossPower(mon, gameData) {
  const species = gameData.pokemon[mon.id];
  if (!species) return 0;
  const cfg = gameData.config || {};
  const level = Math.max(1, Math.min(100, Number(mon.level || 1)));
  const rank = Math.max(0, Number(mon.rank || 0));
  const shinyMult = mon.shiny ? 1 + (cfg.shinyStatBonus ?? 0.1) : 1;
  const rankMult = (cfg.rankStat ?? 1.15) ** rank;
  const mult = shinyMult * rankMult;

  const atkPow = Math.floor((Math.floor((2 * species.stats.atk * level) / 100) + 5) * mult);
  const spaPow = Math.floor((Math.floor((2 * species.stats.spa * level) / 100) + 5) * mult);
  return Math.max(atkPow, spaPow);
}

export function computeRoundStats(team, gameData, catchUpBoost = 1) {
  const wb = gameData.bosses.world;
  const teamPower = team.reduce((s, m) => s + m.wbPower, 0);
  if (!teamPower) {
    return { teamPower: 0, durationSec: 0, expectedDamage: 0, capped: false };
  }
  const rawDur = wb.runSec * (teamPower / wb.refPower) ** wb.runExp;
  const durationSec = Math.min(wb.maxSec, Math.max(wb.minSec, rawDur));
  const expectedDamage = Math.round(teamPower * durationSec * wb.dps * catchUpBoost);
  return {
    teamPower,
    durationSec: Number(durationSec.toFixed(2)),
    expectedDamage,
    capped: rawDur >= wb.maxSec,
  };
}

function evaluateSplit(rounds, gameData, catchUpBoost) {
  return rounds.reduce((sum, team) => sum + computeRoundStats(team, gameData, catchUpBoost).expectedDamage, 0);
}

/**
 * Selects the top 18 eligible Pokémon and optimizes their 3x6 distribution around the 80s cap.
 */
export function optimizeWorldBoss(box, gameData, { catchUpBoost = 1, includeDaycare = false, excludeArceus = false } = {}) {
  const wb = gameData.bosses.world;
  const perDay = wb.perDay || 3;
  const teamSize = wb.teamSize || 6;
  const totalSlots = perDay * teamSize;

  // World Boss uses individual owned mons (no Mega Stone expansion unless already Mega in box)
  const rawEligible = getEligibleBoxMons(box, gameData, {
    levelCap: 100,
    includeDaycare,
    includeUnderground: true,
    expandMegas: false,
  });

  // Compute World Boss power for each candidate
  const scored = rawEligible
    .filter((m) => !(excludeArceus && (m.id === 493 || m.baseId === 493)))
    .map((m) => {
      const sp = gameData.pokemon[m.id];
      const wbPower = computeWorldBossPower(m, gameData);
      const maxStatType = sp.stats.atk >= sp.stats.spa ? 'Atk' : 'SpA';
      const maxStatVal = Math.max(sp.stats.atk, sp.stats.spa);
      return {
        ...m,
        wbPower,
        maxStatType,
        maxStatVal,
      };
    })
    .sort((a, b) => b.wbPower - a.wbPower || b.level - a.level);

  const selected = scored.slice(0, totalSlots);

  // Baseline greedy split (Round 1 = top 6, Round 2 = 7-12, Round 3 = 13-18)
  const greedyRounds = [];
  for (let i = 0; i < perDay; i++) {
    greedyRounds.push(selected.slice(i * teamSize, (i + 1) * teamSize));
  }
  const greedyDamage = evaluateSplit(greedyRounds, gameData, catchUpBoost);

  // Rebalanced split via pairwise swap hill-climbing across rounds to maximize total daily damage
  const bestRounds = greedyRounds.map((r) => [...r]);
  let bestDamage = greedyDamage;
  let improved = true;
  let guard = 0;
  while (improved && guard < 100) {
    improved = false;
    guard++;
    for (let r1 = 0; r1 < perDay; r1++) {
      for (let r2 = r1 + 1; r2 < perDay; r2++) {
        for (let i = 0; i < bestRounds[r1].length; i++) {
          for (let j = 0; j < bestRounds[r2].length; j++) {
            const tmp = bestRounds[r1][i];
            bestRounds[r1][i] = bestRounds[r2][j];
            bestRounds[r2][j] = tmp;
            const dmg = evaluateSplit(bestRounds, gameData, catchUpBoost);
            if (dmg > bestDamage) {
              bestDamage = dmg;
              improved = true;
            } else {
              bestRounds[r2][j] = bestRounds[r1][i];
              bestRounds[r1][i] = tmp;
            }
          }
        }
      }
    }
  }

  // Sort each round by power desc, and rounds by total damage desc
  bestRounds.forEach((r) => r.sort((a, b) => b.wbPower - a.wbPower));
  bestRounds.sort(
    (a, b) =>
      computeRoundStats(b, gameData, catchUpBoost).expectedDamage -
      computeRoundStats(a, gameData, catchUpBoost).expectedDamage
  );

  const rounds = bestRounds.map((team, idx) => {
    const stats = computeRoundStats(team, gameData, catchUpBoost);
    return {
      round: idx + 1,
      ...stats,
      team: team.map((m) => ({
        id: m.id,
        name: m.name,
        level: m.level,
        rank: m.rank,
        shiny: m.shiny,
        source: m.source,
        wbPower: m.wbPower,
        maxStat: `${m.maxStatType} ${m.maxStatVal}`,
      })),
    };
  });

  // Next bench candidates for upgrade advice
  const bench = scored.slice(totalSlots, totalSlots + 8).map((m) => ({
    id: m.id,
    name: m.name,
    level: m.level,
    rank: m.rank,
    shiny: m.shiny,
    wbPower: m.wbPower,
    potentialLv100Power: computeWorldBossPower({ ...m, level: 100 }, gameData),
  }));

  return {
    mode: 'world',
    boss: { id: wb.id, name: wb.name, capPower: wb.capPower, maxSec: wb.maxSec },
    catchUpBoost,
    totalDailyDamage: bestDamage,
    damageRange: [Math.round(bestDamage * (1 - wb.spread)), Math.round(bestDamage * (1 + wb.spread))],
    greedyDamage,
    rebalanceGain: bestDamage - greedyDamage,
    rounds,
    bench,
    notes: [
      'World Boss power uses ONLY max(Atk, SpA), Level, Shiny (+10%), and Rank (1.15^Rank). Moves, types, tastes, and Regional Shiny Dex do not apply.',
      `Team duration caps at ${wb.maxSec}s around ${wb.capPower.toLocaleString()} team power.`,
    ],
  };
}
