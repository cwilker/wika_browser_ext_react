import { useConnection } from '@/ui/hooks';
import { formatAmount } from '@/shared/units';

/** Format planck strings with the connected chain's decimals and symbol. */
export function useFormat() {
  const { data } = useConnection();
  const decimals = data?.decimals ?? 12;
  const symbol = data?.symbol ?? 'WIKA';
  return {
    decimals,
    symbol,
    amount: (value: string | bigint | undefined | null, maxFraction = 4) =>
      value == null ? '—' : formatAmount(BigInt(value), decimals, symbol, maxFraction),
  };
}
