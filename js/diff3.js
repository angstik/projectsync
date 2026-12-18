// Fusion à trois voies ligne à ligne (type diff3) pour les champs de texte multiligne.
// Deux personnes modifiant des lignes différentes d'une même description ne sont pas en conflit ;
// seules les modifications portant sur les mêmes lignes (ou insérées au même endroit) le sont.

const MAX_CELLS = 4e6; // garde-fou mémoire pour la table LCS

/** Couples [i, j] de lignes identiques (plus longue sous-séquence commune), croissants. */
function lcsPairs(a, b) {
  const n = a.length, m = b.length;
  let pre = 0;
  while (pre < n && pre < m && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < n - pre && suf < m - pre && a[n - 1 - suf] === b[m - 1 - suf]) suf++;
  const A = a.slice(pre, n - suf), B = b.slice(pre, m - suf);
  const N = A.length, M = B.length;
  if ((N + 1) * (M + 1) > MAX_CELLS) return null;
  const dp = Array.from({ length: N + 1 }, () => new Uint32Array(M + 1));
  for (let i = N - 1; i >= 0; i--) for (let j = M - 1; j >= 0; j--) {
    dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const out = [];
  for (let k = 0; k < pre; k++) out.push([k, k]);
  let i = 0, j = 0;
  while (i < N && j < M) {
    if (A[i] === B[j]) { out.push([i + pre, j + pre]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  for (let k = 0; k < suf; k++) out.push([n - suf + k, m - suf + k]);
  return out;
}

/** Modifications d'une version par rapport à la base : remplacer base[s, e) par lines. */
function hunks(base, side) {
  const pairs = lcsPairs(base, side);
  if (!pairs) return null;
  const out = [];
  let pb = 0, ps = 0;
  for (const [i, j] of [...pairs, [base.length, side.length]]) {
    if (i > pb || j > ps) out.push({ s: pb, e: i, lines: side.slice(ps, j) });
    pb = i + 1; ps = j + 1;
  }
  return out;
}

function overlap(x, y) {
  const xIns = x.s === x.e, yIns = y.s === y.e;
  if (xIns && yIns) return x.s === y.s;           // deux insertions au même endroit
  if (xIns) return x.s > y.s && x.s < y.e;         // insertion au milieu d'un bloc modifié
  if (yIns) return y.s > x.s && y.s < x.e;
  return x.s < y.e && y.s < x.e;                   // lignes communes modifiées
}

const same = (x, y) => x.s === y.s && x.e === y.e && x.lines.length === y.lines.length && x.lines.every((l, i) => l === y.lines[i]);

/**
 * @returns {string|null} texte fusionné, ou null si les deux versions touchent les mêmes lignes
 */
export function mergeLines(baseText, mineText, theirsText) {
  const split = t => String(t ?? '').split('\n');
  const base = split(baseText);
  const A = hunks(base, split(mineText)), B = hunks(base, split(theirsText));
  if (!A || !B) return null;
  const kept = [...A];
  for (const b of B) {
    const clash = A.filter(a => overlap(a, b));
    if (!clash.length) { kept.push(b); continue; }
    if (clash.length === 1 && same(clash[0], b)) continue; // même modification des deux côtés
    return null;
  }
  // application de la fin vers le début ; à position égale, le bloc le plus long d'abord
  // (une insertion à la position p se retrouve ainsi avant les lignes modifiées à partir de p)
  kept.sort((x, y) => (y.s - x.s) || (y.e - x.e));
  const out = [...base];
  for (const h of kept) out.splice(h.s, h.e - h.s, ...h.lines);
  return out.join('\n');
}
