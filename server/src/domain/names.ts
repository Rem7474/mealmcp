/** Spells out the French ligatures, which NFD leaves whole ("œuf" is "oeuf"). Expects lower case. */
export function expandLigatures(text: string): string {
  return text.replaceAll('œ', 'oe').replaceAll('æ', 'ae');
}

/** A name reduced to what identifies it: no case, accents or plural marks ("Tomates" and "tomate" match). */
export function fold(name: string): string {
  return expandLigatures(name.toLowerCase())
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .split(/[^\p{L}\d]+/u)
    .filter(Boolean)
    .map((w) => (w.length > 3 ? w.replace(/[sx]$/, '') : w))
    .join(' ');
}

/** Drops trailing slashes without a backtracking regex. */
export function trimSlashes(s: string) {
  let end = s.length;
  while (end > 0 && s[end - 1] === '/') end--;
  return s.slice(0, end);
}
