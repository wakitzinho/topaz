import { describe, expect, it } from 'vitest';
import { sanitizeVaultName, validateVaultName } from './vaultName';

describe('sanitizeVaultName', () => {
  it('keeps clean names intact', () => {
    expect(sanitizeVaultName('My Vault')).toBe('My Vault');
    expect(sanitizeVaultName('notes-2026')).toBe('notes-2026');
  });

  it('replaces path and reserved characters', () => {
    expect(sanitizeVaultName('a/b\\c:d*e?f"g<h>i|j')).toBe('a-b-c-d-e-f-g-h-i-j');
  });

  it('strips leading and trailing dots and collapses whitespace', () => {
    expect(sanitizeVaultName('  .hidden vault.  ')).toBe('hidden vault');
    expect(sanitizeVaultName('...')).toBe('vault');
    expect(sanitizeVaultName('a   b')).toBe('a b');
  });

  it('limits length and strips trailing dots after truncation', () => {
    const long = `${'a'.repeat(79)}.tail`;
    const sanitized = sanitizeVaultName(long);
    expect(sanitized.length).toBeLessThanOrEqual(80);
    expect(sanitized.endsWith('.')).toBe(false);
  });
});

describe('validateVaultName', () => {
  it('accepts valid names', () => {
    expect(validateVaultName('notes')).toBeNull();
    expect(validateVaultName('My Vault 2')).toBeNull();
    expect(validateVaultName('日本語')).toBeNull();
  });

  it('rejects empty and padded names', () => {
    expect(validateVaultName('')).toBe('enter a vault name');
    expect(validateVaultName('   ')).toBe('enter a vault name');
    expect(validateVaultName(' notes')).toBe('name cannot start or end with spaces');
    expect(validateVaultName('notes ')).toBe('name cannot start or end with spaces');
  });

  it('rejects hidden, trailing-dot, long and reserved names', () => {
    expect(validateVaultName('.hidden')).toBe('name cannot start with a dot');
    expect(validateVaultName('name.')).toBe('name cannot end with a dot');
    expect(validateVaultName('a'.repeat(81))).toBe('name must be 80 characters or fewer');
    for (const name of ['a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b']) {
      expect(validateVaultName(name)).toBe('name contains characters that are not allowed');
    }
    expect(validateVaultName('a\u0001b')).toBe('name contains characters that are not allowed');
  });
});
