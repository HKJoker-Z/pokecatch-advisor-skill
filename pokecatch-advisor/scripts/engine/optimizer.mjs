/**
 * Unified PokéCatch Online Boss Team Optimizer covering all 5 major boss modes:
 * 1. Gyms & Regional Leagues (level-cap aware, multi-stage gauntlet simulation)
 * 2. Legendary Capture, Elite Challenges (Tiers I-V), and Shiny/Chroma
 * 3. Mega Raids (Chapter Mega Raids & Legendary Mega Raids)
 * 4. Pokéblock Bosses (16 rotating bosses, 10-mon timed simulation)
 * 5. Arceus World Boss (3x6 Shield Phase power & 80s-cap rebalancing)
 *
 * Includes Move Ban analysis and "Next Best Upgrade" recommendations!
 */

import { computeStats, getEligibleBoxMons, getUsableMoves, typeEffectiveness } from './stats.mjs';
import { buildCombatUnit, evaluateMatchupMoves, simulateEncounter } from './combat.mjs';
import { optimizeWorldBoss } from './modes/world-boss.mjs';
import { optimizeBlocBoss } from './modes/bloc-boss.mjs';

const LEADER_ALIASES = {
  // Kanto leaders & badges
  brock: 'pierre',
  boulder: 'roche',
  misty: 'ondine',
  cascade: 'cascade',
  surge: 'major bob',
  'lt surge': 'major bob',
  thunder: 'foudre',
  erika: 'erika',
  rainbow: 'prisme',
  koga: 'koga',
  soul: 'ame',
  sabrina: 'morgane',
  marsh: 'marais',
  blaine: 'auguste',
  volcano: 'volcan',
  giovanni: 'giovanni',
  earth: 'terre',
  lorelei: 'olga',
  bruno: 'aldo',
  agatha: 'agatha',
  lance: 'peter',
  blue: 'blue',
  // Johto leaders & badges
  falkner: 'albert',
  zephyr: 'zephyr',
  bugsy: 'hector',
  hive: 'essaim',
  whitney: 'blanche',
  plain: 'plaine',
  morty: 'mortimer',
  fog: 'brume',
  chuck: 'chuck',
  storm: 'choc',
  jasmine: 'jasmine',
  mineral: 'mineral',
  pryce: 'fredo',
  glacier: 'glacier',
  clair: 'sandra',
  rising: 'lever',
  // Hoenn leaders & badges
  roxanne: 'roxanne',
  stone: 'roche hoenn',
  brawly: 'bastien',
  knuckle: 'poing',
  wattson: 'voltere',
  dynamo: 'dynamo',
  flannery: 'adriane',
  heat: 'chaleur',
  norman: 'norman',
  balance: 'balance',
  winona: 'alizee',
  feather: 'plume',
  'tate and liza': 'levy et tatia',
  mind: 'esprit',
  juan: 'juan',
  rain: 'pluie',
  steven: 'pierre rochard',
  // Sinnoh leaders & badges
  roark: 'pierrick',
  coal: 'charbon',
  gardenia: 'flo',
  forest: 'foret',
  fantina: 'kimera',
  relic: 'fantome',
  maylene: 'melina',
  cobble: 'pave',
  'crasher wake': 'lovis',
  wake: 'lovis',
  fen: 'palustre',
  byron: 'charles',
  mine: 'mine',
  candice: 'gladys',
  icicle: 'glacon',
  volkner: 'tanguy',
  beacon: 'phare',
  cynthia: 'cynthia',
};

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function listBosses(mode, gameData) {
  const b = gameData.bosses;
  switch (mode) {
    case 'gym':
      return b.gyms.map((g) => ({
        id: g.id,
        name: g.name,
        leader: g.leader,
        badge: g.badge,
        region: g.region,
        type: g.type,
        levelCap: g.levelCap,
        teamSize: g.team.length,
      }));
    case 'league':
      return b.leagues.map((l) => ({
        id: l.id,
        name: l.name,
        region: l.region,
        levelCap: l.levelCap,
        stages: l.stages.length,
      }));
    case 'legend':
    case 'elite':
    case 'chroma':
      return b.legendZones.map((z) => ({
        id: z.id,
        name: z.name,
        region: z.region,
        zone: z.zone,
        weather: z.weather,
        hasChroma: !!z.chroma,
      }));
    case 'mega':
      return b.megaRaids.map((m) => ({
        id: m.id,
        name: m.name,
        kind: m.kind,
        region: m.region,
        weather: m.weather,
        gemKey: m.gemKey || null,
      }));
    case 'bloc':
      return b.bloc.bosses.map((x) => ({
        id: x.id,
        name: x.name,
        types: x.types,
        hasAoe: x.hasAoe,
      }));
    case 'world':
      return [{ id: b.world.id, name: b.world.name, capPower: b.world.capPower }];
    default:
      return [];
  }
}

