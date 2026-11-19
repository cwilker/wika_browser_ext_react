import { describe, expect, it } from 'vitest';
import { explorerBlockUrl, getNetwork, isValidEndpoint, NETWORKS } from '@/shared/networks';

describe('networks', () => {
  it('resolves built-in and custom networks', () => {
    expect(getNetwork('local').endpoints).toEqual(['ws://127.0.0.1:9944']);
    expect(getNetwork('unknown')).toBe(NETWORKS[0]);
    expect(getNetwork('custom:wss://node.example:443')).toMatchObject({
      name: 'node.example:443',
      endpoints: ['wss://node.example:443'],
      ss58Prefix: 42,
    });
  });

  it('labels each network with its kind, so signing screens can say which chain it is', () => {
    expect(getNetwork('wika-testnet').kind).toBe('testnet');
    expect(getNetwork('custom:ws://127.0.0.1:9945').kind).toBe('local');
    expect(getNetwork('custom:ws://localhost:9944').kind).toBe('local');
    expect(getNetwork('custom:wss://node.example:443').kind).toBe('custom');
  });

  it('accepts only websocket endpoints', () => {
    expect(isValidEndpoint('wss://a.b')).toBe(true);
    expect(isValidEndpoint('ws://127.0.0.1:9944')).toBe(true);
    expect(isValidEndpoint('https://a.b')).toBe(false);
    expect(isValidEndpoint('nope')).toBe(false);
  });

  it('builds explorer links for any endpoint', () => {
    expect(explorerBlockUrl('wss://a.b:443', '0xabc')).toBe(
      'https://polkadot.js.org/apps/?rpc=wss%3A%2F%2Fa.b%3A443#/explorer/query/0xabc',
    );
  });
});
