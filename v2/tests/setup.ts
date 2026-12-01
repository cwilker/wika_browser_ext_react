import '@testing-library/jest-dom/vitest';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeAll, beforeEach } from 'vitest';

beforeAll(async () => {
  await cryptoWaitReady();
});

beforeEach(() => {
  fakeBrowser.reset();
  // Not implemented by the fake browser.
  fakeBrowser.action.openPopup = async () => {};
  fakeBrowser.runtime.getManifest = () => ({ manifest_version: 3, name: 'Wika Wallet', version: '2.0.0' });
});
