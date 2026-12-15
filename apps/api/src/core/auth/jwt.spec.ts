import { signJwt, verifyJwt } from './jwt';

const secret = 's'.repeat(32);
const payload = { sub: 'u', role: 'admin', sid: 's', iat: 1000, exp: 2000 };

describe('jwt', () => {
  it('verifies a token it signed', () => {
    expect(verifyJwt(signJwt(payload, secret), secret, 1500)).toEqual(payload);
  });

  it('refuses an expired token', () => {
    expect(verifyJwt(signJwt(payload, secret), secret, 2000)).toBeNull();
  });

  it('refuses a token signed with another secret', () => {
    expect(verifyJwt(signJwt(payload, 'x'.repeat(32)), secret, 1500)).toBeNull();
  });

  it('refuses a tampered payload', () => {
    const [header, , signature] = signJwt(payload, secret).split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...payload, role: 'admin', sub: 'other' }),
    ).toString('base64url');
    expect(verifyJwt(`${header}.${forged}.${signature}`, secret, 1500)).toBeNull();
  });

  it('refuses alg "none" and any other header', () => {
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    expect(verifyJwt(`${none}.${body}.`, secret, 1500)).toBeNull();
  });

  it.each(['', 'a.b', 'a.b.c.d', 'not a token'])('refuses the malformed value %j', (value) => {
    expect(verifyJwt(value, secret, 1500)).toBeNull();
  });

  it('refuses a correctly signed token with missing claims', () => {
    const partial: Partial<typeof payload> = { ...payload };
    delete partial.sid;
    expect(verifyJwt(signJwt(partial as typeof payload, secret), secret, 1500)).toBeNull();
  });
});
