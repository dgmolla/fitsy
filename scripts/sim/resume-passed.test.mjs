import test from 'node:test';
import assert from 'node:assert/strict';
import { carriedFlows } from './resume-passed.mjs';
import { runSelection } from './evidence-mode.mjs';

const current = { simulator: 'U', appHash: 'a', configHash: 'c', jsHash: 'j', inputHash: 'i', backendDeployment: 'b', fixture: 'f',
  evidenceMode: 'final-candidate', videoRequested: false };
const entry = (name, sourceHash = 's-' + name) => ({ name, sourceHash, commands: 'x', identity: 'y', screenshot: 'z', captureReceipt: 'w' });
const previous = (over = {}) => ({ ...current, result: 'fail', flows: [entry('a'), entry('b')], ...over });
const sources = [{ name: 'a', sourceHash: 's-a' }, { name: 'b', sourceHash: 's-b' }, { name: 'c', sourceHash: 's-c' }];

test('#1110: passed flows of a failed run with identical identities are carried forward', () => {
  assert.deepEqual(carriedFlows(previous(), current, sources).map(f => f.name), ['a', 'b']);
});
test('#1110: nothing is carried when any identity differs', () => {
  for (const key of ['simulator', 'appHash', 'configHash', 'jsHash', 'inputHash', 'backendDeployment', 'fixture'])
    assert.deepEqual(carriedFlows(previous({ [key]: 'other' }), current, sources), [], key);
  assert.deepEqual(carriedFlows(previous({ videoRequested: true }), current, sources), []);
  assert.deepEqual(carriedFlows(previous({ evidenceMode: 'development' }), { ...current, evidenceMode: 'development' }, sources), []);
});
test('#1110: a changed flow source, an unselected flow or a finished run is not carried', () => {
  assert.deepEqual(carriedFlows(previous(), current, [{ name: 'a', sourceHash: 'edited' }, { name: 'b', sourceHash: 's-b' }]).map(f => f.name), ['b']);
  assert.deepEqual(carriedFlows(previous(), current, [{ name: 'c', sourceHash: 's-c' }]), []);
  assert.deepEqual(carriedFlows(previous({ result: 'pass' }), current, sources), []);
  assert.deepEqual(carriedFlows(previous({ flows: [entry('a'), entry('a'), { name: 'b', sourceHash: 's-b' }] }), current, sources).map(f => f.name), ['a']);
});
test('#1110: --resume-passed is an explicit single run option', () => {
  assert.equal(runSelection(['U', 'a', '--mode=final-candidate', '--resume-passed']).resumePassed, true);
  assert.equal(runSelection(['U', 'a']).resumePassed, false);
  assert.throws(() => runSelection(['U', '--resume-passed', '--resume-passed']), /at most once/);
});
