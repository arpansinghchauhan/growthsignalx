import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  otpauthUri,
  totpCode,
  verifyTotp,
} from './totp';

// RFC 6238 appendix B: the ASCII seed "12345678901234567890", SHA-1.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('totp', () => {
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1234567890, '005924'],
    [2000000000, '279037'],
  ])('matches the RFC 6238 vector at %i s', (seconds, code) => {
    expect(totpCode(RFC_SECRET, seconds * 1000)).toBe(code);
  });

  it('round-trips base32 and generates 160-bit seeds', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(secret))).toBe(secret);
    expect(() => base32Decode('abc1')).toThrow();
  });

  it('accepts the current step and one either side, but not two', () => {
    const at = 1_700_000_000_000;
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, at), at)).toBe(true);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, at - 30_000), at)).toBe(true);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, at + 30_000), at)).toBe(true);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, at - 90_000), at)).toBe(false);
  });

  it.each(['', '12345', '1234567', 'abcdef'])('rejects the malformed code %j', (code) => {
    expect(verifyTotp(RFC_SECRET, code, 0)).toBe(false);
  });

  it('builds an otpauth URI an authenticator app understands', () => {
    const uri = new URL(otpauthUri('Ops Admin', 'a@b.org', 'ABC234'));
    expect(uri.protocol).toBe('otpauth:');
    expect(decodeURIComponent(uri.pathname)).toBe('/Ops Admin:a@b.org');
    expect(uri.searchParams.get('secret')).toBe('ABC234');
    expect(uri.searchParams.get('issuer')).toBe('Ops Admin');
  });
});
