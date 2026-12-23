#!/usr/bin/env python3
"""
Pure Python 3 fallback decoder & inspector for PokéCatch Online PKC1:... codes
and pokecatch-box.json files (for environments without Node.js).

Usage:
  python3 decode_pkc1.py --code "PKC1:..."
  python3 decode_pkc1.py --code "PKC1:..." --type water
  python3 decode_pkc1.py --code "PKC1:..." --boss "Earth Badge"
  python3 decode_pkc1.py --file path/to/pokecatch-box.json --json
"""

import argparse
import base64
import gzip
import json
import os
import re
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GAME_DATA_JSON = ROOT / "data" / "game-data.json"
GAME_DATA_GZ = ROOT / "data" / "game-data.json.gz"


def load_game_data():
    if GAME_DATA_JSON.exists():
        return json.loads(GAME_DATA_JSON.read_text(encoding="utf-8"))
    if GAME_DATA_GZ.exists():
        with gzip.open(GAME_DATA_GZ, "rt", encoding="utf-8") as fh:
            return json.load(fh)
    return {}


def decode_pkc1(text: str) -> dict:
    m = re.search(r"PKC1:([A-Za-z0-9_-]{8,})", text.strip())
    if not m:
        raise ValueError("No valid PKC1:... token found")
    b64 = m.group(1)
    padded = b64 + "=" * (-len(b64) % 4)
    raw = base64.urlsafe_b64decode(padded)
    inflated = zlib.decompress(raw, -zlib.MAX_WBITS)
    return json.loads(inflated.decode("utf-8"))


def normalize_box(payload: dict, game_data: dict) -> dict:
    dex = game_data.get("pokemon", {})
    mons_in = payload.get("mons", [])
    mons = []
    for m in mons_in:
        if not isinstance(m, dict) or "id" not in m:
            continue
        mid = int(m["id"])
        info = dex.get(str(mid), {})
        mons.append({
            "id": mid,
            "name": info.get("name", f"#{mid}"),
            "types": info.get("types", []),
            "level": int(m.get("level", 1)),
            "rank": int(m.get("rank", 0)),
            "shiny": bool(m.get("shiny", False)),
            "source": m.get("source", "box"),
            "away": bool(m.get("away", False)),
            "up": m.get("up", {}),
            "h": m.get("h", ""),
            "ban": m.get("ban", []),
        })
    mons.sort(key=lambda x: (-x["level"], -x["rank"], x["id"]))
    return {
        "format": payload.get("format", "pokecatch-advisor-v1"),
        "exportedAt": payload.get("exportedAt"),
        "autoSwitch": payload.get("autoSwitch", True),
        "badges": payload.get("badges", []),
        "shinyDexCount": len(payload.get("shinyDex", [])),
        "megaStones": payload.get("megaStones", {"normal": [], "shiny": []}),
        "mons": mons,
    }


GYM_ALIASES = {
    "boulder": "roche", "brock": "pierre",
    "cascade": "cascade", "misty": "ondine",
    "thunder": "foudre", "surge": "major bob", "lt surge": "major bob",
    "rainbow": "prisme", "erika": "erika",
    "soul": "âme", "koga": "koga",
    "marsh": "marais", "sabrina": "morgane",
    "volcano": "volcan", "blaine": "auguste",
    "earth": "terre", "giovanni": "giovanni",
    "zephyr": "zéphyr", "falkner": "albert",
    "hive": "essaim", "bugsy": "hector",
    "plain": "plaine", "whitney": "blanche",
    "fog": "brume", "morty": "mortimer",
    "storm": "choc", "chuck": "chuck",
    "mineral": "minéral", "jasmine": "jasmine",
    "glacier": "glacier", "pryce": "frédo",
    "rising": "lever", "clair": "sandra",
}


def search_bosses(query: str, game_data: dict):
    q = query.strip().lower()
    cleaned = re.sub(r"\bbadge\b", "", q).strip()
    terms = {q}
    if cleaned:
        terms.add(cleaned)
    for k, v in GYM_ALIASES.items():
        if k in q:
            terms.add(v)
    bosses = game_data.get("bosses", {})
    hits = []
    for key in ("gyms", "leagues", "legendZones", "megaRaids", "bloc"):
        for item in bosses.get(key, []):
            blob = json.dumps(item, ensure_ascii=False).lower()
            if any(t and t in blob for t in terms):
                hits.append({"category": key, "boss": item})
    if "arceus" in q or "world" in q:
        wb = bosses.get("world")
        if wb:
            hits.append({"category": "world", "boss": wb})
    return hits


