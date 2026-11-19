import { describe, expect, it } from 'vitest';
import { normalizeUrl } from '@/shared/url';
import fixtures from '../fixtures/page-identity-v1.json';

describe('normalizeUrl: shared node page identity v1', () => {
  it.each(fixtures.cases)('$input', ({ input, expected }) => {
    expect(normalizeUrl(input)).toBe(expected);
    if(expected!==null) expect(normalizeUrl(expected)).toBe(expected);
  });
});
