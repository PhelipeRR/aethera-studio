import { createPublicKey, verify, type JsonWebKey } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface PrivateModeConfig {
  ownerEmail: string;
  origin: string;
  issuer: string;
  audience: string;
  remoteBaseUrl: string;
  remoteToken: string;
}

export function readPrivateMode(env: NodeJS.ProcessEnv = process.env): PrivateModeConfig | undefined {
  if (!env.AETHERA_PRIVATE_MODE || env.AETHERA_PRIVATE_MODE === '0') return undefined;
  if (env.AETHERA_PRIVATE_MODE !== '1') throw new Error('AETHERA_PRIVATE_MODE deve ser 0 ou 1.');
  const required = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error('Modo privado: variável obrigatória ausente: ' + name);
    return value;
  };
  if (env.NODE_ENV !== 'production') throw new Error('Modo privado exige NODE_ENV=production.');
  const ownerEmail = required('AETHERA_PRIVATE_OWNER_EMAIL').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) throw new Error('E-mail do proprietário inválido.');
  const origin = required('AETHERA_PRIVATE_ORIGIN');
  if (!/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(origin) || new URL(origin).origin !== origin) {
    throw new Error('Modo privado exige uma origem HTTPS canônica, sem porta ou caminho.');
  }
  const issuer = required('AETHERA_ACCESS_ISSUER');
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)) throw new Error('Issuer Cloudflare Access inválido.');
  const audience = required('AETHERA_ACCESS_AUD');
  if (!/^[a-f0-9]{64}$/i.test(audience)) throw new Error('AUD Cloudflare Access inválido.');
  const port = env.AETHERA_REMOTE_PORT?.trim() || '4848';
  if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) throw new Error('Porta local inválida.');
  const remoteToken = required('AETHERA_REMOTE_TOKEN');
  if (!/^[A-Za-z0-9_-]{32,512}$/.test(remoteToken)) throw new Error('Token local inválido; use um segredo aleatório de pelo menos 32 caracteres.');
  if (!env.AETHERA_ADMIN_SETUP_TOKEN || env.AETHERA_ADMIN_SETUP_TOKEN.trim().length < 32) throw new Error('Modo privado exige token de bootstrap com pelo menos 32 caracteres.');
  return { ownerEmail, origin, issuer, audience, remoteBaseUrl: 'http://127.0.0.1:' + port, remoteToken };
}

type AccessKey = JsonWebKey & { kid?: string; alg?: string; use?: string };
type KeyLoader = () => Promise<AccessKey[]>;

function decodePart(part: string): Record<string, unknown> {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) throw new Error('Invalid JWT segment.');
  const value: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid JWT JSON.');
  return value as Record<string, unknown>;
}

export async function verifyAccessToken(
  token: string,
  config: PrivateModeConfig,
  loadKeys: KeyLoader,
  now = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  try {
    if (!token || token.length > 16384) return false;
    const parts = token.split('.');
    if (parts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(parts[2])) return false;
    const header = decodePart(parts[0]);
    const payload = decodePart(parts[1]);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid || header.crit !== undefined) return false;
    if (payload.iss !== config.issuer || payload.type !== 'app' || typeof payload.sub !== 'string' || !payload.sub) return false;
    if (!Array.isArray(payload.aud) || !payload.aud.includes(config.audience)) return false;
    if (typeof payload.email !== 'string' || payload.email.toLowerCase() !== config.ownerEmail) return false;
    if (typeof payload.exp !== 'number' || !Number.isSafeInteger(payload.exp) || payload.exp <= now) return false;
    if (typeof payload.iat !== 'number' || !Number.isSafeInteger(payload.iat) || payload.iat > now + 30) return false;
    if (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || !Number.isSafeInteger(payload.nbf) || payload.nbf > now + 30)) return false;
    const keys = await loadKeys();
    const key = keys.find(k => k.kid === header.kid && k.kty === 'RSA' && (!k.alg || k.alg === 'RS256') && (!k.use || k.use === 'sig'));
    if (!key) return false;
    const publicKey = createPublicKey({ key, format: 'jwk' });
    return verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), publicKey, Buffer.from(parts[2], 'base64url'));
  } catch {
    return false;
  }
}

export function createAccessKeyLoader(config: PrivateModeConfig): KeyLoader {
  let cached: AccessKey[] = [];
  let until = 0;
  let pending: Promise<AccessKey[]> | undefined;
  return async () => {
    if (Date.now() < until) return cached;
    if (!pending) {
      pending = (async () => {
        const response = await fetch(config.issuer + '/cdn-cgi/access/certs', {
          redirect: 'error', signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error('Access JWKS unavailable.');
        const data = await response.json() as { keys?: AccessKey[] };
        if (!Array.isArray(data.keys) || !data.keys.length || data.keys.length > 100) throw new Error('Invalid Access JWKS.');
        cached = data.keys;
        until = Date.now() + 60_000;
        return cached;
      })();
    }
    try { return await pending; } finally { pending = undefined; }
  };
}

export function createPrivateAccessMiddleware(config: PrivateModeConfig, loadKeys = createAccessKeyLoader(config)) {
  const expectedHost = new URL(config.origin).host;
  return async (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '') ||
        req.headers.host !== expectedHost || req.headers['x-forwarded-proto'] !== 'https') {
      res.status(403).json({ error: 'Origem privada não autorizada.' }); return;
    }
    const safeMethod = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if ((req.headers.origin !== undefined && req.headers.origin !== config.origin) ||
        (!safeMethod && req.headers.origin !== config.origin)) {
      res.status(403).json({ error: 'Origem privada inválida.' }); return;
    }
    const token = req.headers['cf-access-jwt-assertion'];
    if (typeof token !== 'string' || !(await verifyAccessToken(token, config, loadKeys))) {
      res.status(403).json({ error: 'Acesso reservado ao proprietário.' }); return;
    }
    next();
  };
}

export function privateRemoteUrl(config: PrivateModeConfig, baseUrl: string, token: string): string {
  if (baseUrl !== config.remoteBaseUrl || token !== config.remoteToken) {
    throw new Error('SSRF: destino não autorizado no modo privado.');
  }
  return config.remoteBaseUrl;
}
