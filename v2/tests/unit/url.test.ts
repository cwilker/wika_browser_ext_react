import { describe, expect, it } from 'vitest';
import { normalizeUrl } from '@/shared/url';

describe('normalizeUrl', () => {
  it.each([
    ['https://Example.COM/', 'https://example.com/'],
    ['HTTPS://example.com', 'https://example.com/'],
    ['https://example.com:443/a', 'https://example.com/a'],
    ['http://example.com:80/a', 'http://example.com/a'],
    ['https://example.com:8443/a', 'https://example.com:8443/a'],
    ['https://example.com/a/#section', 'https://example.com/a'],
    ['https://example.com/a/', 'https://example.com/a'],
    ['https://example.com/a//', 'https://example.com/a'],
    ['https://example.com/Path/Case', 'https://example.com/Path/Case'],
    ['https://example.com/a?utm_source=x&id=7&UTM_medium=y', 'https://example.com/a?id=7'],
    ['https://example.com/a?fbclid=1&gclid=2', 'https://example.com/a'],
    ['https://example.com/a?b=2&a=1', 'https://example.com/a?b=2&a=1'],
    ['https://example.com/search?q=hello world', 'https://example.com/search?q=hello+world'],
    ['  https://example.com/a  ', 'https://example.com/a'],
    ['https://www.example.com/', 'https://www.example.com/'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeUrl(input)).toBe(expected);
  });

  it.each(['chrome://extensions', 'file:///etc/passwd', 'about:blank', 'not a url', '', 'javascript:alert(1)'])(
    'rejects %s',
    (input) => {
      expect(normalizeUrl(input)).toBeNull();
    },
  );

  it('is idempotent', () => {
    const once = normalizeUrl('https://Example.com:443/a/?utm_x=1&b=2#f')!;
    expect(normalizeUrl(once)).toBe(once);
  });
});
