---
name: pokecatch-advisor
description: Personal PokéCatch Online (pokecatch-online.app) boss strategist and mechanics advisor. Use whenever the user pastes a PKC1:... box code copied from the PokéCatch Chrome extension, uploads a pokecatch-box.json or gachamon-save-v1 save file, asks which Pokémon from their box to use against any PokéCatch boss (Gym, Regional League, Legendary Capture, Elite Tier I–V, Shiny/Chroma, Mega Raid, Pokéblock Boss, or Arceus World Boss), asks to test a team or check move bans, or asks how PokéCatch Online game mechanics work (Day Care, Ditto, Auto-Loop, Ranks, Shinies, level caps, etc.).
---

# PokéCatch Online Advisor

Always run the bundled simulator/optimizer CLI in this skill directory instead of guessing from mainline Pokémon rules. PokéCatch Online has custom mechanics (Ranks `1.15^Rank`, Shiny `+10%` + Regional Shiny Dex up to `+20%`, Pokéblock Tastes, Move Bans, Mega Stones, Gym level caps + pre-leader trainers, 10-slot 150s Pokéblock Bosses, and 3×6 80s-cap World Boss power) that are modeled accurately by `scripts/cli.mjs`.

All paths below are relative to **this skill's directory** (where this `SKILL.md` file lives). Never modify game saves or suggest automation — every tool here is strictly read-only.

## Quick Start (When the User Pastes a `PKC1:...` Code)

### Option A: Node.js available (Preferred — full battle simulator & optimizer)
You can pass `--code "PKC1:..."` directly in one step (works even in read-only sandboxes with zero disk writes), OR save it first with `import`:

```bash
# 1. Inspect the user's box (optional, or filter by --type / --source / --search / --all)
node scripts/cli.mjs summary --code "PKC1:..."

# 2. Recommend the best team for a boss
node scripts/cli.mjs recommend --mode <mode> --boss "<boss>" --code "PKC1:..." [--tier 1..5] [--runs 150]

# 3. Test a specific team the user proposes
node scripts/cli.mjs simulate --mode <mode> --boss "<boss>" --team "<name1,name2,...>" --code "PKC1:..."
```

If the user asks follow-up questions in the same session without re-pasting the code, you can save their code once (automatically falls back to `/tmp/pokecatch-my-box.json` if this skill folder is read-only):
```bash
node scripts/cli.mjs import --code "PKC1:..."
# Then omit --code on later calls:
node scripts/cli.mjs recommend --mode gym --boss "Earth Badge"
```

If the user uploads a `pokecatch-box.json` or raw `gachamon-save-v1` file instead of a `PKC1:` code:
```bash
node scripts/cli.mjs import /path/to/pokecatch-box.json
```

### Option B: Python-only sandbox (Fallback if `node` is not installed)
Use the bundled pure Python 3 decoder to inspect the user's exact decoded box and bundled boss data:
```bash
python3 scripts/decode_pkc1.py --code "PKC1:..." --boss "<boss>"
python3 scripts/decode_pkc1.py --code "PKC1:..." --type water --all
```

## Supported Boss Modes (`--mode`)
- `gym` — Regional Gym Leaders (accepts English badge/leader names like `"Rainbow Badge"`, `"Soul Badge"`, `"Earth Badge"`, `"Giovanni"`, `"Sabrina"`, or French names; includes pre-leader Gym Trainers and level caps)
- `league` — Regional Leagues (`kanto`, `johto`, `hoenn`, `sinnoh`, `unova`, `kalos` — 5-battle gauntlet)
- `legend` — Legendary Capture zones
- `elite` — Legendary Elite Challenges (`--tier 1` through `--tier 5`)
- `chroma` — Shiny Legendary challenge (past Elite V)
- `mega` — Chapter Mega Raids & Legendary Mega Raids
- `bloc` — Pokéblock Bosses (16 rotating bosses, 10-Pokémon order)
- `world` — Arceus World Boss (Shield Phase 3×6 teams, optional `--boost 1|1.5|2`)

To discover exact boss names or IDs:
```bash
node scripts/cli.mjs bosses [--mode <mode>] [--search "<query>"]
```

## How to Format Your Answer

### For Boss Questions ("Which 6 Pokémon should I use to beat [Boss]?")
1. **Recommended Team & Exact Slot Order** — show name, current level, rank, shiny `★`, Mega Stone if used, and exact slot order (for Pokéblock Bosses highlight Slots 1–3; for World Boss show Rounds 1–3).
2. **Simulated Win Rate** (or expected stages / daily damage) and any **level cap** note (if their Pokémon are underleveled relative to the Gym cap, tell them what target level brings the win rate to 90%+).
3. **Recommended Move Bans** — list any move bans that boost consistency or speed.
4. **Next Best Upgrade** — if win rate is under 95%, tell them the highest-impact single upgrade (level up, evolve, rank up, or catch a specific counter).

### For Mechanics or Roster Questions ("What is Day Care for?", "Where to get Ditto?", "What does the green cycle mean?")
- Read `references/mechanics.md` first for verified PokéCatch Online rules.
- Inspect the user's actual box (e.g., `node scripts/cli.mjs summary --code "PKC1:..." --source daycare` or `--type dark`) so your answer is tailored to what they currently own.
- Never assume mainline Pokémon mechanics apply without checking `references/mechanics.md` or `data/game-data.json.gz`.

## Refreshing Game Data (When Network Access Is Available)
Bundled `data/game-data.json.gz` works completely offline. If PokéCatch Online releases a new update and network access is enabled:
```bash
node scripts/cli.mjs sync
```
