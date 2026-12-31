import { resolve } from 'node:path';
import { requireNodeSuite } from '../sim/node-suite-bridge';

test('Grok Bot job rules, run watcher and Chrome lock pass in the canonical scripts suite', () => {
  requireNodeSuite(resolve(__dirname, 'grok-job.test.mjs'));
});
