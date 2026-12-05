import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { searchQuery } from '@wika/shared/search';
import { client } from '@/ui/client';
import { useStatus } from '@/ui/hooks';
import { Button, Field, Input, Notice, Identicon } from '@/ui/components';
import { Screen } from '../layout';
export function FindProfile() {
  const { data: status } = useStatus();
  const [draft, setDraft] = useState(''),
    [submitted, setSubmitted] = useState({ q: '', attempt: 0 }),
    [error, setError] = useState('');
  const result = useQuery({
    queryKey: [
      'profileSearch',
      status?.prefs.networkId,
      submitted.q,
      submitted.attempt,
    ],
    enabled: !!submitted.q,
    queryFn: () => client.request('profiles.search', { q: submitted.q }),
    retry: false,
    staleTime: 30000,
  });
  return (
    <Screen title="Find a profile">
      <p className="text-sm text-muted">
        Search public display names or enter a wallet address.
      </p>
      <form
        className="flex flex-col gap-3"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          try {
            const q = searchQuery(draft);
            setError('');
            setSubmitted((previous) => ({ q, attempt: previous.attempt + 1 }));
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        <Field label="Name or wallet address" htmlFor="profile-search">
          <Input
            id="profile-search"
            type="search"
            autoFocus
            autoComplete="off"
            maxLength={120}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Public name or wallet address"
          />
        </Field>
        <Button type="submit" busy={result.isFetching} disabled={!draft.trim()}>
          Search profiles
        </Button>
      </form>
      {(error || result.error) && (
        <Notice tone="danger">{error || result.error?.message}</Notice>
      )}
      {result.isFetching && (
        <p className="text-sm text-muted" role="status">
          Finding profiles…
        </p>
      )}
      {submitted.q && result.data && (
        <>
          <p className="text-xs text-muted">
            Names can be shared. Check the wallet address before sending WIKA.
            Newly published names may take a moment to appear.
          </p>
          {!result.data.people.length && (
            <p className="text-sm text-muted" role="status">
              No profiles found. Try an exact wallet address.
            </p>
          )}
          <ul className="flex flex-col gap-2">
            {result.data.people.map((person) => (
              <li key={person.account}>
                <Link
                  to="/profile"
                  search={{ address: person.account }}
                  className="flex min-h-14 items-center gap-3 rounded-xl border border-line bg-surface p-3 text-left focus-visible:outline-2 focus-visible:outline-brand-text"
                >
                  <Identicon address={person.account} size={36} />
                  <span className="min-w-0">
                    <strong className="block break-words text-sm">
                      {person.name ?? 'Wallet profile'}
                    </strong>
                    <span className="block break-all font-mono text-xs text-muted">
                      {person.account}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {result.data.hasMore && (
            <p className="text-xs text-muted">
              Narrow your search to see more profiles.
            </p>
          )}
        </>
      )}
    </Screen>
  );
}
