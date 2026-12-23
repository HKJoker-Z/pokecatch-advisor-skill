/**
 * Fast, seeded Monte Carlo auto-battle combat engine mirroring PokéCatch Online mechanics:
 * - Physical/Special split, STAB, type chart, weather & night modifiers
 * - Level-scaled HP, Gym/League/Elite/Mega Raid/Legend Zone multipliers
 * - Move AI scoring & Move Ban filtering, multi-hit moves, crits, basic status effects
 * - Multi-trainer gauntlet persistence (Gyms & 5-stage Regional Leagues)
 */

import { computeStats, getUsableMoves, typeEffectiveness } from './stats.mjs';

const STRUGGLE = {
  key: 'struggle',
  name: 'Struggle',
  type: 'normal',
  power: 50,
  effectivePower: 50,
  hits: 1,
  acc: 100,
  cat: 'phys',
  typeless: true,
};

export function createRng(seed = 1337) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getWeatherBoostMap(weather, gameData) {
  const b = gameData.config?.weatherBoost ?? 1.2;
  switch (weather) {
    case 'rain':
      return { water: b, fire: 0.85 };
    case 'sun':
      return { fire: b, water: 0.85, grass: 1.1 };
    case 'storm':
      return { electric: b, water: 1.1 };
    case 'snow':
      return { ice: b };
    case 'sand':
      return { rock: b, ground: 1.1, steel: 1.1 };
    default:
      return {};
  }
}

export function buildCombatUnit(
  mon,
  gameData,
  { tier = 0, enemy = false, hpScale = 1, dmgScale = 1, resist = 1, extraBans = [], burstMove = null } = {}
) {
  const species = gameData.pokemon[mon.id];
  const cfg = gameData.config || {};
  const stats = computeStats(mon, gameData, { tier, enemy, statMult: mon.statMult ?? 1 });
  const level = Math.max(1, Math.min(100, Number(mon.level || 1)));

  const hpFactor = Math.min(cfg.hpLevelMax ?? 2.5, 1 + ((cfg.hpLevelScale ?? 1.5) * level) / 100);
  const maxHp = Math.max(
    1,
    Math.floor(stats.hp * hpFactor * (cfg.hpBoost ?? 1.1) * hpScale)
  );

  let moves = getUsableMoves(mon, gameData, { extraBans });
  if (burstMove && gameData.moves[burstMove] && !moves.some((m) => m.key === burstMove)) {
    moves = [...moves, gameData.moves[burstMove]];
  }
  if (!moves.some((m) => m.power > 0)) {
    moves = [...moves, STRUGGLE];
  }

  return {
    id: mon.id,
    name: species?.name || `#${mon.id}`,
    level,
    rank: Number(mon.rank || 0),
    shiny: !!mon.shiny,
    types: species?.types || ['normal'],
    stats,
    maxHp,
    hp: maxHp,
    enemy,
    dmgScale,
    resist,
    moves,
    status: null,
    statusTurns: 0,
    isDitto: mon.id === 132,
  };
}

/**
 * Evaluates best damaging move and candidate moves for attacker vs defender.
 */
export function evaluateMatchupMoves(attacker, defender, gameData, env = {}) {
  const cfg = gameData.config || {};
  const weatherMap = env.weatherMap || {};
  const nightMap = env.night ? cfg.nightDamage || { ghost: 1.1, dark: 1.1 } : {};

  let effAttacker = attacker;
  if (attacker.isDitto && defender.id !== 132) {
    const targetSpecies = gameData.pokemon[defender.id];
    if (targetSpecies) {
      effAttacker = {
        ...attacker,
        types: targetSpecies.types,
        moves: getUsableMoves({ id: defender.id, level: attacker.level, ban: [] }, gameData),
      };
    }
  }

  const base = ((2 * effAttacker.level) / 5 + 2) / 50;
  const levelMult = (cfg.levelGap ?? 1.06) ** (effAttacker.level - defender.level);

  const dmgOptions = [];
  const statusOptions = [];

  const atkBurn = effAttacker.status === 'burn' ? 0.75 : 1;
  const spaPoison = effAttacker.status === 'poison' ? 0.75 : 1;
  const defSleep = defender.status === 'sleep' ? 0.75 : 1;
  const spdFreeze = defender.status === 'freeze' ? 0.75 : 1;

  for (const move of effAttacker.moves) {
    const eff = move.typeless ? 1 : typeEffectiveness(move.type, defender.types, gameData);
    if (eff === 0) continue;
    if (!move.power || move.power <= 0) {
      if (move.status) statusOptions.push(move);
      continue;
    }
    const stab = !move.typeless && effAttacker.types.includes(move.type) ? 1.5 : 1;
    const weatherMult = move.typeless ? 1 : weatherMap[move.type] ?? 1;
    const nightMult = move.typeless ? 1 : nightMap[move.type] ?? 1;
    const boost = eff * stab * weatherMult * nightMult;
    const isPhys = move.cat === 'phys';
    const atkStat = isPhys ? effAttacker.stats.atk * atkBurn : effAttacker.stats.spa * spaPoison;
    const defStat = isPhys ? defender.stats.def * defSleep : defender.stats.spd * spdFreeze;
    const slope = base * (atkStat / Math.max(1, defStat));
    const power = move.effectivePower || move.power;
    const acc = Math.min(1, Math.max(0.1, (move.acc || 100) / 100));
    const score = (slope * power + 2) * boost * acc;
    const rawExpected = (slope * power + 2) * boost * levelMult * effAttacker.dmgScale * defender.resist;
    dmgOptions.push({
      move,
      eff,
      stab,
      acc,
      score,
      rawExpected,
    });
  }

  if (!dmgOptions.length) {
    const slope = base * (effAttacker.stats.atk / Math.max(1, defender.stats.def));
    const rawExpected = (slope * 50 + 2) * levelMult * effAttacker.dmgScale * defender.resist;
    dmgOptions.push({ move: STRUGGLE, eff: 1, stab: 1, acc: 1, score: rawExpected, rawExpected });
  }

  dmgOptions.sort((a, b) => b.score - a.score);
  return { best: dmgOptions[0], dmgOptions, statusOptions };
}

