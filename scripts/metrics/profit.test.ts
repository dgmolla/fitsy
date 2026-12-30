import { resolve } from 'node:path';
import { requireNodeSuite } from '../sim/node-suite-bridge';

test('net profit counts proceeds against every cost and marks what is missing in the canonical scripts suite', () => {
  requireNodeSuite(resolve(__dirname, 'profit.test.mjs'));
});
