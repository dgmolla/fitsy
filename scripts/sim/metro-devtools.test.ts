import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// Intent: an unattended simulator run opened React Native DevTools (rn_fusebox) in the
// person's own default Chrome profile when Maestro tapped the Debug build's "Open debugger
// to view warnings." toast. The Metro that product-flow starts must refuse that launch;
// a person's own `expo start` is outside this runner and keeps opening DevTools.
//
// The child loads the dev middleware's launcher the way Expo's CLI resolves it, applies the
// environment product-flow starts Metro with, and calls the launch that Metro's
// /open-debugger route makes. It refuses to call it when the lookup would fall back to an
// installed browser, so a regression fails here without opening a window.
function launchWithMetroEnvironment() {
  const script = `
    import { createRequire } from 'node:module';
    import { dirname, join } from 'node:path';
    import { metroEnvironment } from ${JSON.stringify(resolve(__dirname, 'product-flow.mjs'))};
    const environment = metroEnvironment();
    for (const key of Object.keys(process.env)) if (!(key in environment)) delete process.env[key];
    Object.assign(process.env, environment);
    const expo = createRequire(${JSON.stringify(resolve(__dirname, '../../node_modules/expo/package.json'))});
    const middleware = createRequire(expo.resolve('@expo/cli/package.json')).resolve('@react-native/dev-middleware');
    const picked = createRequire(middleware)('chrome-launcher').getChromePath();
    if (picked !== environment.CHROME_PATH) {
      process.stdout.write(JSON.stringify({ picked, launch: 'not attempted: an installed browser would open' }));
    } else {
      const launcher = createRequire(middleware)(join(dirname(middleware), 'utils/DefaultBrowserLauncher.js')).default;
      let launch;
      try { await launcher.launchDebuggerAppWindow('http://localhost:8081/debugger-frontend/rn_fusebox.html'); launch = 'opened'; }
      catch (error) { launch = error.message; }
      process.stdout.write(JSON.stringify({ picked, launch }));
    }`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000 });
  if (child.status !== 0) throw new Error(`Launcher child failed (${child.status ?? child.signal}): ${child.stderr}`);
  return JSON.parse(child.stdout) as { picked: string; launch: string };
}

test('Metro started for a simulator run refuses to open React Native DevTools in a browser', () => {
  const { picked, launch } = launchWithMetroEnvironment();
  expect(picked).not.toMatch(/\.app\/|chrome|chromium|edge/i);
  expect(launch).toBe(`Failed to launch debugger app window: ${picked} exited with code 1`);
});
