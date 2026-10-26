import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { RequestPayload, RequestType, ResponseMap, Topic, TopicDataMap, TopicParams } from '@/shared/messages';
import { client, type ClientError } from './client';

/**
 * Background subscriptions surfaced as TanStack Query data: components get
 * caching and loading states, and the popup never awaits the network to paint.
 */
export function useTopic<T extends Topic>(topic: T, params: TopicParams<T>, enabled = true) {
  const queryClient = useQueryClient();
  const key = ['topic', topic, params] as const;
  const keyHash = JSON.stringify(key);
  const [error, setError] = useState<ClientError | null>(null);

  useEffect(() => {
    if (!enabled) return;
    setError(null);
    return client.subscribe(
      topic,
      params,
      (data) => queryClient.setQueryData(key, data),
      (err) => setError(err),
    );
    // keyHash covers topic and params.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyHash, enabled]);

  const query = useQuery<TopicDataMap[T]>({
    queryKey: key,
    queryFn: () => new Promise<never>(() => {}),
    enabled: false,
    staleTime: Infinity,
  });
  return { data: query.data, error, isPending: query.data === undefined && !error };
}

export function useRequest<T extends RequestType>(type: T) {
  return useMutation<ResponseMap[T], ClientError, RequestPayload<T>>({
    mutationFn: (payload) => client.request(type, payload),
  });
}

export function useStatus() {
  return useTopic('status', {});
}

export function useConnection() {
  return useTopic('connection', {});
}

export function useSelectedAccount() {
  const { data } = useStatus();
  if (!data) return undefined;
  return data.accounts.find((a) => a.id === data.prefs.selectedAccount) ?? data.accounts[0];
}