export function resolveBoss(mode, query, gameData) {
  if (mode === 'world') return gameData.bosses.world;

  const qRaw = String(query || '').trim();
  const qNorm = normText(qRaw).replace(/\b(badge|gym|leader|boss)\b/g, '').replace(/\s+/g, ' ').trim() || normText(qRaw);
  const aliasNorm = LEADER_ALIASES[qNorm] || qNorm;
  const qNum = /^\d+$/.test(qRaw) ? Number(qRaw) : null;

  const findMatch = (list, fieldsFn) => {
    if (qNum !== null) {
      const exactId = list.find((item) => item.id === qNum || item.baseId === qNum);
      if (exactId) return exactId;
    }
    // Exact normalized match first
    for (const item of list) {
      const vals = fieldsFn(item).map(normText);
      if (vals.some((v) => v === qNorm || v === aliasNorm)) return item;
    }
    // Partial substring match
    for (const item of list) {
      const vals = fieldsFn(item).map(normText);
      if (vals.some((v) => v.includes(qNorm) || v.includes(aliasNorm))) return item;
    }
    return null;
  };

  const b = gameData.bosses;
  if (mode === 'gym') {
    return findMatch(b.gyms, (g) => [g.id, g.name, g.leader, g.badge, g.chapterName, `${g.region} ${g.leader}`]);
  }
  if (mode === 'league') {
    return findMatch(b.leagues, (l) => [l.id, l.region, l.name]);
  }
  if (mode === 'legend' || mode === 'elite' || mode === 'chroma') {
    return findMatch(b.legendZones, (z) => [z.name, z.zone, String(z.id)]);
  }
  if (mode === 'mega') {
    return findMatch(b.megaRaids, (m) => [m.name, m.gemKey || '', m.chapter || '', m.zone || '', String(m.id)]);
  }
  if (mode === 'bloc') {
    return findMatch(b.bloc.bosses, (x) => [x.name, String(x.id)]);
  }
  return null;
}

/**
 * Builds a Combat Engine encounter object for Gym, League, Legend, Elite, Chroma, or Mega Raid.
 */
