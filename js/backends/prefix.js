// Programme rangé dans un répertoire du dépôt : l'adaptateur ne voit et n'écrit que ce répertoire.
// Le moteur de synchronisation travaille en chemins relatifs (workspace.json, projects/…) ; plusieurs
// programmes peuvent ainsi partager un dépôt sans jamais lire ni écrire les fichiers des autres.
// niveaux sans « . » initial (ni .git, ni .github, ni ..)
export const DIR_RE = /^[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/;
/** Nom de branche Git accepté (règles de git check-ref-format, simplifiées). */
export const BRANCH_RE = /^(?!.*\.\.)(?!.*\/\/)(?!.*\.lock(?:\/|$))(?!.*@\{)\w[\w.\/-]*(?<![./])$/;
export const DEFAULT_BRANCH = 'main';
export const normBranch = b => String(b || '').trim() || DEFAULT_BRANCH;
export const normDir = d => String(d || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');

export function withPrefix(backend, dir) {
  const d = normDir(dir);
  if (!d) return backend;
  if (!DIR_RE.test(d)) throw new Error(`Répertoire invalide : ${d}`);
  const pre = `${d}/`;
  const add = p => pre + p;
  return {
    kind: backend.kind,
    dir: d,
    get branch() { return backend.branch; },
    inner: backend,
    get label() { return `${backend.label} › ${d}`; },
    webUrl: path => backend.webUrl(path ? add(path) : d),
    commitUrl: sha => backend.commitUrl(sha),
    whoami: () => backend.whoami(),
    repoInfo: () => backend.repoInfo(),
    getHead: etag => backend.getHead(etag),
    branchProtected: () => backend.branchProtected(),
    members: () => backend.members?.(),
    async getTree(sha) {
      return (await backend.getTree(sha)).filter(e => e.path.startsWith(pre)).map(e => ({ ...e, path: e.path.slice(pre.length) }));
    },
    getBlob: sha => backend.getBlob(sha),
    commit: ({ changes, ...rest }) => backend.commit({ ...rest, changes: changes.map(c => ({ ...c, path: add(c.path) })) }),
    history: (path, limit) => backend.history(add(path), limit),
    fileAt: (path, sha) => backend.fileAt(add(path), sha),
  };
}
