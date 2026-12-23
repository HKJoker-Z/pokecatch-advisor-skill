#!/usr/bin/env node
/**
 * Syncs live static game data from https://pokecatch-online.app/
 * Extracts POKEDEX, FORMS, MOVES, TYPE_CHART, MEGA_GEMS, STORY (Gyms & Leagues),
 * LegendZones (Capture, Elite I-V+, Shiny/Chroma, Legendary Mega), MegaChapters,
 * BlocBoss (16 bosses), WorldBoss (Arceus), CONFIG battle constants, and English names.
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const OUT_FILE = path.join(DATA_DIR, 'game-data.json');
const BASE_URL = 'https://pokecatch-online.app';

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'pokecatch-advisor-sync/1.0' },
  });
  if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  return res.text();
}

function createBrowserSandbox(buildId) {
  const stubEl = () =>
    new Proxy(
      {
        style: {},
        dataset: {},
        classList: {
          add() {},
          remove() {},
          toggle() {},
          contains() {
            return false;
          },
        },
        children: [],
        childNodes: [],
        addEventListener() {},
        removeEventListener() {},
        setAttribute() {},
        getAttribute() {
          return null;
        },
        appendChild(x) {
          return x;
        },
        remove() {},
        querySelector() {
          return null;
        },
        querySelectorAll() {
          return [];
        },
        getBoundingClientRect() {
          return { width: 0, height: 0, top: 0, left: 0 };
        },
      },
      {
        get(target, key) {
          return key in target ? target[key] : () => {};
        },
      }
    );

  const store = new Map();
  const sandbox = {
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    URL,
    URLSearchParams,
    AbortController,
    AbortSignal,
    TextEncoder,
    TextDecoder,
    Intl,
    Math,
    Date,
    JSON,
    Object,
    Array,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Promise,
    Proxy,
    Reflect,
    Symbol,
    Error,
    TypeError,
    RangeError,
    RegExp,
    Number,
    String,
    Boolean,
    BigInt,
    Uint8Array,
    Int32Array,
    Float64Array,
    DataView,
    ArrayBuffer,
    structuredClone,
    queueMicrotask,
    performance: { now: () => Date.now() },
    crypto: globalThis.crypto,
    Node: class {},
    HTMLElement: class {},
    Element: class {},
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1, FILTER_ACCEPT: 1 },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    Event: class {
      constructor(t) {
        this.type = t;
      }
    },
    CustomEvent: class {
      constructor(t, d) {
        this.type = t;
        this.detail = d?.detail;
      }
    },
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      key: (i) => [...store.keys()][i] ?? null,
      get length() {
        return store.size;
      },
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: {
      origin: BASE_URL,
      hostname: 'pokecatch-online.app',
      href: `${BASE_URL}/`,
      search: '',
      pathname: '/',
      hash: '',
    },
    navigator: { language: 'en-US', languages: ['en-US'], userAgent: 'Mozilla/5.0' },
    document: {
      documentElement: stubEl(),
      head: stubEl(),
      body: stubEl(),
      hidden: false,
      readyState: 'complete',
      createElement: stubEl,
      createTreeWalker: () => ({ nextNode: () => null }),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    fetch: async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' }),
    Image: class {},
    Audio: class {},
    BroadcastChannel: class {
      postMessage() {}
      close() {}
    },
    LANG_PICK: { pref: 'en', lang: 'en', set() {}, list: ['fr', 'en'] },
    BUILD: buildId || 'unknown',
  };

  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  return sandbox;
}

function titleFromKey(key) {
  return String(key || '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function detectRegionById(id, forms, regionsMeta) {
  if (forms?.regionOf) {
    const r = forms.regionOf(id);
    if (r) return r;
  }
  const baseId = forms?.baseOf ? forms.baseOf(id) : id;
  for (const reg of regionsMeta) {
    if (baseId >= reg.dex[0] && baseId <= reg.dex[1]) return reg.id;
  }
  return 'kanto';
}

export async function syncGameData({ silent = false } = {}) {
  const log = (...args) => {
    if (!silent) console.log(...args);
  };

  log('Fetching boot.js from pokecatch-online.app...');
  const bootJs = await fetchText(`${BASE_URL}/boot.js`);

  const buildMatch = /window\.BUILD="([^"]+)"/.exec(bootJs);
  const buildId = buildMatch ? buildMatch[1] : 'unknown';

  const appMatch = /https:\/\/pokecatch-online\.app\/bundle\/app\.[a-zA-Z0-9._-]+\.js/.exec(bootJs);
  const langEnMatch = /https:\/\/pokecatch-online\.app\/bundle\/lang-en\.[a-zA-Z0-9._-]+\.js/.exec(bootJs);
  if (!appMatch) throw new Error('Could not locate app bundle URL in boot.js');

  log(`Detected build ${buildId}. Fetching game bundle & English localization...`);
  const [appJs, langEnJs] = await Promise.all([
    fetchText(appMatch[0]),
    langEnMatch ? fetchText(langEnMatch[0]) : Promise.resolve(''),
  ]);

  const cut = appJs.indexOf(',a.Sfx=');
  if (cut < 0) throw new Error('Could not find expected module cut boundary (,a.Sfx=) in app bundle');

  const sandbox = createBrowserSandbox(buildId);
  const ctx = vm.createContext(sandbox);
  if (langEnJs) vm.runInContext(langEnJs, ctx);
  vm.runInContext(appJs.slice(0, cut) + ';window.__PC=a;return;})();', ctx);

  const pc = sandbox.__PC;
  const i18nEn = sandbox.I18N_DATA?.en || {};
  const enMons = i18nEn.pokemon || {};
  const enMoves = i18nEn.moves || {};
  const enItems = i18nEn.items || {};

  // Region metadata (playable regions with dex ranges)
  const regionsMeta = [
    { id: 'kanto', name: 'Kanto', dex: [1, 151] },
    { id: 'johto', name: 'Johto', dex: [152, 251] },
    { id: 'hoenn', name: 'Hoenn', dex: [252, 386] },
    { id: 'sinnoh', name: 'Sinnoh', dex: [387, 493] },
    { id: 'unova', name: 'Unova', dex: [494, 649] },
    { id: 'kalos', name: 'Kalos', dex: [650, 721] },
  ];

  // 1. Build unified Pokemon dictionary (POKEDEX + FORMS)
  const pokemon = {};
  const addMonEntry = (raw) => {
    const id = Number(raw.id);
    const baseId = pc.FORMS?.baseOf ? pc.FORMS.baseOf(id) : id;
    const isMega = !!(pc.FORMS?.isMega?.(id) || raw.mega);
    const isForm = !!(pc.FORMS?.isForm?.(id) || id !== baseId);
    const enTuple = enMons[id] || enMons[String(id)];
    const baseTuple = enMons[baseId] || enMons[String(baseId)];

    let enName = Array.isArray(enTuple) ? enTuple[0] : enTuple;
    if (!enName) {
      const formTag = pc.FORMS?.tagOf?.(id) || pc.FORMS?.label?.(id);
      const baseName = (Array.isArray(baseTuple) ? baseTuple[0] : baseTuple) || titleFromKey(raw.key) || raw.name;
      if (isMega && raw.key) {
        enName = titleFromKey(raw.key);
      } else if (formTag && baseName) {
        enName = `${baseName} (${formTag})`;
      } else {
        enName = titleFromKey(raw.key) || raw.name || `#${id}`;
      }
    }

    const region = detectRegionById(id, pc.FORMS, regionsMeta);
    const dexEntry = pc.Game?.DEX?.[id];
    const rawLearn =
      Array.isArray(dexEntry?.learnAll) && dexEntry.learnAll.length
        ? dexEntry.learnAll
        : Array.isArray(raw.learn)
          ? raw.learn
          : [];
    pokemon[id] = {
      id,
      baseId,
      name: enName,
      frName: raw.name || enName,
      key: raw.key || String(id),
      types: Array.isArray(raw.types) ? raw.types : ['normal'],
      stats: {
        hp: Number(raw.stats?.hp ?? 50),
        atk: Number(raw.stats?.atk ?? 50),
        def: Number(raw.stats?.def ?? 50),
        spa: Number(raw.stats?.spa ?? 50),
        spd: Number(raw.stats?.spd ?? 50),
        spe: Number(raw.stats?.spe ?? 50),
      },
      legendary: !!raw.legendary,
      mythical: !!raw.mythical,
      mega: isMega,
      form: isForm,
      region,
      learn: rawLearn.map(([lv, key]) => [Number(lv), String(key)]),
    };
  };

  for (const m of pc.POKEDEX || []) addMonEntry(m);
  for (const f of pc.FORMS?.LIST || []) {
    if (!pokemon[f.id]) {
      const base = pokemon[pc.FORMS.baseOf(f.id)];
      addMonEntry({
        ...f,
        legendary: f.legendary ?? base?.legendary ?? false,
        mythical: f.mythical ?? base?.mythical ?? false,
        learn: Array.isArray(f.learn) && f.learn.length ? f.learn : base?.learn || [],
      });
    } else if ((!pokemon[f.id].learn || !pokemon[f.id].learn.length) && pc.FORMS.baseOf(f.id) !== f.id) {
      const base = pokemon[pc.FORMS.baseOf(f.id)];
      if (base?.learn?.length) pokemon[f.id].learn = base.learn;
    }
  }

  // Inherit base learnset for Megas/forms that only specify bonus moves or lack learnsets
  for (const mon of Object.values(pokemon)) {
    if (mon.baseId !== mon.id && pokemon[mon.baseId]) {
      const baseLearn = pokemon[mon.baseId].learn || [];
      if (!pc.FORMS?.ownLearn?.(mon.id)) {
        const merged = [...baseLearn, ...mon.learn];
        const seen = new Set();
        mon.learn = merged.filter(([lv, k]) => {
          const sig = `${lv}:${k}`;
          if (seen.has(sig)) return false;
          seen.add(sig);
          return true;
        });
      }
    }
  }

  // Regional shiny dex pools (unique base species per region)
  const regionPools = {};
  for (const reg of regionsMeta) {
    regionPools[reg.id] = Object.values(pokemon)
      .filter((m) => !m.form && !m.mega && m.id >= reg.dex[0] && m.id <= reg.dex[1])
      .map((m) => m.id)
      .sort((a, b) => a - b);
  }

  // 2. Moves with power overrides, multi-hit metadata, and MOVE_BLACKLIST
  const overrides = pc.CONFIG?.MOVE_POWER_OVERRIDES || {};
  const multiHit = pc.CONFIG?.MULTI_HIT || {};
  const blacklist = new Set(pc.CONFIG?.MOVE_BLACKLIST || []);
  const moves = {};
  for (const [key, m] of Object.entries(pc.MOVES || {})) {
    const rawPower = overrides[key] !== undefined ? overrides[key] : Number(m.power || 0);
    let expectedHits = 1;
    let effectivePower = rawPower;
    const mh = multiHit[key];
    if (typeof mh === 'number') {
      expectedHits = mh;
      effectivePower = rawPower * mh;
    } else if (mh === '2-5') {
      // 0.35*2 + 0.35*3 + 0.15*4 + 0.15*5 = 3.1
      expectedHits = 3.1;
      effectivePower = rawPower * 3.1;
    } else if (Array.isArray(mh)) {
      effectivePower = mh.reduce((a, b) => a + b, 0);
      expectedHits = mh.length;
    }

    moves[key] = {
      key,
      name: enMoves[key] || titleFromKey(key),
      type: m.type || 'normal',
      power: rawPower,
      effectivePower,
      hits: expectedHits,
      acc: Number(m.acc ?? 100),
      cat: m.cat || (rawPower > 0 ? 'phys' : 'status'),
      status: m.status || m.effect || null,
      statusChance: Number(m.statusChance ?? m.chance ?? 0),
      blacklisted: !!m.blacklisted || blacklist.has(key),
    };
  }

  // 3. Mega Gems mapping
  const megaGems = (pc.MEGA_GEMS || []).map((g) => {
    const megaMon = pokemon[g.mega];
    const baseId = megaMon?.baseId ?? pc.FORMS?.baseOf?.(g.mega) ?? g.mega;
    return {
      key: g.key,
      name: enItems[g.key] || titleFromKey(g.key),
      megaId: Number(g.mega),
      baseId: Number(baseId),
      megaName: megaMon?.name || `#${g.mega}`,
      baseName: pokemon[baseId]?.name || `#${baseId}`,
    };
  });

  // 4. Story Gyms & Regional Leagues (using real STORY.gymTeam scaling & GYM_TRAINERS)
  const gyms = [];
  const leagues = {};
  const chapters = pc.STORY?.CHAPTERS || [];
  const gymTrainerCfg = pc.CONFIG?.GYM_TRAINERS || { counts: [1, 2, 2, 3], below: [4, 2, 2], damage: 0.8 };
  let chapterRegion = 'kanto';
  const regionBadgeCounter = {};
  const regionIdFromChapter = (ch, idx) => {
    const r = pc.STORY?.regionOf?.(idx);
    if (r) return typeof r === 'string' ? r : r.id || r.key || chapterRegion;
    return chapterRegion;
  };

  chapters.forEach((ch, idx) => {
    const regId = regionIdFromChapter(ch, idx);
    chapterRegion = regId;
    const cap = pc.STORY?.capOf ? pc.STORY.capOf(idx) : 100;
    const aceLv = pc.STORY?.aceOf ? pc.STORY.aceOf(idx) : null;
    const gymSteps = (ch.steps || []).filter((s) => s.kind === 'gym');
    for (const step of gymSteps) {
      const scaledRaw =
        pc.STORY?.gymTeam && Array.isArray(step.team)
          ? pc.STORY.gymTeam(idx, step)
          : step.team || [];
      const team = scaledRaw.map(([id, lv]) => ({
        id: Number(id),
        level: Number(lv),
      }));

      let gymTrainers = null;
      if (step.badge && !step.champion && !ch.league && aceLv != null) {
        regionBadgeCounter[regId] = (regionBadgeCounter[regId] || 0) + 1;
        const badgeOrdinal = regionBadgeCounter[regId];
        const count = gymTrainerCfg.counts[Math.min(badgeOrdinal, gymTrainerCfg.counts.length) - 1] || 0;
        const ace = step.ace ?? aceLv + (step.aceOffset || 0);
        const levels = Array.from({ length: count }, (_, i) =>
          Math.max(1, ace - gymTrainerCfg.below[Math.min(i, gymTrainerCfg.below.length - 1)])
        );
        gymTrainers = {
          count,
          levels,
          damage: Number(gymTrainerCfg.damage ?? 0.8),
        };
      }

      const entry = {
        id: `${regId}:${step.badge || step.leader || idx}`,
        chapterIndex: idx,
        chapterName: ch.name || `Chapter ${idx + 1}`,
        region: regId,
        name: step.leader ? `${step.leader} (${step.badge || step.name})` : step.name,
        leader: step.leader || step.name,
        badge: step.badge || null,
        type: step.type || null,
        champion: !!step.champion,
        league: !!ch.league,
        levelCap: Number(cap || 100),
        power: Number(step.power ?? 1),
        team,
        ...(gymTrainers ? { gymTrainers } : {}),
      };
      if (ch.league) {
        if (!leagues[regId]) {
          leagues[regId] = {
            id: regId,
            region: regId,
            name: `${titleFromKey(regId)} League`,
            levelCap: Number(cap || 100),
            stages: [],
          };
        }
        leagues[regId].levelCap = Math.max(leagues[regId].levelCap, entry.levelCap);
        leagues[regId].stages.push({
          leader: entry.leader,
          badge: entry.badge,
          type: entry.type,
          champion: entry.champion,
          power: entry.power,
          team: entry.team,
        });
      } else {
        gyms.push(entry);
      }
    }
  });

  // 5. Legendary Zones (Capture + Elite Tiers I-V + Shiny/Chroma)
  const eliteAdj = pc.LegendZones?.ELITE_ADJ || {};
  const eliteChroma = pc.LegendZones?.ELITE_CHROMA || {};
  const legendZones = (pc.LegendZones?.ZONES || []).map((z) => {
    const mon = pokemon[z.id];
    const adj = eliteAdj[z.id] || eliteAdj[String(z.id)] || null;
    const chroma = eliteChroma[z.id] || eliteChroma[String(z.id)] || null;
    const eliteTiers = {};
    for (let t = 1; t <= 5; t++) {
      let hpMult = Number(pc.CONFIG?.ELITE?.BASE?.hp ?? 6);
      let powerMult = Number(pc.CONFIG?.ELITE?.BASE?.power ?? 1);
      if (Array.isArray(adj) && Array.isArray(adj[t - 1])) {
        hpMult *= Number(adj[t - 1][0] ?? 1);
        powerMult *= Number(adj[t - 1][1] ?? 1);
      }
      eliteTiers[t] = {
        tier: t,
        hp: Number(hpMult.toFixed(4)),
        power: Number(powerMult.toFixed(4)),
        hurt: Number(pc.CONFIG?.ELITE?.HURT?.[t] ?? 50),
        resist: Number(pc.CONFIG?.ELITE?.RESIST?.[t] ?? 0.8),
      };
    }
    return {
      id: Number(z.id),
      name: mon?.name || `#${z.id}`,
      region: z.region || mon?.region || 'kanto',
      zone: z.zone || '',
      level: Number(z.level ?? 100),
      weather: z.weather || null,
      burst: z.burst || null,
      capture: {
        hp: Number(z.hp ?? 5),
        power: Number(z.power ?? 0.4),
      },
      elite: eliteTiers,
      chroma: chroma
        ? {
            hp: Number((eliteTiers[5].hp * Number(chroma[0] ?? 1)).toFixed(4)),
            power: Number((eliteTiers[5].power * Number(chroma[1] ?? 1)).toFixed(4)),
          }
        : null,
    };
  });

  // 6. Mega Raids (Legendary Mega Zones + Chapter Mega Raids)
  const megaRaids = [
    ...(pc.LegendZones?.MEGA_ZONES || []).map((z) => {
      const mon = pokemon[z.id];
      return {
        id: Number(z.id),
        kind: 'legendary-mega',
        name: mon?.name || `#${z.id}`,
        baseId: Number(z.base ?? mon?.baseId ?? z.id),
        region: z.region || 'kalos',
        zone: z.zone || '',
        level: Number(z.level ?? 100),
        weather: z.weather || null,
        burst: z.burst || null,
        hp: Number(z.hp ?? 4),
        power: Number(z.power ?? 0.8),
        tips: Array.isArray(z.tips) ? z.tips.map(Number) : [],
      };
    }),
    ...(pc.MegaChapters?.RAIDS || []).map((r) => {
      const mon = pokemon[r.mega];
      return {
        id: Number(r.mega),
        kind: 'chapter-mega',
        gemKey: r.key,
        name: mon?.name || `#${r.mega}`,
        baseId: Number(mon?.baseId ?? r.mega),
        region: r.reg || 'kanto',
        chapter: r.chapter || '',
        weather: r.when || null,
        level: 100,
        hp: Number(r.hp ?? pc.CONFIG?.MEGA_CHAPTER?.HP ?? 4),
        power: Number(r.power ?? pc.CONFIG?.MEGA_CHAPTER?.POWER ?? 0.6),
      };
    }),
  ];

  // 7. Pokéblock Bosses (16 rotating bosses)
  const blocCfg = pc.CONFIG?.BLOC_BOSS || {};
  const blocMoves = blocCfg.MOVES || {};
  const blocSpread = new Set(blocCfg.SPREAD || []);
  const blocBosses = (blocCfg.BOSSES || []).map((id) => {
    const mon = pokemon[id];
    const mList = (blocMoves[id] || blocMoves[String(id)] || []).map((k) => ({
      key: k,
      name: moves[k]?.name || titleFromKey(k),
      type: moves[k]?.type || 'normal',
      cat: moves[k]?.cat || 'phys',
      power: moves[k]?.effectivePower ?? moves[k]?.power ?? 80,
      aoe: blocSpread.has(k),
    }));
    return {
      id: Number(id),
      name: mon?.name || `#${id}`,
      types: mon?.types || ['normal'],
      stats: mon?.stats || { hp: 100, atk: 100, def: 100, spa: 100, spd: 100, spe: 50 },
      moves: mList,
      hasAoe: mList.some((m) => m.aoe),
    };
  });

  // 8. World Boss (Arceus)
  const wbCfg = pc.CONFIG?.WORLDBOSS || {};

  const verMatch = /title:"v(\d+(?:\.\d+)+)/.exec(appJs);
  const gameVersion =
    pc.CONFIG?.VERSION && pc.CONFIG.VERSION !== '?'
      ? pc.CONFIG.VERSION
      : verMatch
        ? verMatch[1]
        : 'unknown';

  const gameData = {
    meta: {
      gameVersion,
      build: buildId,
      syncedAt: new Date().toISOString(),
      source: BASE_URL,
    },
    config: {
      teamSize: Number(pc.CONFIG?.TEAM_SIZE ?? 6),
      maxLevel: Number(pc.CONFIG?.MAX_LEVEL ?? 100),
      rankStat: Number(pc.CONFIG?.UNDERGROUND?.RANK_STAT ?? 1.15),
      maxRank: 5,
      shinyStatBonus: Number(pc.CONFIG?.SHINY_STAT_BONUS ?? 0.1),
      shinyDexMax: Number(pc.CONFIG?.SHINY_DEX?.MAX ?? 0.2),
      shinyDexSteps: Number(pc.CONFIG?.SHINY_DEX?.STEPS ?? 10),
      hpLevelScale: Number(pc.CONFIG?.HP_LEVEL_SCALE ?? 1.5),
      hpLevelMax: Number(pc.CONFIG?.HP_LEVEL_MAX ?? 2.5),
      hpBoost: Number(pc.CONFIG?.HP_BOOST ?? 1.1),
      levelGap: Number(pc.CONFIG?.LEVEL_GAP ?? 1.06),
      critMult: Number(pc.CONFIG?.CRIT_MULT ?? 1.5),
      gymDamage: Number(pc.CONFIG?.GYM_DAMAGE ?? 1.3),
      gymHpMult: Number(pc.CONFIG?.GYM_HP_MULT ?? 1.3),
      gymTeamExp: Number(pc.CONFIG?.GYM_TEAM_EXP ?? 0.7),
      enemyDamage: pc.CONFIG?.ENEMY_DAMAGE || { wild: 0.85, trainer: 0.9, static: 1 },
      eliteOver: Number(pc.CONFIG?.ELITE?.OVER ?? 0.1),
      nightDamage: pc.CONFIG?.NIGHT_DAMAGE || { ghost: 1.1, dark: 1.1 },
      weatherBoost: Number(pc.CONFIG?.RAID?.WEATHER_BOOST ?? 1.2),
      tastes: {
        max: Number(pc.CONFIG?.TASTES?.MAX ?? 25),
        cap: Number(pc.CONFIG?.TASTES?.CAP ?? 0.2),
        lin: Number(pc.CONFIG?.TASTES?.LIN ?? 0.4),
        dislike: Number(pc.CONFIG?.TASTES?.DIS0 ?? 0.2),
        raised: Number(pc.CONFIG?.TASTES?.RAISED ?? 2),
      },
    },
    regions: regionsMeta,
    regionPools,
    typeChart: pc.TYPE_CHART || {},
    pokemon,
    moves,
    megaGems,
    bosses: {
      gyms,
      leagues: Object.values(leagues),
      legendZones,
      megaRaids,
      bloc: {
        teamSize: Number(blocCfg.TEAM ?? 10),
        durationSec: Number(blocCfg.RIPOSTE_S ?? 150),
        hitSec: Number(blocCfg.HIT_S ?? 1.1),
        specialSec: Number(blocCfg.SPECIAL_S ?? 12),
        specialMult: Number(blocCfg.SPECIAL_X ?? 3),
        bossIntervalSec: Number(blocCfg.BOSS_S ?? 5),
        spreadMult: Number(blocCfg.SPREAD_X ?? 0.5),
        bstTarget: Number(blocCfg.BST ?? 560),
        hpK: Number(blocCfg.HP_K ?? 200),
        teamK: Number(blocCfg.TEAM_K ?? 1),
        bossK: Number(blocCfg.BOSS_K ?? 1),
        steps: blocCfg.STEPS || [],
        weekendSteps: blocCfg.MULTI?.STEPS || [],
        bosses: blocBosses,
      },
      world: {
        id: 493,
        name: 'Arceus (World Boss)',
        perDay: Number(wbCfg.PER_DAY ?? 3),
        teamSize: Number(wbCfg.TEAM ?? 6),
        runSec: Number(wbCfg.RUN_S ?? 60),
        refPower: Number(wbCfg.REF ?? 1300),
        runExp: Number(wbCfg.RUN_EXP ?? 0.5),
        minSec: Number(wbCfg.MIN_S ?? 20),
        maxSec: Number(wbCfg.MAX_S ?? 80),
        dps: Number(wbCfg.DPS ?? 1),
        spread: Number(wbCfg.SPREAD ?? 0.1),
        capPower: Math.ceil(
          Number(wbCfg.REF ?? 1300) *
            (Number(wbCfg.MAX_S ?? 80) / Number(wbCfg.RUN_S ?? 60)) **
              (1 / Number(wbCfg.RUN_EXP ?? 0.5))
        ),
      },
    },
  };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(gameData, null, 2));

  log(
    `Synced PokéCatch Online v${gameData.meta.gameVersion} (${buildId}) -> ${OUT_FILE}`
  );
  log(
    `  Pokémon: ${Object.keys(pokemon).length} | Moves: ${Object.keys(moves).length} | Mega Gems: ${megaGems.length}`
  );
  log(
    `  Gyms: ${gyms.length} | Leagues: ${gameData.bosses.leagues.length} | Legendaries: ${legendZones.length} | Mega Raids: ${megaRaids.length} | Pokéblock Bosses: ${blocBosses.length}`
  );

  return gameData;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  syncGameData().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
