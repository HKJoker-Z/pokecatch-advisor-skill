#!/usr/bin/env node
/**
 * PokéCatch Online Boss Team Advisor CLI
 *
 * Commands:
 *   sync                                        Sync latest game data from pokecatch-online.app
 *   import <file>                               Validate and save player box to data/my-box.json
 *   summary [--box <file>] [--json]             Summarize player roster, shinies, Mega Stones
 *   bosses [--mode <mode>] [--search <q>]       List available bosses
 *   recommend --mode <m> [--boss <q>] [opts]    Find best team, move bans, and next upgrades
 *   simulate --mode <m> --boss <q> --team <ids> Test a specific team from your box
 *   bookmarklet                                 Print the 1-click read-only bookmarklet & snippet
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { syncGameData } from './sync-game-data.mjs';
import { parseBox } from './box-parser.mjs';
import { encodeBoxCode, isBoxCode } from './codec.mjs';
import { getBookmarkletCode, getConsoleSnippet } from './bookmarklet.mjs';
import { listBosses, recommendTeam, resolveBoss, buildEncounter } from './engine/optimizer.mjs';
import { simulateEncounter } from './engine/combat.mjs';
import { simulateBlocBoss } from './engine/modes/bloc-boss.mjs';
import { computeWorldBossPower } from './engine/modes/world-boss.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const GAME_DATA_PATH = path.join(ROOT, 'data', 'game-data.json');
const GAME_DATA_GZ_PATH = path.join(ROOT, 'data', 'game-data.json.gz');
const DEFAULT_BOX_PATH = path.join(ROOT, 'data', 'my-box.json');
const TMP_BOX_PATH = path.join(os.tmpdir(), 'pokecatch-my-box.json');
const SYNC_CONFIG_PATH = path.join(ROOT, 'data', 'sync-config.json');

function loadGameData() {
  if (fs.existsSync(GAME_DATA_PATH)) {
    return JSON.parse(fs.readFileSync(GAME_DATA_PATH, 'utf8'));
  }
  if (fs.existsSync(GAME_DATA_GZ_PATH)) {
    const raw = zlib.gunzipSync(fs.readFileSync(GAME_DATA_GZ_PATH)).toString('utf8');
    return JSON.parse(raw);
  }
  throw new Error(`Missing ${GAME_DATA_PATH} (or .gz). Run: node cli.mjs sync`);
}

function loadBox(boxPath, gameData, codeArg = null) {
  if (typeof codeArg === 'string' && codeArg.trim()) {
    return parseBox(codeArg.trim(), gameData);
  }
  if (typeof boxPath === 'string' && isBoxCode(boxPath.trim())) {
    return parseBox(boxPath.trim(), gameData);
  }
  const candidates = boxPath
    ? [path.resolve(boxPath)]
    : [
        ...(process.env.POKECATCH_BOX_PATH ? [path.resolve(process.env.POKECATCH_BOX_PATH)] : []),
        DEFAULT_BOX_PATH,
        TMP_BOX_PATH,
      ];
  const target = candidates.find((p) => fs.existsSync(p));
  if (!target) {
    throw new Error(
      `No box file found (checked ${candidates.join(', ')}). Pass --code "PKC1:..." or run: node cli.mjs import --code "PKC1:..."`
    );
  }
  return parseBox(fs.readFileSync(target, 'utf8'), gameData);
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    } else {
      args._.push(tok);
    }
  }
  return args;
}

function formatBoxSummary(box, gameData) {
  const shinyCount = box.mons.filter((m) => m.shiny).length;
  const lv100Count = box.mons.filter((m) => m.level >= 100).length;
  const rankedCount = box.mons.filter((m) => m.rank > 0).length;
  const topPower = [...box.mons]
    .map((m) => ({ ...m, wbPower: computeWorldBossPower(m, gameData) }))
    .sort((a, b) => b.wbPower - a.wbPower)
    .slice(0, 8);

  const lines = [
    `=== PokéCatch Box Summary ===`,
    `Total Pokémon: ${box.mons.length} (Box: ${box.mons.filter((m) => m.source === 'box').length}, Underground: ${box.mons.filter((m) => m.source === 'under').length}, Daycare: ${box.mons.filter((m) => m.source === 'daycare').length})`,
    `Lv.100: ${lv100Count} | Shinies: ${shinyCount} | Ranked (R1+): ${rankedCount} | Auto-Switch: ${box.autoSwitch ? 'ON' : 'OFF'}`,
    `Shiny Dex Bonuses: ${Object.entries(box.shinyDexBonuses)
      .map(([r, pct]) => `${r}:${pct}%`)
      .join(', ')}`,
    `Owned Mega Stones: ${box.megaStones.normal.length} normal, ${box.megaStones.shiny.length} shiny${box.megaStones.normal.length ? ` (${box.megaStones.normal.slice(0, 10).join(', ')}${box.megaStones.normal.length > 10 ? ', ...' : ''})` : ''}`,
    `Top 8 Attackers (by Lv/Rank/Shiny Power):`,
    ...topPower.map(
      (m, i) =>
        `  ${i + 1}. ${m.name} (#${m.id}) — Lv.${m.level} R${m.rank}${m.shiny ? ' ★' : ''} | Power ${m.wbPower}`
    ),
  ];
  return lines.join('\n');
}

function formatRecommendation(res) {
  if (res.mode === 'world') {
    const lines = [
      `=== ${res.boss.name} (Shield Phase 3×6 Optimizer) ===`,
      `Expected Daily Damage: ${res.totalDailyDamage.toLocaleString()} (${res.damageRange[0].toLocaleString()} – ${res.damageRange[1].toLocaleString()}) [Boost ×${res.catchUpBoost}]`,
      `80s-Cap Rebalancing Gain: ${res.rebalanceGain > 0 ? `+${res.rebalanceGain.toLocaleString()} over greedy order` : 'Greedy order is already optimal'}`,
      '',
    ];
    for (const r of res.rounds) {
      lines.push(
        `Round ${r.round} — Power ${r.teamPower.toLocaleString()} | Duration ${r.durationSec}s${r.capped ? ' (80s CAP)' : ''} | Est. ${r.expectedDamage.toLocaleString()} dmg`
      );
      for (const [idx, m] of r.team.entries()) {
        lines.push(
          `  ${idx + 1}. ${m.name} Lv.${m.level} R${m.rank}${m.shiny ? ' ★' : ''} — Power ${m.wbPower} (${m.maxStat})`
        );
      }
      lines.push('');
    }
    for (const note of res.notes) lines.push(`Note: ${note}`);
    return lines.join('\n');
  }

  if (res.mode === 'bloc') {
    const lines = [
      `=== Pokéblock Boss: ${res.boss.name} (${res.boss.types.join('/')})${res.boss.hasAoe ? ' [AOE]' : ''} ===`,
      `Weekday Est.: Stage ${res.weekday.avgStage}/${res.weekday.maxStages} | ${res.weekday.avgDamage.toLocaleString()} dmg | ~${res.weekday.avgBlocks} blocks / ${res.weekday.avgRainbow} Rainbow | Survive ${res.weekday.avgSurvivalSec}s`,
      `Weekend Est.: Stage ${res.weekend.avgStage}/${res.weekend.maxStages} | ${res.weekend.avgDamage.toLocaleString()} dmg | ~${res.weekend.avgBlocks} blocks / ${res.weekend.avgRainbow} Rainbow`,
      '',
      `Recommended 10-Pokémon Order (Slots 1–3 get 13 specials):`,
      ...res.team.map(
        (m) =>
          `  ${m.slot}. ${m.name}${m.mega ? ' [MEGA]' : ''} Lv.${m.level} R${m.rank}${m.shiny ? ' ★' : ''} — ${m.bestMove} (${m.effectiveness}×) | Est. ${m.estSoloDamage.toLocaleString()} dmg (~${m.estSurvivalSec}s)`
      ),
      '',
      ...res.notes.map((n) => `Note: ${n}`),
    ];
    return lines.join('\n');
  }

  const lines = [
    `=== ${res.boss.title} ===`,
    `Simulated Win Rate: ${res.simulation.winRate}% (${res.simulation.wins}/${res.simulation.runs} runs) | Avg Turns: ${res.simulation.avgTurns} | Avg Boss Damage: ${res.simulation.avgDamagePct}%${res.boss.levelCap < 100 ? ` | Level Cap: Lv.${res.boss.levelCap}` : ''}${res.boss.weather ? ` | Weather: ${res.boss.weather}` : ''}`,
    '',
    `Recommended Team (in slot order):`,
    ...res.team.map(
      (m) =>
        `  ${m.slot}. ${m.name}${m.mega ? ` [MEGA${m.megaStoneName ? `: ${m.megaStoneName}` : ''}]` : ''} Lv.${m.level} R${m.rank}${m.shiny ? ' ★' : ''} (${m.types.join('/')}) — Key Move: ${m.keyMove} (${m.effectiveness}×)`
    ),
  ];

  if (res.moveBanAdvice.length) {
    lines.push('', 'Recommended Move Bans:');
    for (const b of res.moveBanAdvice) {
      lines.push(
        `  - Slot ${b.slot} ${b.pokemon}: Ban [${b.banMoves.map((x) => x.name).join(', ')}] (keep ${b.keepBestMove}) -> Win Rate ${b.newWinRate}% (${b.winRateDelta >= 0 ? '+' : ''}${b.winRateDelta}%, ${b.turnsSaved} fewer turns)`
      );
    }
  }

  if (res.upgradeAdvice.length) {
    lines.push('', 'Highest-Impact Next Upgrades:');
    for (const u of res.upgradeAdvice) {
      lines.push(
        `  - ${u.pokemon}: ${u.action} -> Win Rate ${u.newWinRate}% (${u.winRateDelta >= 0 ? '+' : ''}${u.winRateDelta}%)`
      );
    }
  }

  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] || 'help';

  if (cmd === 'help' || args.help) {
    console.log(`PokéCatch Online Advisor CLI
Usage:
  node cli.mjs sync
  node cli.mjs import <path-to-box.json | PKC1:...> | --code "PKC1:..." [--box <out-file>]
  node cli.mjs export-code [--box <file> | --code "PKC1:..."]
  node cli.mjs pull-github [--repo <owner/repo>] [--path my-box.json] [--save-config]
  node cli.mjs summary [--box <file> | --code "PKC1:..."] [--all] [--type <type>] [--source box|daycare|under] [--search <text>] [--json]
  node cli.mjs bosses [--mode gym|league|legend|elite|chroma|mega|bloc|world] [--search <text>]
  node cli.mjs recommend --mode <mode> [--boss <name|id>] [--tier 1..5] [--box <file> | --code "PKC1:..."] [--runs 120] [--boost 1] [--daycare] [--json]
  node cli.mjs simulate --mode <mode> --boss <name|id> --team <id1,id2,...> [--tier 1..5] [--box <file> | --code "PKC1:..."] [--runs 120]
  node cli.mjs bookmarklet`);
    return;
  }

  if (cmd === 'sync') {
    await syncGameData();
    return;
  }

  if (cmd === 'bookmarklet') {
    console.log('=== 1-Click Bookmarklet URL (create a browser bookmark with this as URL) ===\n');
    console.log(getBookmarkletCode());
    console.log('\n=== DevTools Console Fallback (paste in F12 Console on pokecatch-online.app) ===\n');
    console.log(getConsoleSnippet());
    return;
  }

  const gameData = loadGameData();
  const codeArg = typeof args.code === 'string' ? args.code : null;

  function saveNormalizedBox(parsed, explicitPath = null) {
    const toStore = {
      format: 'pokecatch-advisor-v1',
      exportedAt: parsed.exportedAt || new Date().toISOString(),
      autoSwitch: parsed.autoSwitch,
      linkTo: parsed.linkTo,
      shinyDex: parsed.shinyDex,
      megaStones: parsed.megaStones,
      badges: parsed.badges,
      mons: parsed.mons.map(({ id, level, rank, shiny, source, away, up, h, ban }) => ({
        id,
        level,
        rank,
        shiny,
        source,
        away,
        up,
        h,
        ban,
      })),
    };
    const preferred = explicitPath
      ? path.resolve(explicitPath)
      : process.env.POKECATCH_BOX_PATH
        ? path.resolve(process.env.POKECATCH_BOX_PATH)
        : DEFAULT_BOX_PATH;
    const payload = JSON.stringify(toStore, null, 2);
    try {
      fs.mkdirSync(path.dirname(preferred), { recursive: true });
      fs.writeFileSync(preferred, payload);
      return { savedTo: preferred, data: toStore };
    } catch (err) {
      if (explicitPath || !['EACCES', 'EROFS', 'EPERM'].includes(err?.code)) throw err;
      fs.writeFileSync(TMP_BOX_PATH, payload);
      return { savedTo: TMP_BOX_PATH, data: toStore };
    }
  }

  if (cmd === 'import') {
    const target = args._[1];
    let rawText;
    if (codeArg) {
      rawText = codeArg;
    } else if (target && isBoxCode(target)) {
      rawText = target;
    } else if (target) {
      rawText = fs.readFileSync(path.resolve(target), 'utf8');
    } else {
      throw new Error('Usage: node cli.mjs import <path-to-box.json | PKC1:...> or --code "PKC1:..."');
    }
    const parsed = parseBox(rawText, gameData);
    const { savedTo } = saveNormalizedBox(parsed, typeof args.box === 'string' ? args.box : null);
    if (args.json) {
      console.log(JSON.stringify({ savedTo, count: parsed.mons.length }, null, 2));
    } else {
      console.log(`Saved normalized box to ${savedTo}\n`);
      console.log(formatBoxSummary(parsed, gameData));
    }
    return;
  }

  if (cmd === 'export-code') {
    const box = loadBox(args.box, gameData, codeArg);
    console.log(encodeBoxCode(box));
    return;
  }

  if (cmd === 'pull-github') {
    let cfg = {};
    if (fs.existsSync(SYNC_CONFIG_PATH)) {
      try {
        cfg = JSON.parse(fs.readFileSync(SYNC_CONFIG_PATH, 'utf8'));
      } catch {}
    }
    const repo = args.repo || cfg.repo;
    const filePath = args.path || cfg.path || 'my-box.json';
    const branch = args.branch || cfg.branch || 'main';
    if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) {
      throw new Error(
        'Specify --repo <owner/repo> (e.g. HKJoker-Z/pokecatch-sync) or save one first with --save-config.'
      );
    }
    const endpoint = `repos/${repo}/contents/${filePath}?ref=${encodeURIComponent(branch)}`;
    const b64Content = execFileSync('gh', ['api', endpoint, '--jq', '.content'], {
      encoding: 'utf8',
    }).trim();
    const decoded = Buffer.from(b64Content.replace(/\s+/g, ''), 'base64').toString('utf8');
    const parsed = parseBox(decoded, gameData);
    const { savedTo } = saveNormalizedBox(parsed);
    if (args['save-config'] || !cfg.repo) {
      fs.mkdirSync(path.dirname(SYNC_CONFIG_PATH), { recursive: true });
      fs.writeFileSync(
        SYNC_CONFIG_PATH,
        JSON.stringify({ repo, path: filePath, branch, updatedAt: new Date().toISOString() }, null, 2)
      );
    }
    if (args.json) {
      console.log(JSON.stringify({ syncedFrom: `${repo}/${filePath}`, savedTo, count: parsed.mons.length }, null, 2));
    } else {
      console.log(`Pulled latest box from GitHub (${repo}/${filePath}) -> ${savedTo}\n`);
      console.log(formatBoxSummary(parsed, gameData));
    }
    return;
  }

  if (cmd === 'summary') {
    const box = loadBox(args.box, gameData, codeArg);
    const filterType = args.type ? String(args.type).toLowerCase() : null;
    const filterSource = args.source ? String(args.source).toLowerCase() : null;
    const filterSearch = args.search ? String(args.search).toLowerCase() : null;
    const hasFilter = !!(args.all || filterType || filterSource || filterSearch);
    const filtered = box.mons
      .filter((m) => {
        if (filterType && !(m.types || []).some((t) => t.toLowerCase() === filterType)) return false;
        if (filterSource && String(m.source || 'box').toLowerCase() !== filterSource) return false;
        if (filterSearch) {
          const hay = `${m.id} ${m.name} ${(m.types || []).join(' ')} ${m.source}`.toLowerCase();
          if (!hay.includes(filterSearch)) return false;
        }
        return true;
      })
      .sort((a, b) => b.level - a.level || b.rank - a.rank || a.id - b.id);

    if (args.json) {
      console.log(JSON.stringify(hasFilter ? { ...box, mons: filtered } : box, null, 2));
    } else {
      console.log(formatBoxSummary(box, gameData));
      if (hasFilter) {
        console.log(`\nFiltered Pokémon (${filtered.length}):`);
        for (const m of filtered) {
          console.log(
            `  - ${m.name} (#${m.id}) [${(m.types || []).join('/')}] — Lv.${m.level} R${m.rank}${m.shiny ? ' ★' : ''} (${m.source})`
          );
        }
      }
    }
    return;
  }

  if (cmd === 'bosses') {
    const modes = args.mode
      ? [args.mode]
      : ['gym', 'league', 'legend', 'mega', 'bloc', 'world'];
    const search = args.search ? String(args.search).toLowerCase() : null;
    const out = {};
    for (const m of modes) {
      let rows = listBosses(m, gameData);
      if (search) {
        rows = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(search));
      }
      out[m] = rows;
    }
    if (args.json) {
      console.log(JSON.stringify(out, null, 2));
    } else {
      for (const [m, rows] of Object.entries(out)) {
        console.log(`\n[${m.toUpperCase()}] (${rows.length})`);
        for (const r of rows.slice(0, 30)) {
          console.log(`  - ${r.name} (id: ${r.id}${r.region ? `, ${r.region}` : ''}${r.levelCap ? `, cap Lv.${r.levelCap}` : ''})`);
        }
        if (rows.length > 30) console.log(`  ... and ${rows.length - 30} more (use --search)`);
      }
    }
    return;
  }

  if (cmd === 'recommend') {
    const mode = String(args.mode || '').toLowerCase();
    if (!['gym', 'league', 'legend', 'elite', 'chroma', 'mega', 'bloc', 'world'].includes(mode)) {
      throw new Error('Specify --mode gym|league|legend|elite|chroma|mega|bloc|world');
    }
    if (mode !== 'world' && !args.boss) {
      throw new Error(`Specify --boss <name-or-id> for mode "${mode}"`);
    }
    const box = loadBox(args.box, gameData, codeArg);
    const res = recommendTeam(
      box,
      {
        mode,
        bossQuery: args.boss,
        tier: args.tier ? Number(args.tier) : 1,
        runs: args.runs ? Number(args.runs) : 120,
        catchUpBoost: args.boost ? Number(args.boost) : 1,
        includeDaycare: !!args.daycare,
        analyzeBans: !args['no-bans'],
        analyzeUpgrades: !args['no-upgrades'],
        shinyFoe: !!args.shiny,
      },
      gameData
    );
    if (args.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(formatRecommendation(res));
    }
    return;
  }

  if (cmd === 'simulate') {
    const mode = String(args.mode || '').toLowerCase();
    const boss = resolveBoss(mode, args.boss, gameData);
    if (!boss) throw new Error(`Boss not found: ${args.boss}`);
    if (!args.team) throw new Error('Specify --team id1,id2,...');
    const box = loadBox(args.box, gameData, codeArg);
    const ids = String(args.team)
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    const teamMons = ids.map((token) => {
      const num = /^\d+$/.test(token) ? Number(token) : null;
      const found =
        (num !== null && box.mons.find((m) => m.id === num)) ||
        box.mons.find((m) => m.name.toLowerCase() === token.toLowerCase()) ||
        box.mons.find((m) => m.name.toLowerCase().includes(token.toLowerCase()));
      if (!found) throw new Error(`Pokémon "${token}" not found in your box`);
      return found;
    });
    const runs = args.runs ? Number(args.runs) : 120;
    if (mode === 'bloc') {
      const res = simulateBlocBoss(teamMons, boss, gameData, { runs });
      console.log(JSON.stringify({ boss: boss.name, team: teamMons.map((m) => m.name), ...res }, null, 2));
      return;
    }
    const encounter = buildEncounter(mode, boss, gameData, {
      tier: args.tier ? Number(args.tier) : 1,
      autoSwitch: box.autoSwitch !== false,
    });
    const sim = simulateEncounter(teamMons, encounter, gameData, { runs });
    console.log(
      JSON.stringify(
        {
          boss: encounter.title,
          team: teamMons.map((m) => `${m.name} (Lv.${m.level} R${m.rank}${m.shiny ? ' ★' : ''})`),
          simulation: sim,
        },
        null,
        2
      )
    );
    return;
  }

  throw new Error(`Unknown command: ${cmd}. Run with --help for usage.`);
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
