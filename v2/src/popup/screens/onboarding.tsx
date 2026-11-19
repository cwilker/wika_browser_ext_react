import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { PASSWORD_MIN_LENGTH } from '@/shared/messages';
import { shortAddress } from '@/shared/units';
import { client, type ClientError } from '@/ui/client';
import { Button, Card, CopyButton, Field, FileInput, Identicon, Input, Notice, Spinner, Textarea } from '@/ui/components';
import { cn } from '@/ui/cn';
import { Icon, Logo, type IconName } from '@/ui/icons';
import { useRequest, useStatus } from '@/ui/hooks';
import { PasswordStrength } from '@/ui/PasswordStrength';
import { Screen } from '../layout';

const HOW_IT_WORKS: { icon: IconName; title: string; body: string }[] = [
  { icon: 'like', title: 'A like is a payment', body: 'Each like is a small WIKA payment, made on-chain from this wallet.' },
  {
    icon: 'split',
    title: 'It is split, in the open',
    body: "Between the page's owner, the page that sent you there, and the people who liked it before you.",
  },
  {
    icon: 'repay',
    title: 'Later likes pay you back',
    body: 'People who like the page after you repay you, front of the queue first. Not guaranteed, so like early and well.',
  },
];

export function Welcome() {
  const navigate = useNavigate();
  return (
    <Screen>
      <div className="flex flex-1 flex-col justify-center gap-5">
        <div className="flex flex-col items-center gap-3 text-center">
          <Logo size={52} />
          <h1 className="text-2xl font-bold">Welcome to Wika</h1>
          <p className="text-sm text-muted">Find good pages, reward the people behind them, and earn when others follow.</p>
        </div>
        <ul className="flex flex-col gap-3">
          {HOW_IT_WORKS.map((step) => (
            <li key={step.title} className="flex gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand-text">
                <Icon name={step.icon} />
              </span>
              <span>
                <span className="block text-sm font-semibold">{step.title}</span>
                <span className="block text-xs leading-relaxed text-muted">{step.body}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col gap-2">
        <Button block onClick={() => navigate({ to: '/password', search: { next: 'create' } })}>
          Create new account
        </Button>
        <Button block variant="secondary" onClick={() => navigate({ to: '/password', search: { next: 'import' } })}>
          Import existing account
        </Button>
      </div>
    </Screen>
  );
}

/** Shown when the vault exists but holds no accounts (e.g. setup was abandoned). */
export function Start() {
  const navigate = useNavigate();
  return (
    <Screen title="Add an account" back={false}>
      <p className="text-sm text-muted">Your wallet is set up. Add an account to start liking pages.</p>
      <Button block onClick={() => navigate({ to: '/create' })}>
        Create new account
      </Button>
      <Button block variant="secondary" onClick={() => navigate({ to: '/import' })}>
        Import existing account
      </Button>
    </Screen>
  );
}

const passwordSchema = z
  .object({
    password: z.string().min(PASSWORD_MIN_LENGTH, `At least ${PASSWORD_MIN_LENGTH} characters`),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });

export function SetPassword({ next }: { next: 'create' | 'import' }) {
  const navigate = useNavigate();
  const create = useRequest('vault.create');
  const form = useForm<z.infer<typeof passwordSchema>>({ resolver: zodResolver(passwordSchema), mode: 'onChange' });
  const password = form.watch('password') ?? '';

  return (
    <Screen title="Set a password">
      <form
        className="flex flex-1 flex-col gap-4"
        onSubmit={form.handleSubmit(async ({ password }) => {
          await create.mutateAsync({ password });
          await navigate({ to: next === 'create' ? '/create' : '/import' });
        })}
      >
        <p className="text-sm text-muted">This password unlocks Wika Wallet on this browser.</p>
        <Field label="Password" htmlFor="pw" error={form.formState.errors.password?.message}>
          <Input id="pw" type="password" autoFocus autoComplete="new-password" {...form.register('password')} />
        </Field>
        <PasswordStrength password={password} />
        <Field label="Confirm password" htmlFor="pw2" error={form.formState.errors.confirm?.message}>
          <Input id="pw2" type="password" autoComplete="new-password" {...form.register('confirm')} />
        </Field>
        <Notice tone="warn">
          Wika cannot recover this password. If you forget it, you will need your recovery phrase to restore your
          accounts.
        </Notice>
        {create.error && <Notice tone="danger">{create.error.message}</Notice>}
        <div className="mt-auto">
          <Button block type="submit" busy={create.isPending} disabled={!form.formState.isValid}>
            Continue
          </Button>
        </div>
      </form>
    </Screen>
  );
}

// ---- Create ------------------------------------------------------------------

const CONFIRM_COUNT = 3;

function pickPositions(total: number): number[] {
  const all = Array.from({ length: total }, (_, i) => i);
  const picked: number[] = [];
  const random = crypto.getRandomValues(new Uint32Array(CONFIRM_COUNT));
  for (let i = 0; i < CONFIRM_COUNT; i++) picked.push(all.splice(random[i]! % all.length, 1)[0]!);
  return picked.sort((a, b) => a - b);
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  const random = crypto.getRandomValues(new Uint32Array(out.length));
  for (let i = out.length - 1; i > 0; i--) {
    const j = random[i]! % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function SeedConfirm({ words, onConfirmed, onBack }: { words: string[]; onConfirmed: () => void; onBack: () => void }) {
  const positions = useMemo(() => pickPositions(words.length), [words]);
  const chips = useMemo(() => shuffle(words.map((w, i) => ({ word: w, key: i }))), [words]);
  const [answers, setAnswers] = useState<(string | null)[]>(() => positions.map(() => null));
  const active = answers.findIndex((a) => a === null);
  const allCorrect = answers.every((a, i) => a === words[positions[i]!]);

  return (
    <Screen title="Confirm your phrase" back={false}>
      <p className="text-sm text-muted">Tap the words that match each position to show you saved your phrase.</p>
      <div className="flex flex-col gap-2">
        {positions.map((pos, i) => {
          const answer = answers[i];
          const wrong = answer !== null && answer !== words[pos];
          return (
            <button
              type="button"
              key={pos}
              onClick={() => setAnswers((prev) => prev.map((a, j) => (j === i ? null : a)))}
              className={cn(
                'flex items-center justify-between rounded-xl border px-3 py-2 text-left text-sm',
                i === active ? 'border-brand-text' : 'border-line',
                wrong && 'border-danger',
              )}
              aria-label={`Word number ${pos + 1}`}
            >
              <span className="text-muted">Word #{pos + 1}</span>
              <span className={cn('font-mono', wrong && 'text-danger')}>{answer ?? '…'}</span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-2" aria-label="Word choices">
        {chips.map(({ word, key }) => (
          <button
            type="button"
            key={key}
            disabled={active === -1}
            onClick={() => setAnswers((prev) => prev.map((a, j) => (j === active ? word : a)))}
            className="rounded-full border border-line bg-surface px-3 py-1 font-mono text-xs hover:border-brand-text focus-visible:outline-2 focus-visible:outline-brand-text disabled:opacity-50"
          >
            {word}
          </button>
        ))}
      </div>
      {answers.every((a) => a !== null) && !allCorrect && (
        <Notice tone="danger">Some words do not match. Tap a word above to change it.</Notice>
      )}
      <div className="mt-auto flex gap-2">
        <Button variant="secondary" onClick={onBack}>
          Back
        </Button>
        <Button block disabled={!allCorrect} onClick={onConfirmed}>
          Next
        </Button>
      </div>
    </Screen>
  );
}

function SeedShow({ mnemonic, onNext }: { mnemonic: string; onNext: () => void }) {
  const [revealed, setRevealed] = useState(false);
  const words = mnemonic.split(' ');
  return (
    <Screen title="Your recovery phrase">
      <p className="text-sm text-muted">
        Write these {words.length} words down in order and keep them somewhere safe. Anyone with this phrase controls
        your account.
      </p>
      <div className="relative">
        <ol className={cn('grid grid-cols-3 gap-2 rounded-2xl border border-line bg-surface p-3', !revealed && 'select-none blur-md')} aria-hidden={!revealed}>
          {words.map((w, i) => (
            <li key={i} className="rounded-lg bg-bg px-2 py-1 font-mono text-xs">
              <span className="text-muted">{i + 1}.</span> {w}
            </li>
          ))}
        </ol>
        {!revealed && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Button variant="secondary" onClick={() => setRevealed(true)}>
              Reveal phrase
            </Button>
          </div>
        )}
      </div>
      {revealed && <CopyButton text={mnemonic} label="Copy to clipboard" sensitive className="self-start" />}
      <Notice tone="warn">Never share your phrase. Wika will never ask for it.</Notice>
      <div className="mt-auto">
        <Button block disabled={!revealed} onClick={onNext}>
          I have saved it
        </Button>
      </div>
    </Screen>
  );
}

export function NameAccount({
  preview,
  busy,
  error,
  onSave,
}: {
  preview: { address: string } | null;
  busy: boolean;
  error?: string;
  onSave: (name: string) => void;
}) {
  const { data: status } = useStatus();
  const [name, setName] = useState('');
  const defaultName = `Account ${(status?.accounts.length ?? 0) + 1}`;
  const trimmed = name.trim() || defaultName;
  return (
    <Screen title="Name your account" back={false}>
      <form
        className="flex flex-1 flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(trimmed);
        }}
      >
        {preview && (
          <Card className="flex items-center gap-3">
            <Identicon address={preview.address} size={40} />
            <div className="min-w-0">
              <p className="font-semibold">{trimmed}</p>
              <p className="truncate font-mono text-xs text-muted" title={preview.address}>
                {shortAddress(preview.address, 10)}
              </p>
            </div>
          </Card>
        )}
        <Field label="Account name" htmlFor="name" error={trimmed.length > 32 ? 'At most 32 characters' : undefined}>
          <Input id="name" autoFocus placeholder={defaultName} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="mt-auto">
          <Button block type="submit" busy={busy} disabled={trimmed.length > 32}>
            Save account
          </Button>
        </div>
      </form>
    </Screen>
  );
}

export function CreateFlow() {
  const navigate = useNavigate();
  // The phrase lives only in this component's state and is dropped on unmount.
  const [mnemonic, setMnemonic] = useState<string | null>(null);
  const [step, setStep] = useState<'show' | 'confirm' | 'name'>('show');
  const [preview, setPreview] = useState<{ address: string } | null>(null);
  const add = useRequest('account.add');

  useEffect(() => {
    let active = true;
    void client.request('account.generateMnemonic', {}).then(({ mnemonic }) => {
      if (!active) return;
      setMnemonic(mnemonic);
      void client.request('account.preview', { mnemonic }).then((p) => active && setPreview(p));
    });
    return () => {
      active = false;
    };
  }, []);

  if (!mnemonic) {
    return (
      <Screen title="Your recovery phrase">
        <div className="flex flex-1 items-center justify-center">
          <Spinner />
        </div>
      </Screen>
    );
  }
  if (step === 'show') return <SeedShow mnemonic={mnemonic} onNext={() => setStep('confirm')} />;
  if (step === 'confirm')
    return <SeedConfirm words={mnemonic.split(' ')} onBack={() => setStep('show')} onConfirmed={() => setStep('name')} />;
  return (
    <NameAccount
      preview={preview}
      busy={add.isPending}
      error={add.error?.message}
      onSave={async (name) => {
        await add.mutateAsync({ source: 'generated', name, mnemonic });
        setMnemonic(null);
        await navigate({ to: '/home' });
      }}
    />
  );
}

// ---- Import ------------------------------------------------------------------

type ImportSource = { kind: 'mnemonic'; mnemonic: string } | { kind: 'json'; json: unknown; password: string };

function usePreview(source: ImportSource | null) {
  const [state, setState] = useState<{ address?: string; error?: string; loading: boolean }>({ loading: false });
  const key = source ? JSON.stringify(source) : '';
  useEffect(() => {
    if (!source) {
      setState({ loading: false });
      return;
    }
    let active = true;
    setState({ loading: true });
    const timer = setTimeout(() => {
      const payload = source.kind === 'mnemonic' ? { mnemonic: source.mnemonic } : { json: source.json, password: source.password };
      client
        .request('account.preview', payload)
        .then((p) => active && setState({ address: p.address, loading: false }))
        .catch((e: ClientError) => active && setState({ error: e.message, loading: false }));
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // key covers source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

const WORD_COUNTS = [12, 15, 18, 21, 24];

export function ImportFlow() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<'phrase' | 'json'>('phrase');
  const [phrase, setPhrase] = useState('');
  const [json, setJson] = useState<{ value: unknown; name: string } | null>(null);
  const [jsonError, setJsonError] = useState<string>();
  const [jsonPassword, setJsonPassword] = useState('');
  const [step, setStep] = useState<'source' | 'name'>('source');
  const add = useRequest('account.add');

  const wordCount = phrase.trim() ? phrase.trim().split(/\s+/).length : 0;
  const source: ImportSource | null =
    tab === 'phrase'
      ? WORD_COUNTS.includes(wordCount)
        ? { kind: 'mnemonic', mnemonic: phrase }
        : null
      : json && jsonPassword
        ? { kind: 'json', json: json.value, password: jsonPassword }
        : null;
  const preview = usePreview(source);

  if (step === 'name' && source && preview.address) {
    return (
      <NameAccount
        preview={{ address: preview.address }}
        busy={add.isPending}
        error={add.error?.message}
        onSave={async (name) => {
          await add.mutateAsync(
            source.kind === 'mnemonic'
              ? { source: 'mnemonic', name, mnemonic: source.mnemonic }
              : { source: 'json', name, json: source.json, password: source.password },
          );
          await navigate({ to: '/home' });
        }}
      />
    );
  }

  const phraseError =
    tab === 'phrase' && wordCount > 0 && !WORD_COUNTS.includes(wordCount)
      ? `${wordCount} words — a phrase has 12, 15, 18, 21 or 24`
      : preview.error;

  return (
    <Screen title="Import account">
      <div role="tablist" className="grid grid-cols-2 rounded-xl bg-bg p-1 text-sm">
        {(['phrase', 'json'] as const).map((t) => (
          <button
            key={t}
            role="tab"
            type="button"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn(
              'rounded-lg py-1.5 font-medium focus-visible:outline-2 focus-visible:outline-brand-text',
              tab === t ? 'bg-surface shadow-sm' : 'text-muted hover:text-fg',
            )}
          >
            {t === 'phrase' ? 'Recovery phrase' : 'JSON backup'}
          </button>
        ))}
      </div>

      {tab === 'phrase' ? (
        <Field label="Recovery phrase" htmlFor="phrase" error={phraseError} hint="Separate words with spaces.">
          <Textarea
            id="phrase"
            rows={4}
            autoFocus
            spellCheck={false}
            autoComplete="off"
            value={phrase}
            aria-invalid={!!phraseError}
            onChange={(e) => setPhrase(e.target.value)}
          />
        </Field>
      ) : (
        <>
          <Field label="Backup file" htmlFor="file" error={jsonError}>
            <FileInput
              id="file"
              accept="application/json,.json"
              fileName={json?.name}
              onFile={async (file) => {
                setJsonError(undefined);
                setJson(null);
                if (!file) return;
                try {
                  setJson({ value: JSON.parse(await file.text()), name: file.name });
                } catch {
                  setJsonError('That file is not valid JSON');
                }
              }}
            />
          </Field>
          <Field label="Backup password" htmlFor="jsonpw" error={json && jsonPassword ? preview.error : undefined}>
            <Input id="jsonpw" type="password" value={jsonPassword} onChange={(e) => setJsonPassword(e.target.value)} />
          </Field>
        </>
      )}

      {preview.loading && <Spinner className="h-4 w-4 text-muted" />}
      {preview.address && (
        <Card className="flex items-center gap-3">
          <Identicon address={preview.address} />
          <p className="truncate font-mono text-xs">{preview.address}</p>
        </Card>
      )}
      <div className="mt-auto">
        <Button block disabled={!preview.address} onClick={() => setStep('name')}>
          Continue
        </Button>
      </div>
    </Screen>
  );
}
