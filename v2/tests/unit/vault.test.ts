import { describe, expect, it } from 'vitest';
import { WalletError } from '@/shared/errors';
import { decryptVault, encryptVault, keyForVault, sealNewVault, setKdfParamsForTesting, DEFAULT_KDF } from '@/background/vault';

const plain = { accounts: { abc: { mnemonic: 'test words', derivePath: '' } } };

describe('vault crypto', () => {
  it('uses scrypt N=32768 in production', async () => {
    setKdfParamsForTesting(DEFAULT_KDF);
    const { vault } = await sealNewVault('correct horse', plain);
    expect(vault.kdf).toMatchObject({ name: 'scrypt', N: 32768, r: 8, p: 1 });
    expect(vault.cipher.name).toBe('AES-GCM');
    expect(JSON.stringify(vault)).not.toContain('test words');
  });

  it('round-trips with the right password', async () => {
    setKdfParamsForTesting({ N: 1024, r: 8, p: 1 });
    const { vault } = await sealNewVault('correct horse', plain);
    expect(await decryptVault(vault, keyForVault(vault, 'correct horse'))).toEqual(plain);
  });

  it('fails with WRONG_PASSWORD on the wrong password', async () => {
    setKdfParamsForTesting({ N: 1024, r: 8, p: 1 });
    const { vault } = await sealNewVault('correct horse', plain);
    await expect(decryptVault(vault, keyForVault(vault, 'wrong horse'))).rejects.toMatchObject({ code: 'WRONG_PASSWORD' });
  });

  it('detects tampering', async () => {
    setKdfParamsForTesting({ N: 1024, r: 8, p: 1 });
    const { vault, key } = await sealNewVault('pw-pw-pw-pw', plain);
    const data = vault.cipher.data;
    const flipped = (data[5] === 'A' ? 'B' : 'A');
    const tampered = { ...vault, cipher: { ...vault.cipher, data: data.slice(0, 5) + flipped + data.slice(6) } };
    await expect(decryptVault(tampered, key)).rejects.toBeInstanceOf(WalletError);
  });

  it('uses a fresh IV for every encryption', async () => {
    setKdfParamsForTesting({ N: 1024, r: 8, p: 1 });
    const { vault, key } = await sealNewVault('pw-pw-pw-pw', plain);
    const again = await encryptVault(plain, key, vault.kdf);
    expect(again.cipher.iv).not.toBe(vault.cipher.iv);
  });
});
