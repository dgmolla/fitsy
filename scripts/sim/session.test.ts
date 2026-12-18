import { resolve } from 'node:path';
import { requireNodeSuite } from './node-suite-bridge';

// The session drives macOS BSD lockf and simulators, so it runs only on macOS; CI runs on Linux.
const onMac = process.platform === 'darwin' ? test : test.skip;

onMac('simulator sessions hold the simulator lock from boot to shutdown in the Node ESM regression suite', () => {
  requireNodeSuite(resolve(__dirname, 'session.macos.test.mjs'), 10);
});
