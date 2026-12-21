import { resolve } from 'node:path';
import { requireNodeSuite } from '../sim/node-suite-bridge';

test('the metrics snapshot keeps keys out and marks unconnected sources in the canonical scripts suite', () => {
  requireNodeSuite(resolve(__dirname, 'snapshot.test.mjs'));
});
