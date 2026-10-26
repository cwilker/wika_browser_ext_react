// @vitest-environment happy-dom
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SeedConfirm } from '@/popup/screens/onboarding';
import { renderScreen } from './render';

vi.mock('@/ui/client', async () => {
  const { createFakeClient } = await import('./fake-client');
  return { client: createFakeClient(), ClientError: Error };
});

const WORDS = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima'.split(' ');

async function slots() {
  return (await screen.findAllByRole('button', { name: /Word number/ })).map((el) => Number(el.getAttribute('aria-label')!.match(/\d+/)![0]));
}

describe('SeedConfirm', () => {
  it('keeps Next disabled until all three words are correct', async () => {
    const user = userEvent.setup();
    const onConfirmed = vi.fn();
    renderScreen(<SeedConfirm words={WORDS} onConfirmed={onConfirmed} onBack={() => {}} />);

    const next = await screen.findByRole('button', { name: 'Next' });
    expect(next).toBeDisabled();
    const positions = await slots();
    expect(positions).toHaveLength(3);

    const choices = within(screen.getByLabelText('Word choices'));
    for (const pos of positions) {
      expect(next).toBeDisabled();
      await user.click(choices.getByRole('button', { name: WORDS[pos - 1] }));
    }
    expect(next).toBeEnabled();
    await user.click(next);
    expect(onConfirmed).toHaveBeenCalledOnce();
  });

  it('flags wrong answers and lets the user fix them', async () => {
    const user = userEvent.setup();
    renderScreen(<SeedConfirm words={WORDS} onConfirmed={() => {}} onBack={() => {}} />);
    const positions = await slots();
    const choices = within(screen.getByLabelText('Word choices'));
    const wrong = WORDS.find((_, i) => !positions.includes(i + 1))!;

    await user.click(choices.getByRole('button', { name: wrong }));
    for (const pos of positions.slice(1)) await user.click(choices.getByRole('button', { name: WORDS[pos - 1] }));
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('do not match');

    // Tapping the wrong slot clears it; then pick the right word.
    await user.click(screen.getByRole('button', { name: `Word number ${positions[0]}` }));
    await user.click(choices.getByRole('button', { name: WORDS[positions[0]! - 1] }));
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  });
});