export function buildEncounter(mode, boss, gameData, { tier = 1, autoSwitch = true, shinyFoe = false } = {}) {
  const cfg = gameData.config;

  if (mode === 'gym') {
    const teamMult =
      cfg.gymHpMult *
      boss.power *
      Math.max(1, cfg.teamSize / Math.max(1, boss.team.length)) ** cfg.gymTeamExp;
    const stages = [];
    // Real game runs 1-3 Gym Trainers inside the gym before the Leader with NO heal in between
    if (boss.gymTrainers?.levels?.length) {
      const trainerDmg = (cfg.enemyDamage?.trainer ?? 0.9) * (boss.gymTrainers.damage ?? 0.8);
      const poolIds = boss.team.map((e) => e.id);
      boss.gymTrainers.levels.forEach((lv, i) => {
        const pick1 = poolIds[i % poolIds.length];
        const pick2 = poolIds[(i + 1) % poolIds.length];
        stages.push({
          name: `Gym Trainer ${i + 1}`,
          enemies: [
            { id: pick1, level: lv, rank: 0, shiny: false, hpScale: 1, dmgScale: trainerDmg, resist: 1 },
            { id: pick2, level: lv, rank: 0, shiny: false, hpScale: 1, dmgScale: trainerDmg, resist: 1 },
          ],
        });
      });
    }
    stages.push({
      name: boss.name,
      enemies: boss.team.map((e) => ({
        id: e.id,
        level: e.level,
        rank: 0,
        shiny: false,
        hpScale: teamMult,
        dmgScale: cfg.gymDamage * boss.power,
        resist: 1,
      })),
    });
    return {
      kind: 'gym',
      title: `${boss.name} (${boss.region.toUpperCase()} Gym)`,
      levelCap: boss.levelCap,
      tier: 0,
      weather: null,
      autoSwitch,
      stages,
    };
  }

  if (mode === 'league') {
    return {
      kind: 'league',
      title: `${boss.name} (${boss.stages.length} Battles)`,
      levelCap: boss.levelCap,
      tier: 0,
      weather: null,
      autoSwitch,
      stages: boss.stages.map((st) => {
        const teamMult =
          cfg.gymHpMult *
          st.power *
          Math.max(1, cfg.teamSize / Math.max(1, st.team.length)) ** cfg.gymTeamExp;
        return {
          name: st.leader,
          enemies: st.team.map((e) => ({
            id: e.id,
            level: e.level,
            rank: 0,
            shiny: false,
            hpScale: teamMult,
            dmgScale: cfg.gymDamage * st.power,
            resist: 1,
          })),
        };
      }),
    };
  }

  if (mode === 'legend') {
    return {
      kind: 'legend',
      title: `${boss.name} (Legendary Capture)`,
      levelCap: 100,
      tier: 0,
      weather: boss.weather,
      autoSwitch,
      stages: [
        {
          name: boss.name,
          enemies: [
            {
              id: boss.id,
              level: boss.level,
              rank: 0,
              shiny: false,
              hpScale: boss.capture.hp,
              dmgScale: boss.capture.power,
              resist: 1,
              burstMove: boss.burst,
            },
          ],
        },
      ],
    };
  }

  if (mode === 'elite') {
    const t = Math.max(1, Math.min(5, Number(tier || 1)));
    const spec = boss.elite[t] || boss.elite[1];
    return {
      kind: 'elite',
      title: `${boss.name} (Elite Tier ${t})`,
      levelCap: 100,
      tier: t,
      weather: boss.weather,
      autoSwitch,
      stages: [
        {
          name: `${boss.name} Elite ${t}`,
          enemies: [
            {
              id: boss.id,
              level: boss.level,
              rank: t,
              shiny: false,
              hpScale: spec.hp,
              dmgScale: spec.power,
              resist: spec.resist,
              burstMove: boss.burst,
            },
          ],
        },
      ],
    };
  }

  if (mode === 'chroma') {
    const spec = boss.chroma || boss.elite[5];
    return {
      kind: 'chroma',
      title: `${boss.name} (Shiny / Chroma)`,
      levelCap: 100,
      tier: 5,
      weather: boss.weather,
      autoSwitch,
      stages: [
        {
          name: `Shiny ${boss.name}`,
          enemies: [
            {
              id: boss.id,
              level: boss.level,
              rank: 5,
              shiny: true,
              hpScale: spec.hp,
              dmgScale: spec.power,
              resist: boss.elite[5]?.resist ?? 0.6,
              burstMove: boss.burst,
            },
          ],
        },
      ],
    };
  }

  if (mode === 'mega') {
    const isChapter = boss.kind === 'chapter-mega';
    return {
      kind: 'mega',
      title: `${boss.name} (${isChapter ? 'Chapter Mega Raid' : 'Legendary Mega Raid'})`,
      levelCap: 100,
      tier: isChapter ? 0 : 1,
      weather: boss.weather,
      autoSwitch,
      stages: [
        {
          name: boss.name,
          enemies: [
            {
              id: boss.id,
              level: boss.level,
              rank: isChapter ? 0 : 1,
              shiny: !!shinyFoe,
              hpScale: boss.hp,
              dmgScale: boss.power,
              resist: 1,
              burstMove: boss.burst || null,
            },
          ],
        },
      ],
    };
  }

  throw new Error(`Unsupported combat encounter mode: ${mode}`);
}

/**
 * Heuristic individual score of a candidate Pokémon against an encounter's enemies.
 */
function scoreCandidateAgainstEncounter(mon, encounter, gameData) {
  const ally = buildCombatUnit(mon, gameData, { tier: encounter.tier || 0, enemy: false });
  const env = { weatherMap: {}, night: false };
  let totalScore = 0;
  let enemyCount = 0;

  for (const stage of encounter.stages) {
    for (const foeSpec of stage.enemies) {
      const foe = buildCombatUnit(foeSpec, gameData, {
        tier: foeSpec.rank || 0,
        enemy: true,
        hpScale: foeSpec.hpScale ?? 1,
        dmgScale: foeSpec.dmgScale ?? 1,
        resist: foeSpec.resist ?? 1,
        burstMove: foeSpec.burstMove || null,
      });
      const off = evaluateMatchupMoves(ally, foe, gameData, env).best;
      const def = evaluateMatchupMoves(foe, ally, gameData, env).best;
      const ttk = foe.maxHp / Math.max(1, off.rawExpected * off.acc);
      const ttd = ally.maxHp / Math.max(1, def.rawExpected * def.acc);
      // Higher survival-to-kill ratio + raw DPS contribution
      const ratio = ttd / Math.max(0.2, ttk);
      const dmgShare = Math.min(1.5, (ttd * off.rawExpected * off.acc) / Math.max(1, foe.maxHp));
      totalScore += ratio * 40 + dmgShare * 60;
      enemyCount++;
    }
  }
  return totalScore / Math.max(1, enemyCount);
}

