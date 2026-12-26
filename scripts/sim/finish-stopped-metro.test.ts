import { resolve } from 'node:path';
import { requireNodeSuite } from './node-suite-bridge';

test('finish after the session stopped owned Metro passes the Node ESM regression suite', () => {
  requireNodeSuite(resolve(__dirname, 'finish-stopped-metro.test.mjs'), 2);
});
