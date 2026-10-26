import { useEffect, useState } from 'react';
import { cn } from './cn';

type Result = { score: 0 | 1 | 2 | 3 | 4; warning: string };

let loader: Promise<(pw: string) => Result> | null = null;

/** zxcvbn and its dictionaries are large, so they load only on password screens. */
function loadZxcvbn() {
  loader ??= Promise.all([import('@zxcvbn-ts/core'), import('@zxcvbn-ts/language-common')]).then(([core, common]) => {
    const factory = new core.ZxcvbnFactory({
      dictionary: common.dictionary,
      graphs: common.adjacencyGraphs,
    });
    return (pw: string) => {
      const r = factory.check(pw);
      return { score: r.score as Result['score'], warning: r.feedback.warning ?? '' };
    };
  });
  return loader;
}

const LABELS = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'];
const COLORS = ['bg-danger', 'bg-danger', 'bg-warn', 'bg-ok', 'bg-ok'];

export function PasswordStrength({ password }: { password: string }) {
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    let active = true;
    if (!password) {
      setResult(null);
      return;
    }
    void loadZxcvbn().then((check) => active && setResult(check(password)));
    return () => {
      active = false;
    };
  }, [password]);

  if (!result) return null;
  return (
    <div className="flex flex-col gap-1" aria-live="polite">
      <div className="flex gap-1">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={cn('h-1 flex-1 rounded-full', i < Math.max(result.score, 1) ? COLORS[result.score] : 'bg-line')} />
        ))}
      </div>
      <p className="text-xs text-muted">
        {LABELS[result.score]}
        {result.warning ? ` · ${result.warning}` : ''}
      </p>
    </div>
  );
}
