import test from 'node:test';
import assert from 'node:assert/strict';
import { isCommandReceiptPath, finishedBundleReceipt, finishedBundleStillValid, inputDriftHint, cocoaPodsLocale } from './product-flow.mjs';

// #864: a real pass was misreported as a hard failure because this matcher
// required a literal "commands-" prefix, but Maestro 2.12.1 writes a bare
// commands.json (confirmed via its own manifest.json COMMAND_METADATA entry).
test('isCommandReceiptPath matches both the bare and suffixed Maestro command-receipt filename', () => {
  assert.equal(isCommandReceiptPath('/evidence/chain-menu-serving/2026-11-14_011533/chain-menu-serving/commands.json'), true);
  assert.equal(isCommandReceiptPath('commands.json'), true);
  assert.equal(isCommandReceiptPath('/evidence/active-setup/commands-fixture.json'), true);
  assert.equal(isCommandReceiptPath('commands-1699999999.json'), true);
});

test('isCommandReceiptPath rejects unrelated files, including near-miss names', () => {
  assert.equal(isCommandReceiptPath('/evidence/manifest.json'), false);
  assert.equal(isCommandReceiptPath('/evidence/commands.jsonl'), false);
  assert.equal(isCommandReceiptPath('/evidence/precommands.json'), false);
  assert.equal(isCommandReceiptPath('/evidence/commands/report.json'), false);
});

test('#1111: finish-time bundle check survives a stopped Metro only for identical JS and config', () => {
  const report = { bundleHash: 'b1' };
  report.finishedBundleCheck = finishedBundleReceipt(report, 'js1', 'cfg1');
  assert.equal(finishedBundleStillValid(report, 'js1', 'cfg1'), true);
  assert.equal(finishedBundleStillValid(report, 'js2', 'cfg1'), false, 'changed JavaScript');
  assert.equal(finishedBundleStillValid(report, 'js1', 'cfg2'), false, 'changed configuration');
  assert.equal(finishedBundleStillValid({ ...report, bundleHash: 'other' }, 'js1', 'cfg1'), false, 'different bundle');
  assert.equal(finishedBundleStillValid({ bundleHash: 'b1' }, 'js1', 'cfg1'), false, 'no finish receipt');
});

test('#1110: input drift hint names local non-ignored changes and ignores markdown and evidence', () => {
  assert.equal(inputDriftHint(''), '');
  assert.equal(inputDriftHint('?? STEERING.md\n?? .evidence/x/y.json'), '');
  const hint = inputDriftHint('?? claude-queue/supervisor.log\n M a.js');
  assert.match(hint, /claude-queue\/supervisor\.log/);
  assert.match(hint, /M a\.js/);
  assert.match(inputDriftHint(Array.from({ length: 10 }, (_, i) => `?? f${i}`).join('\n')), /\+2 more/);
});

// pod install (CocoaPods 1.16.2 on Ruby 4.0) raised "Unicode Normalization not appropriate for ASCII-8BIT" in shells without LANG.
test('native builds give CocoaPods a UTF-8 locale only when the effective locale is not UTF-8', () => {
  const utf8 = { LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' };
  assert.deepEqual(cocoaPodsLocale({}), utf8, 'shell started without a locale');
  assert.deepEqual(cocoaPodsLocale({ LANG: 'en_US.UTF-8', LC_ALL: 'C' }), utf8, 'LC_ALL wins over LANG');
  assert.deepEqual(cocoaPodsLocale({ LANG: 'en_US.UTF-8' }), {});
  assert.deepEqual(cocoaPodsLocale({ LC_CTYPE: 'UTF-8' }), {});
});