def main():
    ap = argparse.ArgumentParser(description="Decode PokéCatch Online PKC1:... codes in pure Python 3.")
    ap.add_argument("--code", help="PKC1:... short code from the PokéCatch Chrome extension")
    ap.add_argument("--file", help="Path to pokecatch-box.json or a text file containing PKC1:...")
    ap.add_argument("--type", dest="ptype", help="Filter roster by Pokémon type (e.g. water, dark)")
    ap.add_argument("--source", help="Filter roster by location (box, daycare, under)")
    ap.add_argument("--search", help="Search roster by name or ID")
    ap.add_argument("--boss", help="Lookup boss details from bundled game-data.json(.gz)")
    ap.add_argument("--all", action="store_true", help="List all matching Pokémon")
    ap.add_argument("--json", action="store_true", help="Output structured JSON")
    args = ap.parse_args()

    game_data = load_game_data()

    box = None
    if args.code:
        box = normalize_box(decode_pkc1(args.code), game_data)
    elif args.file:
        text = Path(args.file).read_text(encoding="utf-8")
        if "PKC1:" in text:
            box = normalize_box(decode_pkc1(text), game_data)
        else:
            box = normalize_box(json.loads(text), game_data)

    boss_hits = search_bosses(args.boss, game_data) if args.boss else []

    if box is None and not args.boss:
        ap.print_help()
        sys.exit(1)

    if box is not None:
        filtered = box["mons"]
        if args.ptype:
            t = args.ptype.lower()
            filtered = [m for m in filtered if any(mt.lower() == t for mt in m["types"])]
        if args.source:
            s = args.source.lower()
            filtered = [m for m in filtered if m["source"].lower() == s]
        if args.search:
            q = args.search.lower()
            filtered = [m for m in filtered if q in f"{m['id']} {m['name']} {' '.join(m['types'])}".lower()]
    else:
        filtered = []

    if args.json:
        out = {}
        if box is not None:
            out["box"] = {**box, "mons": filtered}
        if args.boss:
            out["bossMatches"] = boss_hits[:10]
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return

    if box is not None:
        print("=== PokéCatch Box Summary (Python fallback) ===")
        counts = {}
        for m in box["mons"]:
            counts[m["source"]] = counts.get(m["source"], 0) + 1
        print(
            f"Total Pokémon: {len(box['mons'])} "
            f"(Box: {counts.get('box', 0)}, Underground: {counts.get('under', 0)}, Daycare: {counts.get('daycare', 0)})"
        )
        print(f"Badges ({len(box['badges'])}): {', '.join(box['badges']) or 'None'}")
        print(f"Shinies: {sum(1 for m in box['mons'] if m['shiny'])} | Shiny Dex: {box['shinyDexCount']}")
        ms = box["megaStones"]
        print(f"Mega Stones: {len(ms.get('normal', []))} normal, {len(ms.get('shiny', []))} shiny")
        show_list = filtered if (args.all or args.ptype or args.source or args.search) else filtered[:15]
        label = f"Matching Pokémon ({len(filtered)})" if (args.all or args.ptype or args.source or args.search) else "Top 15 by Level"
        print(f"\n{label}:")
        for m in show_list:
            star = " ★" if m["shiny"] else ""
            types = "/".join(m["types"]) if m["types"] else "?"
            print(f"  - {m['name']} (#{m['id']}) [{types}] — Lv.{m['level']} R{m['rank']}{star} ({m['source']})")

    if args.boss:
        print(f"\n=== Boss Matches for '{args.boss}' ({len(boss_hits)}) ===")
        dex = game_data.get("pokemon", {})
        for h in boss_hits[:5]:
            b = h["boss"]
            name = b.get("name") or b.get("leader") or b.get("id")
            cap = f" | Cap Lv.{b['levelCap']}" if b.get("levelCap") else ""
            btype = f" | Type: {b['type']}" if b.get("type") else ""
            print(f"  [{h['category']}] {name}{btype}{cap}")
            if isinstance(b.get("team"), list):
                team_str = ", ".join(
                    f"{dex.get(str(t.get('id')), {}).get('name', '#' + str(t.get('id')))} Lv.{t.get('level')}"
                    for t in b["team"]
                    if isinstance(t, dict)
                )
                print(f"    Team: {team_str}")


if __name__ == "__main__":
    main()
