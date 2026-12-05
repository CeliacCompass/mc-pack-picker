'use strict';
/**
 * Minecraft-Formatierungscodes (§) in farbige Text-Segmente zerlegen.
 *
 *   parse("§bDewier §7[§e70k§7]")
 *   -> [{text:"Dewier ", color:"#55FFFF"}, {text:"[", color:"#AAAAAA"}, ...]
 *
 * Wie in Minecraft: nach "§" wird das nächste Zeichen IMMER verschluckt,
 * und ein Farbcode setzt fett/kursiv/... zurück.
 */

const COLOR_CODES = {
  0: '#000000', 1: '#0000AA', 2: '#00AA00', 3: '#00AAAA',
  4: '#AA0000', 5: '#AA00AA', 6: '#FFAA00', 7: '#AAAAAA',
  8: '#555555', 9: '#5555FF', a: '#55FF55', b: '#55FFFF',
  c: '#FF5555', d: '#FF55FF', e: '#FFFF55', f: '#FFFFFF',
};
const FORMAT_CODES = { k: 'obfuscated', l: 'bold', m: 'strike', n: 'underline', o: 'italic' };
const DEFAULT_COLOR = '#FFFFFF';

const freshStyle = (color) => ({
  color, bold: false, italic: false, underline: false, strike: false, obfuscated: false,
});

function parse(text, baseColor = DEFAULT_COLOR) {
  const segments = [];
  let style = freshStyle(baseColor);
  let buf = '';
  const flush = () => {
    if (buf) segments.push({ text: buf, ...style });
    buf = '';
  };

  const chars = Array.from(text ?? '');
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== '§') {
      buf += chars[i];
      continue;
    }
    if (i + 1 < chars.length) {
      const code = chars[i + 1].toLowerCase();
      flush();
      if (code in COLOR_CODES) style = freshStyle(COLOR_CODES[code]);
      else if (code === 'r') style = freshStyle(baseColor);
      else if (code in FORMAT_CODES) style = { ...style, [FORMAT_CODES[code]]: true };
    }
    i++; // Code-Zeichen überspringen
  }
  flush();
  return segments;
}

const strip = (text) => parse(text).map((s) => s.text).join('');

/** Entfernt führende Zeichen (z.B. "!" und Leerzeichen) über Segmentgrenzen hinweg. */
function lstripSegments(segments, chars = ' ') {
  const result = segments.map((s) => ({ ...s }));
  while (result.length) {
    let t = result[0].text;
    let n = 0;
    while (n < t.length && chars.includes(t[n])) n++;
    t = t.slice(n);
    if (t) {
      result[0].text = t;
      break;
    }
    result.shift();
  }
  return result;
}

module.exports = { COLOR_CODES, DEFAULT_COLOR, parse, strip, lstripSegments };
