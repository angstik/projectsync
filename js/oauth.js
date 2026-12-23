// Connexion par compte GitLab : OAuth 2.0 « authorization code » avec PKCE, application publique (aucun secret).
// L'échange du code et le renouvellement se font depuis le navigateur (/oauth/token accepte les appels
// d'autres origines depuis GitLab 15.1). Jeton d'accès de 2 h, renouvelé avec le jeton de renouvellement.
import { AuthError, NetworkError } from './backends/errors.js';

const PENDING_KEY = 'projectsync:oauth-pending';
export const OAUTH_SCOPE = 'api';
/** Adresse de retour déclarée dans GitLab : la racine de l'application (ex. https://angstik.github.io/projectsync/). */
export const redirectUri = () => `${location.origin}${location.pathname}`;

const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
async function challengeOf(verifier) { return b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))); }

/** Part vers la page d'autorisation de l'instance ; le retour est traité par finishGitLabLogin() au démarrage. */
export async function startGitLabLogin(cfg) {
  const verifier = random(48), state = random(16);
  const { token, oauth, ...keep } = cfg; // ne rien conserver d'une ancienne session
  localStorage.setItem(PENDING_KEY, JSON.stringify({ state, verifier, cfg: keep, at: Date.now(), hash: location.hash }));
  const u = new URL(`${cfg.host.replace(/\/+$/, '')}/oauth/authorize`);
  u.search = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: redirectUri(), response_type: 'code', state, scope: OAUTH_SCOPE,
    code_challenge: await challengeOf(verifier), code_challenge_method: 'S256',
  }).toString();
  location.assign(u.toString());
}

async function tokenRequest(host, params) {
  let res;
  try {
    res = await fetch(`${host.replace(/\/+$/, '')}/oauth/token`, {
      method: 'POST', cache: 'no-store',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });
  } catch { throw new NetworkError(); }
  let j = {};
  try { j = await res.json(); } catch { /* corps vide */ }
  if (!res.ok || !j.access_token) {
    const why = j.error_description || j.error || `HTTP ${res.status}`;
    throw new AuthError(params.grant_type === 'refresh_token' ? `Session GitLab expirée : reconnectez-vous avec GitLab (${why})` : `Connexion GitLab refusée : ${why}`);
  }
  const created = (j.created_at ? j.created_at * 1000 : Date.now());
  return { access: j.access_token, refresh: j.refresh_token || params.refresh_token || '', expiresAt: created + (Number(j.expires_in) || 7200) * 1000 };
}

/** Retour de GitLab (?code=…&state=…) : échange du code. Renvoie la configuration complète, ou null hors retour. */
export async function finishGitLabLogin() {
  const q = new URLSearchParams(location.search);
  if (!q.has('state') || !(q.has('code') || q.has('error'))) return null;
  const pending = (() => { try { return JSON.parse(localStorage.getItem(PENDING_KEY) || 'null'); } catch { return null; } })();
  localStorage.removeItem(PENDING_KEY);
  history.replaceState(null, '', redirectUri() + (pending?.hash || ''));
  if (q.has('error')) throw new AuthError(`Connexion GitLab annulée ou refusée : ${q.get('error_description') || q.get('error')}`);
  if (!pending || pending.state !== q.get('state')) throw new AuthError('Retour de GitLab inattendu (connexion lancée depuis un autre onglet ou trop ancienne) : recommencez');
  if (Date.now() - pending.at > 30 * 60 * 1000) throw new AuthError('Connexion GitLab trop ancienne : recommencez');
  const tok = await tokenRequest(pending.cfg.host, {
    client_id: pending.cfg.clientId, code: q.get('code'), grant_type: 'authorization_code',
    redirect_uri: redirectUri(), code_verifier: pending.verifier,
  });
  return { ...pending.cfg, auth: 'oauth', oauth: { ...tok, verifier: pending.verifier } };
}

/** Renouvellement (le jeton de renouvellement est à usage unique : GitLab en délivre un nouveau). */
export async function refreshGitLabToken(cfg) {
  const o = cfg.oauth || {};
  if (!o.refresh) throw new AuthError('Session GitLab expirée : reconnectez-vous avec GitLab');
  const tok = await tokenRequest(cfg.host, {
    client_id: cfg.clientId, refresh_token: o.refresh, grant_type: 'refresh_token',
    redirect_uri: redirectUri(), code_verifier: o.verifier || '',
  });
  return { ...tok, verifier: o.verifier };
}