function pickAutoMove(attacker, defender, gameData, env, rng) {
  const { best, dmgOptions, statusOptions } = evaluateMatchupMoves(attacker, defender, gameData, env);
  // PokéCatch AI mostly picks its top-scoring moves, with minor variance across top moves
  // (which is why banning suboptimal moves improves consistency!)
  if (statusOptions.length && !defender.status && rng() < 0.14) {
    return { kind: 'status', move: statusOptions[Math.floor(rng() * statusOptions.length)] };
  }
  if (dmgOptions.length === 1) return { kind: 'dmg', opt: best };
  // Weight top 3 moves by score^2 so weak unbanned moves occasionally get picked
  const pool = dmgOptions.slice(0, Math.min(4, dmgOptions.length));
  const weights = pool.map((o) => Math.max(1, o.score) ** 2.4);
  const sum = weights.reduce((a, b) => a + b, 0);
  let r = rng() * sum;
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r <= 0) return { kind: 'dmg', opt: pool[i] };
  }
  return { kind: 'dmg', opt: best };
}

function executeTurnAction(attacker, defender, gameData, env, rng, isBossTarget) {
  if (attacker.hp <= 0 || defender.hp <= 0) return 0;

  // Paralysis / Sleep / Freeze interruption
  if (attacker.status === 'sleep' || attacker.status === 'freeze') {
    attacker.statusTurns--;
    if (attacker.statusTurns <= 0) attacker.status = null;
    else return 0;
  } else if (attacker.status === 'paralysis') {
    attacker.statusTurns--;
    if (attacker.statusTurns <= 0) attacker.status = null;
    if (rng() < (isBossTarget ? 0.2 : 0.25)) return 0;
  }

  const pick = pickAutoMove(attacker, defender, gameData, env, rng);
  if (pick.kind === 'status') {
    const acc = Math.min(1, (pick.move.acc || 85) / 100);
    if (rng() <= acc && !defender.status) {
      const st = pick.move.status;
      if (['burn', 'poison', 'sleep', 'freeze', 'paralysis'].includes(st)) {
        defender.status = st;
        defender.statusTurns = st === 'sleep' || st === 'freeze' ? 2 : 3;
      }
    }
    return 0;
  }

  const { opt } = pick;
  if (rng() > opt.acc) return 0;

  const roll = 0.85 + rng() * 0.15;
  const crit = rng() < 0.0625 ? gameData.config?.critMult ?? 1.5 : 1;
  const dmg = Math.max(1, Math.floor(opt.rawExpected * roll * crit));
  defender.hp = Math.max(0, defender.hp - dmg);

  // Secondary status chance on damaging moves
  if (opt.move.status && !defender.status && rng() < (opt.move.statusChance || 0.15)) {
    const st = opt.move.status;
    if (['burn', 'poison', 'sleep', 'freeze', 'paralysis'].includes(st)) {
      defender.status = st;
      defender.statusTurns = st === 'sleep' || st === 'freeze' ? 2 : 3;
    }
  }

  return dmg;
}

function applyEndOfTurnDot(unit, isBoss) {
  if (unit.hp <= 0) return;
  if (unit.status === 'burn' || unit.status === 'poison') {
    const frac = isBoss ? 0.03 : 0.0625;
    unit.hp = Math.max(0, unit.hp - Math.max(1, Math.floor(unit.maxHp * frac)));
    unit.statusTurns--;
    if (unit.statusTurns <= 0) unit.status = null;
  }
}

