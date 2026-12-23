# PokéCatch Online Advisor — Portable LLM Skill

A **100% read-only, zero-dependency, offline-ready Agent Skill** for [PokéCatch Online](https://pokecatch-online.app/).
Paste your `PKC1:...` box code copied from the Chrome extension and ask any boss or game-mechanics question — your LLM decodes your live roster and runs the exact PokéCatch Online battle simulator/optimizer.

## Direct Downloads

- **Portable LLM Skill (.zip, 192 KB):** [Download `pokecatch-advisor-skill.zip`](https://github.com/HKJoker-Z/pokecatch-advisor-skill/raw/main/dist/pokecatch-advisor-skill.zip)
- **Chrome / Edge Box Exporter Extension (.zip, 11 KB):** [Download `pokecatch-box-sync-extension.zip`](https://github.com/HKJoker-Z/pokecatch-advisor-skill/raw/main/dist/pokecatch-box-sync-extension.zip)

---

## Install into Your LLM

### Claude.ai / Claude Desktop (Skills)
1. Download [`pokecatch-advisor-skill.zip`](https://github.com/HKJoker-Z/pokecatch-advisor-skill/raw/main/dist/pokecatch-advisor-skill.zip).
2. Open **Settings → Capabilities → Skills → Upload skill**.
3. Upload `pokecatch-advisor-skill.zip` directly (no need to unzip) and make sure **Code Execution** is enabled.

### Claude Code
```bash
mkdir -p ~/.claude/skills
curl -fsSL https://github.com/HKJoker-Z/pokecatch-advisor-skill/raw/main/dist/pokecatch-advisor-skill.zip -o /tmp/pokecatch-advisor-skill.zip
unzip -o /tmp/pokecatch-advisor-skill.zip -d ~/.claude/skills/
```

### OpenAI Codex CLI / App
```bash
mkdir -p ~/.agents/skills
curl -fsSL https://github.com/HKJoker-Z/pokecatch-advisor-skill/raw/main/dist/pokecatch-advisor-skill.zip -o /tmp/pokecatch-advisor-skill.zip
unzip -o /tmp/pokecatch-advisor-skill.zip -d ~/.agents/skills/
```

### ChatGPT (Projects / Custom GPT with Code Interpreter)
1. Upload `pokecatch-advisor-skill.zip` to your Project / Custom GPT files.
2. Paste [`pokecatch-advisor/SKILL.md`](./pokecatch-advisor/SKILL.md) into the Project / GPT instructions.
3. ChatGPT's Python sandbox will automatically use the bundled `scripts/decode_pkc1.py` + `data/game-data.json.gz`.

### Gemini CLI / Antigravity
```bash
mkdir -p ~/.gemini/skills
curl -fsSL https://github.com/HKJoker-Z/pokecatch-advisor-skill/raw/main/dist/pokecatch-advisor-skill.zip -o /tmp/pokecatch-advisor-skill.zip
unzip -o /tmp/pokecatch-advisor-skill.zip -d ~/.gemini/skills/
```

### Cursor / OpenClaw
```bash
# Cursor:
mkdir -p ~/.cursor/skills && unzip -o /tmp/pokecatch-advisor-skill.zip -d ~/.cursor/skills/
# OpenClaw:
mkdir -p ~/.openclaw/skills && unzip -o /tmp/pokecatch-advisor-skill.zip -d ~/.openclaw/skills/
```

---

## Usage Example

1. Open [pokecatch-online.app](https://pokecatch-online.app/), click the **PokéCatch Box Sync** Chrome extension, and click **Copy Box Code**.
2. Send a message to your LLM:
   ```text
   PKC1:tVrLbtswEPyXPdMF36J4...

   Which 6 Pokémon should I use to beat Chapter 8's boss?
   ```

Supports **Gyms** (with level caps & pre-leader trainers), **Regional Leagues**, **Legendary Capture**, **Elite Tier I–V**, **Shiny/Chroma**, **Mega Raids**, **Pokéblock Bosses (10-slot order)**, **Arceus World Boss (3×6)**, **Move Bans**, and **game mechanics** (Day Care, Ditto, Auto-Loop, etc.).

## Safety & Anti-Cheat Notice
All tools in this repository are **100% read-only**. They never edit saves, automate gameplay, or peek RNG/egg counters.