function teamMetric(sim) {
  // Primary: winRate; secondary: damage%, stages cleared, fewer turns, more survivors
  return (
    sim.winRate * 10000 +
    sim.avgStagesCleared * 500 +
    sim.avgDamagePct * 20 +
    sim.avgSurvivors * 5 -
    sim.avgTurns * 0.5
  );
}

function validTeamConstraint(team) {
  const bases = new Set();
  let megas = 0;
  for (const m of team) {
    const b = m.baseId ?? m.id;
    if (bases.has(b)) return false;
    bases.add(b);
    if (m.mega) megas++;
    if (megas > 1) return false;
  }
  return true;
}

/**
 * Analyzes whether banning specific moves on any member of the recommended team
 * improves win rate or reduces clear turns.
 */
function analyzeMoveBans(team, baseSim, encounter, gameData, runs = 80) {
  const suggestions = [];
  for (let slotIdx = 0; slotIdx < team.length; slotIdx++) {
    const mon = team[slotIdx];
    const usable = getUsableMoves(mon, gameData);
    const dmgMoves = usable.filter((m) => m.power > 0);
    if (usable.length <= 1 || dmgMoves.length <= 1) continue;

    // Identify weak / low-accuracy / redundant moves worth testing for bans
    const primaryFoe = encounter.stages[encounter.stages.length - 1].enemies[0];
    const foeUnit = buildCombatUnit(primaryFoe, gameData, {
      tier: primaryFoe.rank || 0,
      enemy: true,
      hpScale: primaryFoe.hpScale ?? 1,
      dmgScale: primaryFoe.dmgScale ?? 1,
      resist: primaryFoe.resist ?? 1,
    });
    const allyUnit = buildCombatUnit(mon, gameData, { tier: encounter.tier || 0, enemy: false });
    const evals = evaluateMatchupMoves(allyUnit, foeUnit, gameData, {});
    const bestScore = evals.best.score;

    const banCandidates = [];
    for (const opt of evals.dmgOptions.slice(1)) {
      if (opt.score < bestScore * 0.72 || opt.acc < 0.85) {
        banCandidates.push(opt.move.key);
      }
    }
    for (const stMv of evals.statusOptions) {
      banCandidates.push(stMv.key);
    }

    if (!banCandidates.length) continue;

    // Test banning these suboptimal moves together
    const testSim = simulateEncounter(team, encounter, gameData, {
      runs,
      seed: 101,
      extraBansBySlot: { [slotIdx]: banCandidates },
    });

    const wrGain = Number((testSim.winRate - baseSim.winRate).toFixed(1));
    const dmgGain = Number((testSim.avgDamagePct - baseSim.avgDamagePct).toFixed(1));
    const turnGain = Number((baseSim.avgTurns - testSim.avgTurns).toFixed(1));

    if (wrGain >= 1.5 || (baseSim.winRate < 100 && dmgGain >= 2.0) || (baseSim.winRate >= 90 && turnGain >= 1.5)) {
      suggestions.push({
        slot: slotIdx + 1,
        pokemon: mon.name,
        pokemonId: mon.id,
        banMoves: banCandidates.map((k) => ({ key: k, name: gameData.moves[k]?.name || k })),
        keepBestMove: evals.best.move.name,
        winRateDelta: wrGain,
        damagePctDelta: dmgGain,
        turnsSaved: turnGain,
        newWinRate: testSim.winRate,
      });
    }
  }
  return suggestions;
}

/**
 * If win rate < 95%, evaluates realistic single-mon upgrades (level to cap, +1 Rank)
 * to recommend the highest-impact training step next.
 */
