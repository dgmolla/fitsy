import { resolve } from 'node:path';
import { requireNodeSuite } from './node-suite-bridge';

test('the resume-passed tests pass in the canonical scripts suite', () => {
  requireNodeSuite(resolve(__dirname, 'resume-passed.test.mjs'));
});
