import { describe, expect, it } from 'vitest';
import { decodeDispatchError, serializeError, WalletError } from '@/shared/errors';

const registry = {
  findMetaError: () => ({ section: 'likes', name: 'NotEnoughBalance', docs: ['Balance is too low', 'to like.'] }),
};

describe('decodeDispatchError', () => {
  it('decodes module errors', () => {
    const err = { isModule: true, asModule: {}, toString: () => 'Module' };
    expect(decodeDispatchError(err, registry)).toBe('likes.NotEnoughBalance: Balance is too low to like.');
  });

  it('checks isModule before asModule', () => {
    const err = {
      isModule: false,
      get asModule(): unknown {
        throw new Error('not a module error');
      },
      toString: () => 'BadOrigin',
    };
    expect(decodeDispatchError(err, registry)).toBe('BadOrigin');
  });

  it('falls back when metadata lookup fails', () => {
    const err = { isModule: true, asModule: {}, toString: () => '{"index":8,"error":"0x01"}' };
    expect(decodeDispatchError(err, { findMetaError: () => { throw new Error('x'); } })).toBe('{"index":8,"error":"0x01"}');
  });
});

describe('serializeError', () => {
  it('keeps wallet error codes', () => {
    expect(serializeError(new WalletError('LOCKED', 'Locked'))).toEqual({ code: 'LOCKED', message: 'Locked', data: undefined });
  });
  it('maps unknown errors to INTERNAL', () => {
    expect(serializeError(new Error('boom'))).toEqual({ code: 'INTERNAL', message: 'boom' });
    expect(serializeError('str')).toEqual({ code: 'INTERNAL', message: 'str' });
  });
});
