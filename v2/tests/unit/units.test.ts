import { describe, expect, it } from 'vitest';
import { formatAmount, formatUnits, parseUnits, shortAddress } from '@/shared/units';

describe('formatUnits', () => {
  it.each([
    [0n, '0'],
    [1n, '0'],
    [1_000_000_000_000n, '1'],
    [1_500_000_000_000n, '1.5'],
    [1_234_567_890_000n, '1.2345'],
    [32_000_200_000_000_000n, '32,000.2'],
    [-2_000_000_000_000n, '-2'],
    [2n ** 128n, '340,282,366,920,938,463,463,374,607.4317'],
  ])('%s', (value, expected) => {
    expect(formatUnits(value, 12)).toBe(expected);
  });

  it('respects maxFraction', () => {
    expect(formatUnits(1_234_567_890_123n, 12, 12)).toBe('1.234567890123');
  });

  it('formats with symbol', () => {
    expect(formatAmount(5_000_000_000_000n, 12, 'WIKA')).toBe('5 WIKA');
  });
});

describe('parseUnits', () => {
  it.each([
    ['1', 1_000_000_000_000n],
    ['0.5', 500_000_000_000n],
    ['.5', 500_000_000_000n],
    ['1,000', 1_000_000_000_000_000n],
    ['0.000000000001', 1n],
  ])('%s', (input, expected) => {
    expect(parseUnits(input, 12)).toBe(expected);
  });

  it.each(['', 'abc', '1.2.3', '-1', '0.0000000000001', '1e5'])('rejects %s', (input) => {
    expect(parseUnits(input, 12)).toBeNull();
  });

  it('round-trips', () => {
    expect(formatUnits(parseUnits('123.4567', 12)!, 12)).toBe('123.4567');
  });
});

describe('shortAddress', () => {
  it('shortens long addresses', () => {
    expect(shortAddress('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY')).toBe('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY'.slice(0, 6) + '…' + 'GKutQY');
  });
  it('keeps short strings', () => {
    expect(shortAddress('abc')).toBe('abc');
  });
});
