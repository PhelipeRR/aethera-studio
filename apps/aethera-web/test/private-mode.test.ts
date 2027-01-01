import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import type { Request, Response } from 'express';
import { createPrivateAccessMiddleware, privateRemoteUrl, readPrivateMode, verifyAccessToken } from '../server/private-mode';

const env = {
  NODE_ENV: 'production',
  AETHERA_PRIVATE_MODE: '1',
  AETHERA_PRIVATE_OWNER_EMAIL: 'Owner@Example.test',
  AETHERA_PRIVATE_ORIGIN: 'https://recap.example.test',
  AETHERA_ACCESS_ISSUER: 'https://example.cloudflareaccess.com',
  AETHERA_ACCESS_AUD: 'a'.repeat(64),
  AETHERA_REMOTE_TOKEN: 'x'.repeat(64),
  AETHERA_ADMIN_SETUP_TOKEN: 'y'.repeat(64),
};
const cfg = readPrivateMode(env)!;
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };
const keys = async () => [jwk];
const now = Math.floor(Date.now() / 1000);
const claims = { iss: cfg.issuer, aud: [cfg.audience], type: 'app', sub: 'user-1', email: cfg.ownerEmail, exp: now + 300, iat: now, nbf: now };
function signed(overrides: Record<string, unknown> = {}, header: Record<string, unknown> = {}) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const data = encode({ alg: 'RS256', kid: 'test-key', ...header }) + '.' + encode({ ...claims, ...overrides });
  return data + '.' + sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url');
}

test('standard deployment remains opt-out by default', () => {
  assert.equal(readPrivateMode({}), undefined);
  assert.equal(readPrivateMode({ AETHERA_PRIVATE_MODE: '0' }), undefined);
  assert.throws(() => readPrivateMode({ AETHERA_PRIVATE_MODE: 'true' }));
});

test('private mode rejects unsafe or incomplete configuration', () => {
  for (const patch of [
    { NODE_ENV: 'development' }, { AETHERA_PRIVATE_OWNER_EMAIL: '' },
    { AETHERA_PRIVATE_ORIGIN: 'http://recap.example.test' },
    { AETHERA_PRIVATE_ORIGIN: 'https://recap.example.test/path' },
    { AETHERA_ACCESS_ISSUER: 'https://evil.test' }, { AETHERA_ACCESS_AUD: 'invalid' },
    { AETHERA_REMOTE_PORT: '65536' }, { AETHERA_REMOTE_TOKEN: 'short' },
    { AETHERA_ADMIN_SETUP_TOKEN: '' },
  ]) assert.throws(() => readPrivateMode({ ...env, ...patch }));
  assert.equal(cfg.ownerEmail, 'owner@example.test');
  assert.equal(cfg.remoteBaseUrl, 'http://127.0.0.1:4848');
});

test('only signed app JWT scoped to configured owner, issuer and audience works', async () => {
  assert.equal(await verifyAccessToken(signed(), cfg, keys, now), true);
  for (const patch of [
    { email: 'stranger@example.test' }, { iss: 'https://evil.test' },
    { aud: ['different'] }, { type: 'org' }, { exp: now },
    { nbf: now + 600 }, { iat: now + 600 }, { sub: '' },
  ]) assert.equal(await verifyAccessToken(signed(patch), cfg, keys, now), false);
  for (const header of [{ alg: 'none' }, { alg: 'HS256' }, { kid: 'unknown' }, { crit: ['unexpected'] }]) {
    assert.equal(await verifyAccessToken(signed({}, header), cfg, keys, now), false);
  }
});

test('invalid signature, malformed token, missing keys and JWKS outage fail closed', async () => {
  const token = signed();
  const [head, body] = token.split('.');
  for (const bad of ['', 'bogus', head + '.' + body + '.AAAA', 'x'.repeat(16385)]) {
    assert.equal(await verifyAccessToken(bad, cfg, keys, now), false);
  }
  assert.equal(await verifyAccessToken(token, cfg, async () => [], now), false);
  assert.equal(await verifyAccessToken(token, cfg, async () => { throw Error('offline'); }, now), false);
});

test('a private proxy can target only the exact server-configured URL and credential', () => {
  assert.equal(privateRemoteUrl(cfg, cfg.remoteBaseUrl, cfg.remoteToken), cfg.remoteBaseUrl);
  for (const url of ['http://localhost:4848', 'http://127.0.0.1:80', 'http://169.254.169.254', 'https://evil.test', cfg.remoteBaseUrl + '/']) {
    assert.throws(() => privateRemoteUrl(cfg, url, cfg.remoteToken));
  }
  assert.throws(() => privateRemoteUrl(cfg, cfg.remoteBaseUrl, 'wrong-token'));
});

test('origin middleware checks local socket, host, TLS, origin and signed JWT', async () => {
  const middleware = createPrivateAccessMiddleware(cfg, keys);
  const headers = { host: 'recap.example.test', 'x-forwarded-proto': 'https', 'cf-access-jwt-assertion': signed() };
  async function request(overrides: Record<string, unknown> = {}) {
    let status = 200;
    let passed = false;
    const responseHeaders: Record<string, unknown> = {};
    const res = {
      setHeader(key: string, value: unknown) { responseHeaders[key] = value; },
      status(value: number) { status = value; return this; },
      json() { return this; },
    };
    await middleware({ method: 'GET', headers, socket: { remoteAddress: '127.0.0.1' }, ...overrides } as unknown as Request,
      res as unknown as Response, () => { passed = true; });
    assert.equal(responseHeaders['Cache-Control'], 'private, no-store');
    return { status, passed };
  }
  assert.deepEqual(await request(), { status: 200, passed: true });
  assert.deepEqual(await request({ method: 'POST', headers: { ...headers, origin: cfg.origin } }), { status: 200, passed: true });
  for (const overrides of [
    { socket: { remoteAddress: '192.168.1.5' } },
    { headers: { ...headers, host: 'evil.test' } },
    { headers: { ...headers, 'x-forwarded-proto': 'http' } },
    { headers: { ...headers, 'cf-access-jwt-assertion': 'fake' } },
    { headers: { ...headers, origin: 'https://evil.test' } },
    { method: 'POST' },
  ]) assert.deepEqual(await request(overrides), { status: 403, passed: false });
});
