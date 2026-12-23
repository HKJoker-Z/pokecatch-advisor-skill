# PokéCatch Online — Verified Mechanics Reference

> **Important:** PokéCatch Online (`https://pokecatch-online.app/`) has **custom combat, stat, boss, and progression mechanics** that differ from mainline Pokémon games. Always prefer running `scripts/cli.mjs` over guessing from mainline rules.

## 1. Custom Stat & Combat Scaling
- **Ranks (`R0–R10`):** Each Rank multiplies stats by **`1.15^Rank`** (e.g., R1 = ×1.15, R5 ≈ ×2.01, R10 ≈ ×4.05).
- **Shinies:** A Shiny Pokémon gets **`+10%`** stats, plus the **Regional Shiny Dex** grants up to **`+20%`** extra bonus to Pokémon of that region.
- **Pokéblock Tastes (`up` / `h`):** Boost specific stats (`atk`, `spa`, `def`, `spd`, `spe`) beyond base values.
- **Move Selection & Move Bans (`ban`):**
  - PokéCatch auto-picks moves from a Pokémon's learned moveset (`learnAll` up to its current level, minus `MOVE_BLACKLIST`).
  - Players can **ban** weak, low-accuracy, or non-damaging moves so the AI uses stronger STAB/super-effective attacks more reliably.
- **Type Effectiveness Reminder:**
  - Read type tooltips carefully: *"ATTACKING: Super effective ×2 [X]"* means the **boss's type hits [X] for 2× damage** (avoid bringing [X]!). Bring types listed as weak **against** the boss's type (defense weaknesses of the boss).
- **Gym Battles & Level Caps:**
  - Every Gym enforces a **level cap** (`levelCap`) — Pokémon above the cap are scaled down, and beating the Gym lifts the cap.
  - Gyms include **pre-leader Gym Trainer waves** with **no heal** before the Gym Leader, which `cli.mjs` automatically simulates.

## 2. Boss Modes Supported by `scripts/cli.mjs`
| `--mode` | Description | Team Size |
|---|---|---|
| `gym` | Regional Gym Leaders (66 gyms; accepts English badge/leader names like `"Earth badge"`, `"Giovanni"`, `"Rainbow"`, `"Koga"`, `"Sabrina"`, or French names) | 6 |
| `league` | Regional Leagues (`kanto`, `johto`, `hoenn`, `sinnoh`, `unova`, `kalos` — 5-battle gauntlet, no heal between rounds) | 6 |
| `legend` | Legendary Capture Zones | 6 |
| `elite` | Legendary Elite Challenges (`--tier 1` through `--tier 5`) | 6 |
| `chroma` | Shiny Legendary challenge (past Elite V) | 6 |
| `mega` | Chapter Mega Raids & Legendary Mega Raids | 6 |
| `bloc` | Pokéblock Bosses (16 rotating bosses, 150s timer; slot order matters) | 10 |
| `world` | Arceus World Boss (Shield Phase **3×6** teams with 80s per-round cap; optional `--boost 1\|1.5\|2`) | 3×6 (18) |

## 3. Day Care (`Pension`)
- **Passive EXP / Family Candies:** Every Pokémon left in the Day Care generates **Candies every ~5 minutes** (up to **8 hours** offline; Shiny boarders generate **10×** candies). Candies automatically give **EXP** to that Pokémon and **all Pokémon in its evolutionary family** in that region (even in the PC or active team).
- **Eggs (requires Ditto!):**
  - Leave a **Ditto** alongside other PC Pokémon to lay **1 Egg every 4 hours** (`EGG_MIN: 240`), which hatches in **4 hours** (`HATCH_MIN: 240`) in the incubator (offline time counts).
  - **Day Care Berries** shorten time to next egg: **Oran** (−5 min), **Pecha** (−15 min), **Sitrus** (−30 min).
  - **Shiny Egg Odds:** **1 in 512** normal, or **1 in 16** when the non-Ditto parent is Shiny (a Shiny Ditto does *not* boost odds). At 8 badges, feeding a **Belue Berry** to Ditto doubles the shiny odds of the next egg.
  - **Where to catch Ditto in Kanto:** Chapter 5 (*Soul Badge*) on Routes 13–15 (5% / 15% / 20%) and later Cerulean Cave.

## 4. Chapter Auto-Loop (`🔄` Green Cycle Button)
- Toggling the **green cycle icon** on a chapter turns on **Auto-Loop**: the game automatically replays that chapter when finished to AFK-farm EXP, money, berries, and wild catches.
- If multiple chapters have Auto-Loop ON, they play **sequentially in a loop**; losing a battle resets to the **first** looped chapter.

## 5. Anti-Cheat & Read-Only Policy
- PokéCatch Online strictly bans automation, save editing, and RNG/egg-counter peeking.
- All scripts in this skill (`cli.mjs`, `decode_pkc1.py`, Chrome extension, bookmarklet) are **100% read-only** and never modify game state.
