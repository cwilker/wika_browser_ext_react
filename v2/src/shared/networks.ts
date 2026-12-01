/** Shown next to the network name wherever the user signs, so mainnet is never a surprise. */
export type NetworkKind = 'mainnet' | 'testnet' | 'local' | 'custom';

export type Network = {
  id: string;
  name: string;
  kind: NetworkKind;
  endpoints: string[];
  ss58Prefix: number;
  /** Used until the chain reports its own registry values. */
  decimals: number;
  symbol: string;
  /** Faucet or exchange page for the Buy button. */
  buyUrl?: string;
};

// OPEN QUESTION (spec): confirm default endpoints and SS58 prefix with the Wika
// chain team before release. Legacy accounts were created with the generic
// Substrate prefix (42), so that stays the default.
export const NETWORKS: Network[] = [
  {
    id: 'wika-pilot',
    name: 'Wika Pilot Testnet',
    kind: 'testnet',
    endpoints: ['wss://rpc.wikapilot.com'],
    ss58Prefix: 42,
    decimals: 12,
    symbol: 'WIKA',
  },
  {
    id: 'wika-testnet',
    name: 'Wika Testnet',
    kind: 'testnet',
    endpoints: ['wss://testnode3.wika.network:443'],
    ss58Prefix: 42,
    decimals: 12,
    symbol: 'WIKA',
    buyUrl: 'https://www.wika.network',
  },
  {
    id: 'local',
    name: 'Local node',
    kind: 'local',
    endpoints: ['ws://127.0.0.1:9944'],
    ss58Prefix: 42,
    decimals: 12,
    symbol: 'WIKA',
  },
];

export const DEFAULT_NETWORK_ID = 'wika-pilot';
export const WIKA_SS58_PREFIX = 42;

export const CUSTOM_NETWORK_PREFIX = 'custom:';

/** Resolve a network id, including `custom:<endpoint>` ids for user endpoints. */
export function getNetwork(id: string): Network {
  if (id.startsWith(CUSTOM_NETWORK_PREFIX)) {
    const endpoint = id.slice(CUSTOM_NETWORK_PREFIX.length);
    return {
      id,
      name: endpoint.replace(/^wss?:\/\//, ''),
      kind: isLocalEndpoint(endpoint) ? 'local' : 'custom',
      endpoints: [endpoint],
      ss58Prefix: WIKA_SS58_PREFIX,
      decimals: 12,
      symbol: 'WIKA',
    };
  }
  return NETWORKS.find((n) => n.id === id) ?? NETWORKS[0]!;
}

/** A node on this machine: a dev chain, never real value. */
export function isLocalEndpoint(endpoint: string): boolean {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(endpoint).hostname);
  } catch {
    return false;
  }
}

export function isValidEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'ws:' || url.protocol === 'wss:';
  } catch {
    return false;
  }
}

/** Block explorer link; polkadot.js apps works for any Substrate endpoint. */
export function explorerBlockUrl(endpoint: string, blockHash: string): string {
  return `https://polkadot.js.org/apps/?rpc=${encodeURIComponent(endpoint)}#/explorer/query/${blockHash}`;
}
