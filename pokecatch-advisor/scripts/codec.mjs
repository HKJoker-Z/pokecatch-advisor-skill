/**
 * Compact PKC1: box snapshot codec (RFC 1951 deflate-raw + base64url).
 * Byte-compatible with Chromium's built-in CompressionStream('deflate-raw')
 * and DecompressionStream('deflate-raw').
 */

import zlib from 'node:zlib';

export const PKC1_PREFIX = 'PKC1:';

/**
 * Extracts a PKC1:... token from raw text (tolerating whitespace, backticks, or surrounding text).
 */
export function extractBoxCode(input) {
  if (typeof input !== 'string') return null;
  const match = /PKC1:[A-Za-z0-9_-]{8,}/.exec(input.trim());
  return match ? match[0] : null;
}

export function isBoxCode(input) {
  return extractBoxCode(input) !== null;
}

/**
 * Encodes a normalized box object into a compact PKC1:<base64url> string.
 */
export function encodeBoxCode(boxObj) {
  const compact = {
    format: boxObj.format || 'pokecatch-advisor-v1',
    exportedAt: boxObj.exportedAt || new Date().toISOString(),
    autoSwitch: boxObj.autoSwitch !== false,
    linkTo: boxObj.linkTo ?? null,
    shinyDex: Array.isArray(boxObj.shinyDex) ? boxObj.shinyDex : [],
    megaStones: boxObj.megaStones || { normal: [], shiny: [] },
    badges: Array.isArray(boxObj.badges) ? boxObj.badges : [],
    mons: (Array.isArray(boxObj.mons) ? boxObj.mons : []).map(
      ({ id, level, rank, shiny, source, away, up, h, ban }) => ({
        id,
        level,
        rank,
        shiny: !!shiny,
        source: source || 'box',
        away: !!away,
        up: up || {},
        h: h || '',
        ban: Array.isArray(ban) ? ban : [],
      })
    ),
  };
  const json = JSON.stringify(compact);
  const deflated = zlib.deflateRawSync(Buffer.from(json, 'utf8'), { level: 9 });
  return PKC1_PREFIX + deflated.toString('base64url');
}

/**
 * Decodes a PKC1:<base64url> string back into a box object.
 */
export function decodeBoxCode(input) {
  const token = extractBoxCode(input);
  if (!token) throw new Error('Invalid PKC1 box code');
  const b64 = token.slice(PKC1_PREFIX.length);
  const inflated = zlib.inflateRawSync(Buffer.from(b64, 'base64url'));
  return JSON.parse(inflated.toString('utf8'));
}