function pickBestSwitchIndex(allies, currentIdx, defender, gameData, env) {
  let bestIdx = currentIdx;
  let bestScore = -1;
  for (let i = 0; i < allies.length; i++) {
    if (allies[i].hp <= 0) continue;
    const off = evaluateMatchupMoves(allies[i], defender, gameData, env).best;
    const def = evaluateMatchupMoves(defender, allies[i], gameData, env).best;
    const turnsToKill = defender.hp / Math.max(1, off.rawExpected * off.acc);
    const turnsToDie = allies[i].hp / Math.max(1, def.rawExpected * def.acc);
    const score = turnsToDie / Math.max(0.25, turnsToKill);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Simulates a single battle or multi-stage gauntlet (Gym, League, Legend, Elite, Mega Raid).
 *
 * encounter = {
 *   kind: 'gym' | 'league' | 'legend' | 'elite' | 'chroma' | 'mega',
 *   tier: 0..5,
 *   weather: string | null,
 *   night: boolean,
 *   autoSwitch: boolean,
 *   stages: [
 *     {
 *       name: string,
 *       enemies: [{ id, level, rank, shiny, hpScale, dmgScale, resist, burstMove }]
 *     }
 *   ]
 * }
 */
export function simulateEncounter(teamMons, encounter, gameData, { runs = 100, seed = 42, extraBansBySlot = {} } = {}) {
  const rng = createRng(seed);
  const env = {
    weatherMap: getWeatherBoostMap(encounter.weather, gameData),
    night: !!encounter.night,
  };
  const isBoss = ['legend', 'elite', 'chroma', 'mega'].includes(encounter.kind);
  const tier = encounter.tier || 0;

  let wins = 0;
  let totalTurns = 0;
  let totalSurvivors = 0;
  let totalBossDmgPct = 0;
  let stagesClearedSum = 0;

  for (let r = 0; r < runs; r++) {
    const allies = teamMons.map((m, idx) =>
      buildCombatUnit(m, gameData, {
        tier,
        enemy: false,
        hpScale: 1,
        dmgScale: 1,
        resist: 1,
        extraBans: extraBansBySlot[idx] || [],
      })
    );

    let activeIdx = 0;
    let wonAll = true;
    let runTurns = 0;
    let stagesCleared = 0;
    let lastStageEnemyHp = 0;
    let lastStageEnemyMaxHp = 1;

    for (const stage of encounter.stages) {
      const foes = stage.enemies.map((e) =>
        buildCombatUnit(e, gameData, {
          tier: e.rank || 0,
          enemy: true,
          hpScale: e.hpScale ?? 1,
          dmgScale: e.dmgScale ?? 1,
          resist: e.resist ?? 1,
          burstMove: e.burstMove || null,
        })
      );
      lastStageEnemyMaxHp = foes.reduce((s, f) => s + f.maxHp, 0);

      let foeIdx = 0;
      while (foeIdx < foes.length && allies.some((a) => a.hp > 0) && runTurns < 400) {
        const foe = foes[foeIdx];
        if (allies[activeIdx].hp <= 0) {
          activeIdx = encounter.autoSwitch
            ? pickBestSwitchIndex(allies, activeIdx, foe, gameData, env)
            : allies.findIndex((a) => a.hp > 0);
          if (activeIdx < 0) break;
        } else if (encounter.autoSwitch && runTurns > 0 && runTurns % 3 === 0) {
          // Occasional auto-switch when severely disadvantaged
          const curOff = evaluateMatchupMoves(allies[activeIdx], foe, gameData, env).best;
          if (curOff.eff < 1) {
            const better = pickBestSwitchIndex(allies, activeIdx, foe, gameData, env);
            if (better !== activeIdx) activeIdx = better;
          }
        }

        const ally = allies[activeIdx];
        runTurns++;

        const allyFirst =
          ally.stats.spe > foe.stats.spe ||
          (ally.stats.spe === foe.stats.spe && rng() < 0.5);

        if (allyFirst) {
          executeTurnAction(ally, foe, gameData, env, rng, isBoss);
          if (foe.hp > 0) executeTurnAction(foe, ally, gameData, env, rng, false);
        } else {
          executeTurnAction(foe, ally, gameData, env, rng, false);
          if (ally.hp > 0) executeTurnAction(ally, foe, gameData, env, rng, isBoss);
        }

        applyEndOfTurnDot(ally, false);
        applyEndOfTurnDot(foe, isBoss);

        if (foe.hp <= 0) foeIdx++;
      }

      lastStageEnemyHp = foes.reduce((s, f) => s + f.hp, 0);

      if (foeIdx < foes.length) {
        wonAll = false;
        break;
      }
      stagesCleared++;
    }

    if (wonAll) {
      wins++;
      totalSurvivors += allies.filter((a) => a.hp > 0).length;
      totalBossDmgPct += 100;
    } else {
      const stagePct = ((lastStageEnemyMaxHp - lastStageEnemyHp) / Math.max(1, lastStageEnemyMaxHp)) * 100;
      totalBossDmgPct += stagePct;
    }
    totalTurns += runTurns;
    stagesClearedSum += stagesCleared;
  }

  return {
    wins,
    runs,
    winRate: Number(((wins / runs) * 100).toFixed(1)),
    avgTurns: Number((totalTurns / runs).toFixed(1)),
    avgSurvivors: Number((totalSurvivors / Math.max(1, wins)).toFixed(2)),
    avgStagesCleared: Number((stagesClearedSum / runs).toFixed(2)),
    totalStages: encounter.stages.length,
    avgDamagePct: Number((totalBossDmgPct / runs).toFixed(1)),
  };
}
