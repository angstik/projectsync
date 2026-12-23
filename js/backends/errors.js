// Erreurs normalisées, communes aux adaptateurs (GitHub, GitLab) et comprises par le moteur de synchronisation.
export class StaleHeadError extends Error { constructor(m) { super(m || 'La branche a changé entre-temps'); this.name = 'StaleHeadError'; } }
export class AuthError extends Error { constructor(m) { super(m || 'Authentification refusée'); this.name = 'AuthError'; } }
export class RateLimitError extends Error { constructor(m, retryAt) { super(m || 'Quota d’API atteint'); this.name = 'RateLimitError'; this.retryAt = retryAt; } }
export class NetworkError extends Error { constructor(m) { super(m || 'Réseau indisponible'); this.name = 'NetworkError'; } }
