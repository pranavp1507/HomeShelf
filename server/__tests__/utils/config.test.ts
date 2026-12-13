import { assertSecureConfig } from '../../src/config';

describe('assertSecureConfig', () => {
  it('rejects a missing secret', () => {
    expect(assertSecureConfig({ jwtSecret: '', nodeEnv: 'development' })).toMatch(/JWT_SECRET/);
  });
  it('rejects a short secret in production', () => {
    expect(assertSecureConfig({ jwtSecret: 'short', nodeEnv: 'production' })).toMatch(/32/);
  });
  it('allows a short secret outside production', () => {
    expect(assertSecureConfig({ jwtSecret: 'short', nodeEnv: 'development' })).toBeNull();
  });
  it('accepts a long secret in production', () => {
    expect(assertSecureConfig({ jwtSecret: 'x'.repeat(32), nodeEnv: 'production' })).toBeNull();
  });
});
