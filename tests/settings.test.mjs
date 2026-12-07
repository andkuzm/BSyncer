import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { addDevice, useDevice, resetDevices, installChrome } from './fakes/chrome.mjs';

installChrome();
const { getSettings, storeSettings, DEFAULT_SETTINGS } = await import('../extension/lib/settings.js');

beforeEach(() => {
  resetDevices();
  addDevice('A');
  useDevice('A');
});

test('defaults: automatic checks, startup sync and backup on close are off', async () => {
  const s = await getSettings();
  assert.deepEqual(s, DEFAULT_SETTINGS);
  assert.equal(s.pullEnabled, false);
  assert.equal(s.syncOnStartup, false);
  assert.equal(s.backupOnClose, false);
});

test('numbers are clamped to their limits', async () => {
  const s = await storeSettings({ addDelaySec: 5, deleteDelayMin: 99999, pullIntervalMin: 0, autoBackupLimit: 2.6 });
  assert.equal(s.addDelaySec, 30); // alarms can't fire sooner
  assert.equal(s.deleteDelayMin, 1440);
  assert.equal(s.pullIntervalMin, 1);
  assert.equal(s.autoBackupLimit, 3);
});

test('invalid or empty values keep the previous setting', async () => {
  await storeSettings({ addDelaySec: 120, autoBackupLimitScope: 'global' });
  const s = await storeSettings({ addDelaySec: '', autoBackupLimitScope: 'everywhere', backupOnClose: 'yes' });
  assert.equal(s.addDelaySec, 120);
  assert.equal(s.autoBackupLimitScope, 'global');
  assert.equal(s.backupOnClose, false);
});

test('booleans and choices are stored', async () => {
  const s = await storeSettings({ pullEnabled: true, syncOnStartup: true, backupOnClose: true, autoBackupLimitScope: 'global' });
  assert.equal(s.pullEnabled, true);
  assert.equal(s.syncOnStartup, true);
  assert.equal(s.backupOnClose, true);
  assert.equal(s.autoBackupLimitScope, 'global');
  assert.deepEqual(await getSettings(), s);
});
