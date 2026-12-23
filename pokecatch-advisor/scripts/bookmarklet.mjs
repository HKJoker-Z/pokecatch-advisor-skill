/**
 * Generates the read-only 1-click browser bookmarklet and DevTools console snippet
 * for exporting PokéCatch Online's localStorage['gachamon-save-v1'] safely.
 *
 * Anti-cheat safety:
 * - Strictly read-only: reads localStorage.getItem('gachamon-save-v1') only.
 * - Never writes to localStorage, never mutates game DOM, never clicks buttons,
 *   never makes network calls, never peeks RNG.
 * - Strips cloud/account/trade/timestamp data; exports only roster, shinyDex, megaStones, and badges.
 */

export function exportBookmarkletFn() {
  const okOrigins = [
    'https://pokecatch-online.app',
    'https://pokecatch-online.netlify.app',
    'https://pokecatch-online.pages.dev',
  ];
  if (!okOrigins.includes(location.origin)) {
    return alert('Open PokéCatch Online (pokecatch-online.app) first, then click this bookmark.');
  }
  const rawStr = localStorage.getItem('gachamon-save-v1');
  if (!rawStr) {
    return alert('No local PokéCatch save found in this browser tab (gachamon-save-v1).');
  }
  try {
    let s = JSON.parse(rawStr);
    // Unpack SaveWire fmt:2 if present
    if (s && s.fmt === 2 && s.mz && typeof s.mz === 'object') {
      const mz = s.mz;
      const regs = Array.isArray(mz.r) ? mz.r : [];
      const wheres = Array.isArray(mz.w) ? mz.w : [];
      const uMon = (e) => {
        if (!Array.isArray(e)) return e;
        const m = { shiny: false };
        if (e[0] != null) m.uid = e[0];
        if (e[1] != null) m.id = e[1];
        if (e[2] != null) m.level = e[2];
        if (e[3] != null) m.xp = e[3];
        if (e[4] != null) m.reg = regs[e[4]];
        if (e[5] != null) m.where = wheres[e[5]];
        if (e[7] && typeof e[7] === 'object' && !Array.isArray(e[7])) Object.assign(m, e[7]);
        return m;
      };
      const uDex = (e) => {
        if (!Array.isArray(e)) return e;
        const o = {};
        if (e[0] != null) o.caught = e[0];
        if (e.length > 3 && e[3] !== null) o.shiny = e[3];
        return o;
      };
      const unpacked = { ...s };
      delete unpacked.mz;
      delete unpacked.fmt;
      unpacked.mons = Array.isArray(mz.m) ? mz.m.map(uMon) : [];
      if (mz.dx === 1 && s.dex && typeof s.dex === 'object') {
        unpacked.dex = {};
        for (const k of Object.keys(s.dex)) unpacked.dex[k] = uDex(s.dex[k]);
      }
      s = unpacked;
    }

    const stats = ['atk', 'spa', 'def', 'spd', 'spe'];
    const mons = [];
    const add = (m, source) => {
      if (!m || typeof m !== 'object' || !Number.isFinite(Number(m.id))) return;
      const reg = m.reg === 'kanto2' ? 'johto' : m.reg || 'kanto';
      const up = {};
      if (m.taste && m.taste.up) {
        for (const k of stats) {
          const v = Number(m.taste.up[k]);
          if (Number.isFinite(v) && v > 0) up[k] = v;
        }
      }
      const h = m.taste && stats.includes(m.taste.h) ? m.taste.h : '';
      const ban = Array.isArray(m.ban)
        ? [...new Set(m.ban.filter((k) => typeof k === 'string' && /^[a-z0-9-]+$/.test(k)))]
        : [];
      mons.push({
        id: Number(m.id),
        level: Math.max(1, Math.min(100, Math.floor(Number(m.level || 1)))),
        rank: Math.max(0, Math.min(10, Math.floor(Number(m.rank || 0)))),
        shiny: !!m.shiny,
        source,
        away: !!(s.link && s.link.to && reg === s.link.to),
        up,
        h,
        ban,
      });
    };

    for (const m of s.mons || []) add(m, 'box');
    for (const slot of (s.under && s.under.slots) || []) {
      for (const m of (slot && slot.mons) || []) add(m, 'under');
    }
    for (const item of (s.pension && s.pension.mons) || []) add((item && item.mon) || item, 'daycare');

    const shinyDex = Object.keys(s.dex || {})
      .filter((k) => {
        const v = s.dex[k];
        return Array.isArray(v) ? !!v[3] : !!(v && v.shiny);
      })
      .map(Number)
      .filter(Number.isInteger)
      .sort((a, b) => a - b);

    const megaStones = { normal: [], shiny: [] };
    if (s.mega && typeof s.mega === 'object') {
      for (const [bkt, arr] of [
        [s.mega.g, megaStones.normal],
        [s.mega.s, megaStones.shiny],
      ]) {
        if (!bkt || typeof bkt !== 'object') continue;
        for (const [k, pair] of Object.entries(bkt)) {
          const r = Array.isArray(pair) ? Number(pair[0] || 0) : Number(pair || 0);
          const u = Array.isArray(pair) ? Number(pair[1] || 0) : 0;
          if (r > 0 || u > 0) arr.push(k);
        }
      }
    }

    const badges = [];
    if (Array.isArray(s.badges)) badges.push(...s.badges);
    else if (s.adv && Array.isArray(s.adv.badges)) badges.push(...s.adv.badges);
    else if (s.adv && s.adv.badges && typeof s.adv.badges === 'object') {
      for (const [k, v] of Object.entries(s.adv.badges)) if (v) badges.push(k);
    }

    const payload = {
      format: 'pokecatch-advisor-v1',
      exportedAt: new Date().toISOString(),
      autoSwitch: s.autoSwitch !== false,
      linkTo: (s.link && s.link.to) || null,
      shinyDex,
      megaStones: {
        normal: [...new Set(megaStones.normal)].sort(),
        shiny: [...new Set(megaStones.shiny)].sort(),
      },
      badges: [...new Set(badges)],
      mons,
    };

    const json = JSON.stringify(payload);
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'pokecatch-box.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  } catch (err) {
    alert('Failed to export PokéCatch box: ' + (err && err.message ? err.message : String(err)));
  }
}

export function getBookmarkletCode() {
  const compact = exportBookmarkletFn
    .toString()
    .replace(/^\s*\/\/[^\n]*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return `javascript:(${encodeURIComponent(compact)})()`;
}

export function getConsoleSnippet() {
  const compact = exportBookmarkletFn
    .toString()
    .replace(/^\s*\/\/[^\n]*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return `(${compact})();`;
}
