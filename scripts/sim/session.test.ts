import { resolve } from 'node:path';
import { requireNodeSuite } from './node-suite-bridge';

test('simulator sessions hold the simulator lock from boot to shutdown in the Node ESM regression suite', () => {
  requireNodeSuite(resolve(__dirname, 'session.test.mjs'), 8);
});