function analyzeNextUpgrades(team, baseSim, encounter, gameData, runs = 60) {
  if (baseSim.winRate >= 95) return [];
  const cap = encounter.levelCap || 100;
  const upgrades = [];

  for (let i = 0; i < Math.min(4, team.length); i++) {
    const mon = team[i];

    // Option 1: Level up to cap
    if (mon.level < cap) {
      const upgradedTeam = team.map((m, idx) => (idx === i ? { ...m, level: cap } : m));
      const sim = simulateEncounter(upgradedTeam, encounter, gameData, { runs, seed: 202 });
      const delta = Number((sim.winRate - baseSim.winRate).toFixed(1));
      const dmgDelta = Number((sim.avgDamagePct - baseSim.avgDamagePct).toFixed(1));
      if (delta > 0 || dmgDelta >= 2) {
        upgrades.push({
          pokemon: mon.name,
          action: `Level up Lv.${mon.level} -> Lv.${cap}`,
          newWinRate: sim.winRate,
          winRateDelta: delta,
          damagePctDelta: dmgDelta,
        });
      }
    }

    // Option 2: +1 Rank (up to R5)
    if (mon.rank < 5 && mon.level >= Math.min(80, cap)) {
      const nextRank = mon.rank + 1;
      const upgradedTeam = team.map((m, idx) => (idx === i ? { ...m, rank: nextRank } : m));
      const sim = simulateEncounter(upgradedTeam, encounter, gameData, { runs, seed: 202 });
      const delta = Number((sim.winRate - baseSim.winRate).toFixed(1));
      const dmgDelta = Number((sim.avgDamagePct - baseSim.avgDamagePct).toFixed(1));
      if (delta > 0 || dmgDelta >= 2) {
        upgrades.push({
          pokemon: mon.name,
          action: `Rank up R${mon.rank} -> R${nextRank}`,
          newWinRate: sim.winRate,
          winRateDelta: delta,
          damagePctDelta: dmgDelta,
        });
      }
    }
  }

  upgrades.sort((a, b) => b.winRateDelta - a.winRateDelta || b.damagePctDelta - a.damagePctDelta);
  return upgrades.slice(0, 3);
}

/**
 * Main entry point: recommends the optimal team for any supported PokéCatch Online boss mode.
 */
