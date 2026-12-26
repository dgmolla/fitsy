import { resolve } from 'node:path';
import { requireNodeSuite } from './node-suite-bridge';

test('product-flow CLI helpers pass the Node ESM regression suite', () => {
  requireNodeSuite(resolve(__dirname, 'product-flow.test.mjs'), 5);
});
