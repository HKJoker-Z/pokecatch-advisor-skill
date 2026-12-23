/**
 * PokéCatch Online stat formulas, type effectiveness, move eligibility,
 * taste multipliers, and Mega Evolution candidate helpers.
 */

export const STAT_KEYS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
export const TASTE_KEYS = ['atk', 'def', 'spa', 'spd', 'spe'];

/**
 * Exact PokéCatch Online Pokéblock taste multiplier for a stat key.
 */
export function computeTasteMultiplier(mon, statKey, gameData) {
  if (!TASTE_KEYS.includes(statKey)) return 1;
  const cfg = gameData.config?.tastes || { max: 25, cap: 0.2, lin: 0.4, dislike: 0.2 };
  const val = Number(mon.up?.[statKey] || 0);
  const norm = Math.min(Math.max(val, 0), cfg.max) / cfg.max;
  const boost = cfg.cap * ((1 - cfg.lin) * (1 - (1 - norm) ** 2) + cfg.lin * norm);
  const penalty = mon.h === statKey ? cfg.dislike : 0;
  return 1 + boost - penalty;
}

/**
 * Computes effective combat stats for a Pokémon in PokéCatch Online.
 */
export function computeStats(mon, gameData, { tier = 0, enemy = false, statMult = 1 } = {}) {
  const species = gameData.pokemon[mon.id];
  if (!species) throw new Error(`Unknown Pokémon ID: ${mon.id}`);
  const cfg = gameData.config || {};
  const level = Math.max(1, Math.min(100, Number(mon.level || 1)));
  const rank = Math.max(0, Number(mon.rank || 0));
  const over = cfg.eliteOver ?? 0.1;
  const effectiveRank = tier && rank > tier ? tier + (rank - tier) * over : rank;

  // Player shinies get +10% base + regional Shiny Dex % (up to +20%); enemy shinies get +10%
  let shinyBonus = 0;
  if (mon.shiny) {
    if (enemy) {
      shinyBonus = cfg.shinyStatBonus ?? 0.1;
    } else {
      const baseBonus = cfg.shinyStatBonus ?? 0.1;
      const dexPct = (mon.shinyDexBonusPct ?? 0) / 100;
      shinyBonus = baseBonus + dexPct;
    }
  }

  const rankMult = (cfg.rankStat ?? 1.15) ** effectiveRank;
  const totalMult = (1 + shinyBonus) * statMult * rankMult;

  const stats = {};
  for (const key of STAT_KEYS) {
    const base = Number(species.stats[key] ?? 50);
    const raw = Math.floor((2 * base * level) / 100) + (key === 'hp' ? level + 10 : 5);
    const tasteMult = enemy ? 1 : computeTasteMultiplier(mon, key, gameData);
    stats[key] = Math.max(1, Math.floor(raw * totalMult * tasteMult));
  }
  return stats;
}

/**
 * Computes type effectiveness multiplier of an attacking type against defender's types.
 */
export function typeEffectiveness(moveType, defenderTypes, gameData) {
  const row = gameData.typeChart?.[moveType];
  if (!row) return 1;
  let mult = 1;
  for (const t of defenderTypes || []) {
    if (row[t] !== undefined) mult *= row[t];
  }
  return mult;
}

/**
 * Returns usable moves for a Pokémon at its current level, respecting move bans & blacklists.
 */
export function getUsableMoves(mon, gameData, { ignoreBans = false, extraBans = [] } = {}) {
  const species = gameData.pokemon[mon.id];
  if (!species) return [];
  const level = Number(mon.level || 1);
  const allMoves = gameData.moves || {};

  const learned = [];
  const seen = new Set();
  for (const [lv, key] of species.learn || []) {
    if (lv <= level && !seen.has(key)) {
      const mv = allMoves[key];
      if (mv && !mv.blacklisted) {
        seen.add(key);
        learned.push(mv);
      }
    }
  }

  if (ignoreBans) return learned;
  const banSet = new Set([...(mon.ban || []), ...extraBans]);
  if (!banSet.size) return learned;

  const filtered = learned.filter((m) => !banSet.has(m.key));
  // Game rule: bans only apply if at least one damaging move remains enabled
  if (filtered.some((m) => m.power > 0)) return filtered;
  return learned;
}

/**
 * Returns Mega Stone evolutions the player can activate on a base Pokémon
 * (either already Mega-evolved in box, or player owns the matching Mega Stone).
 */
export function getAvailableMegaForms(mon, box, gameData) {
  const species = gameData.pokemon[mon.id];
  if (!species || species.mega) return [];
  const ownedNormal = new Set(box.megaStones?.normal || []);
  const ownedShiny = new Set(box.megaStones?.shiny || []);
  const forms = [];
  for (const gem of gameData.megaGems || []) {
    if (gem.baseId !== mon.id) continue;
    const hasStone = mon.shiny
      ? ownedShiny.has(gem.key) || ownedNormal.has(gem.key)
      : ownedNormal.has(gem.key);
    if (hasStone && gameData.pokemon[gem.megaId]) {
      forms.push({
        ...mon,
        id: gem.megaId,
        baseId: mon.id,
        name: gameData.pokemon[gem.megaId].name,
        types: gameData.pokemon[gem.megaId].types,
        mega: true,
        megaFromId: mon.id,
        megaStoneKey: gem.key,
        megaStoneName: gem.name,
      });
    }
  }
  return forms;
}

/**
 * Filters eligible Pokémon from the player's box for battle modes.
 */
export function getEligibleBoxMons(
  box,
  gameData,
  { levelCap = 100, includeDaycare = false, includeUnderground = true, expandMegas = true } = {}
) {
  const out = [];
  for (const m of box.mons || []) {
    if (m.away) continue;
    if (!includeDaycare && m.source === 'daycare') continue;
    if (!includeUnderground && m.source === 'under') continue;
    if (m.level > levelCap) continue;
    if (!gameData.pokemon[m.id]) continue;
    out.push(m);
    if (expandMegas) {
      const megaForms = getAvailableMegaForms(m, box, gameData);
      for (const mf of megaForms) out.push(mf);
    }
  }
  return out;
}
