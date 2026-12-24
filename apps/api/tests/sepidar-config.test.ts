import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decryptSepidarPassword, encryptSepidarPassword, isSepidarSettingKey, splitServer } from '../src/services/sepidar/config.js';

test('the Sepidar password is stored encrypted and reads back', () => {
  const secret = 'p@ss;word="x"';
  const stored = encryptSepidarPassword(secret);
  assert.ok(stored.startsWith('enc:v1:'));
  assert.ok(!stored.includes(secret));
  assert.notEqual(encryptSepidarPassword(secret), stored);
  assert.equal(decryptSepidarPassword(stored), secret);
  assert.equal(decryptSepidarPassword(stored.slice(0, -2) + 'AA'), '');
  assert.equal(decryptSepidarPassword('plain'), '');
});

test('server box accepts host,port, host:port and tcp: prefixes', () => {
  assert.deepEqual(splitServer('db.example.com,30179', null), { host: 'db.example.com', port: 30179 });
  assert.deepEqual(splitServer('tcp:db.example.com:1433', null), { host: 'db.example.com', port: 1433 });
  assert.deepEqual(splitServer('db.example.com', 2000), { host: 'db.example.com', port: 2000 });
  assert.deepEqual(splitServer(' db.example.com ', 0), { host: 'db.example.com', port: null });
});

test('Sepidar keys are kept out of the generic settings screen', () => {
  assert.ok(isSepidarSettingKey('sepidar_host'));
  assert.ok(isSepidarSettingKey('private_sepidar_password'));
  assert.ok(!isSepidarSettingKey('private_sms_config_rastinPassword'));
  assert.ok(!isSepidarSettingKey('site_name'));
});
