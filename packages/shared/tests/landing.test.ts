import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_LANDING_CONFIG, landingConfigSchema, parseLandingConfig, yaldaOnlyUntil } from '../src/landing.ts';

test('default landing config is valid', () => {
  assert.equal(landingConfigSchema.safeParse(DEFAULT_LANDING_CONFIG).success, true);
});

test('missing or broken landing settings fall back to the defaults', () => {
  assert.deepEqual(parseLandingConfig(null), DEFAULT_LANDING_CONFIG);
  assert.deepEqual(parseLandingConfig('{not json'), DEFAULT_LANDING_CONFIG);
  assert.deepEqual(parseLandingConfig(JSON.stringify({ version: 1 })), DEFAULT_LANDING_CONFIG);
});

test('saved landing settings are read back', () => {
  const saved = { ...DEFAULT_LANDING_CONFIG, partnersSkipLanding: false, sections: DEFAULT_LANDING_CONFIG.sections.slice(0, 2) };
  assert.deepEqual(parseLandingConfig(JSON.stringify(saved)), saved);
});

test('duplicate section ids are rejected', () => {
  const twice = { ...DEFAULT_LANDING_CONFIG, sections: [DEFAULT_LANDING_CONFIG.sections[0], DEFAULT_LANDING_CONFIG.sections[0]] };
  assert.equal(landingConfigSchema.safeParse(twice).success, false);
});

test('the Yalda-only switch is read from the raw landing setting and survives a save', () => {
  const until = '2026-12-12T16:30:00.000Z';
  assert.equal(yaldaOnlyUntil(null), null);
  assert.equal(yaldaOnlyUntil('{not json'), null);
  assert.equal(yaldaOnlyUntil(JSON.stringify({ ...DEFAULT_LANDING_CONFIG, yaldaOnlyUntil: null })), null);
  assert.equal(yaldaOnlyUntil(JSON.stringify({ ...DEFAULT_LANDING_CONFIG, yaldaOnlyUntil: until })), Date.parse(until));
  // Even a landing config that no longer validates keeps the switch.
  assert.equal(yaldaOnlyUntil(JSON.stringify({ version: 1, yaldaOnlyUntil: until })), Date.parse(until));
  assert.equal(parseLandingConfig(JSON.stringify({ ...DEFAULT_LANDING_CONFIG, yaldaOnlyUntil: until })).yaldaOnlyUntil, until);
});