export function recommendTeam(
  box,
  {
    mode,
    bossQuery,
    tier = 1,
    runs = 120,
    catchUpBoost = 1,
    includeDaycare = false,
    analyzeBans = true,
    analyzeUpgrades = true,
    shinyFoe = false,
  },
  gameData
) {
  if (mode === 'world') {
    return optimizeWorldBoss(box, gameData, { catchUpBoost, includeDaycare });
  }

  const boss = resolveBoss(mode, bossQuery, gameData);
  if (!boss) {
    throw new Error(`Could not find boss "${bossQuery}" in mode "${mode}".`);
  }

  if (mode === 'bloc') {
    return optimizeBlocBoss(box, boss, gameData, {
      runs: Math.min(40, Math.max(15, Math.floor(runs / 4))),
      includeDaycare,
    });
  }

  const encounter = buildEncounter(mode, boss, gameData, {
    tier,
    autoSwitch: box.autoSwitch !== false,
    shinyFoe,
  });

  const eligible = getEligibleBoxMons(box, gameData, {
    levelCap: encounter.levelCap,
    includeDaycare,
    includeUnderground: true,
    expandMegas: true,
  });

  if (!eligible.length) {
    throw new Error(
      `No eligible Pokémon found in your box (level cap: Lv.${encounter.levelCap}).`
    );
  }

  // Stage 1: Score every eligible candidate & shortlist top 22 (deduped by exact form/rank/level)
  const rankedCandidates = eligible
    .map((m) => ({
      mon: m,
      score: scoreCandidateAgainstEncounter(m, encounter, gameData),
    }))
    .sort((a, b) => b.score - a.score);

  const shortlist = [];
  const seenForm = new Set();
  for (const item of rankedCandidates) {
    const key = `${item.mon.id}:${item.mon.shiny}:${item.mon.rank}:${item.mon.level}`;
    if (seenForm.has(key)) continue;
    seenForm.add(key);
    shortlist.push(item.mon);
    if (shortlist.length >= 24) break;
  }

  // Seed team: top 6 unique species, max 1 Mega
  const teamSize = Math.min(gameData.config.teamSize || 6, shortlist.length);
  const bestTeam = [];
  const usedBase = new Set();
  let hasMega = false;
  for (const cand of shortlist) {
    if (bestTeam.length >= teamSize) break;
    const base = cand.baseId ?? cand.id;
    if (usedBase.has(base)) continue;
    if (cand.mega && hasMega) continue;
    usedBase.add(base);
    if (cand.mega) hasMega = true;
    bestTeam.push(cand);
  }

  // Stage 2: Simulation-guided hill-climbing swaps (fast searchRuns)
  const searchRuns = Math.min(40, Math.max(20, Math.floor(runs / 3)));
  let bestSim = simulateEncounter(bestTeam, encounter, gameData, { runs: searchRuns, seed: 42 });
  let bestMetric = teamMetric(bestSim);

  const pool = shortlist.slice(0, 18);
  let improved = true;
  let pass = 0;
  while (improved && pass < 2) {
    improved = false;
    pass++;
    for (let slot = 0; slot < bestTeam.length; slot++) {
      for (const cand of pool) {
        if (bestTeam.some((m) => m.id === cand.id && m.boxIndex === cand.boxIndex)) continue;
        const trial = bestTeam.map((m, idx) => (idx === slot ? cand : m));
        if (!validTeamConstraint(trial)) continue;
        const sim = simulateEncounter(trial, encounter, gameData, { runs: searchRuns, seed: 42 });
        const metric = teamMetric(sim);
        if (metric > bestMetric + 1) {
          bestTeam[slot] = cand;
          bestSim = sim;
          bestMetric = metric;
          improved = true;
        }
      }
    }
  }

  // Optimize lead slot (slot 0) among the final team
  if (bestTeam.length > 1) {
    for (let i = 1; i < bestTeam.length; i++) {
      const trial = [bestTeam[i], ...bestTeam.filter((_, idx) => idx !== i)];
      const sim = simulateEncounter(trial, encounter, gameData, { runs: searchRuns, seed: 42 });
      const metric = teamMetric(sim);
      if (metric > bestMetric + 5) {
        bestTeam.splice(0, bestTeam.length, ...trial);
        bestSim = sim;
        bestMetric = metric;
      }
    }
  }

  // Final high-precision verification run
  const finalSim = simulateEncounter(bestTeam, encounter, gameData, { runs, seed: 101 });

  // Stage 3: Move Ban Analysis
  const moveBanAdvice = analyzeBans
    ? analyzeMoveBans(bestTeam, finalSim, encounter, gameData, Math.min(80, runs))
    : [];

  // Stage 4: Next Best Upgrade Analysis
  const upgradeAdvice = analyzeUpgrades
    ? analyzeNextUpgrades(bestTeam, finalSim, encounter, gameData, Math.min(60, runs))
    : [];

  // Enrich team details with best move against primary foe
  const finalStage = encounter.stages[encounter.stages.length - 1];
  const anchorFoe = buildCombatUnit(finalStage.enemies[0], gameData, {
    tier: finalStage.enemies[0].rank || 0,
    enemy: true,
    hpScale: finalStage.enemies[0].hpScale ?? 1,
    dmgScale: finalStage.enemies[0].dmgScale ?? 1,
    resist: finalStage.enemies[0].resist ?? 1,
  });

  const teamDetails = bestTeam.map((m, idx) => {
    const unit = buildCombatUnit(m, gameData, { tier: encounter.tier || 0, enemy: false });
    const match = evaluateMatchupMoves(unit, anchorFoe, gameData, {});
    return {
      slot: idx + 1,
      id: m.id,
      name: m.name,
      level: m.level,
      rank: m.rank,
      shiny: m.shiny,
      mega: !!m.mega,
      megaStoneName: m.megaStoneName || null,
      types: m.types,
      source: m.source,
      currentBans: m.ban || [],
      keyMove: match.best.move.name,
      effectiveness: match.best.eff,
      stats: unit.stats,
    };
  });

  return {
    mode,
    boss: {
      id: boss.id,
      title: encounter.title,
      levelCap: encounter.levelCap,
      weather: encounter.weather,
      tier: encounter.tier,
      stages: encounter.stages.map((st) => ({
        name: st.name,
        enemies: st.enemies.map((e) => ({
          id: e.id,
          name: gameData.pokemon[e.id]?.name || `#${e.id}`,
          types: gameData.pokemon[e.id]?.types || [],
          level: e.level,
          rank: e.rank,
        })),
      })),
    },
    simulation: finalSim,
    team: teamDetails,
    moveBanAdvice,
    upgradeAdvice,
  };
}
