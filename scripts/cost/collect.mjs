#!/usr/bin/env node
// Mac-side cost collector (#994). Reads hand-entered figures (and later provider readers), writes a sanitized snapshot and a
// static page, and prints any alert line for the on-call job. No key is read here; provider readers plug into `readers`.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultReaders, vercelPlanReader } from './readers.mjs';
import { buildSnapshot, evaluateAlerts, loadInventory, renderPage } from './snapshot.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// Hand-entered figures: { "Supabase": { "used": 120, "limit": 500, "unit": "MB", "spendUsd": 0, "projectedSpendUsd": 0, "note": "free tier" } }
export function manualReaders(file) {
  let figures = {};
  if (existsSync(file)) {
    try { figures = JSON.parse(readFileSync(file, 'utf8')); } catch { throw new Error('cost-manual.json is not valid JSON'); }
  }
  // A figure copied from a console is not a provider read, so it is labelled hand-entered rather than measured.
  return Object.fromEntries(Object.entries(figures).map(([name, reading]) => [name, async () => ({ ...reading, estimate: 'hand-entered' })]));
}

// Charges read from billing pages: { "Vercel": { "usd": 20, "chargedOn": "2026-12-01", "cycle": "month", "fitsyShare": 1 } }.
// The file stays in ~/.config/fitsy beside the snapshot, never in the repository.
export function savedCharges(file) {
  if (!existsSync(file)) return {};
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { throw new Error('cost-billed.json is not valid JSON'); }
}

function atomicWrite(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, text);
  renameSync(temp, file);
}

// `env` carries keys a run injects; it stays empty unless the command passes its own, so a test never reads a key from the shell.
export async function collect({ home = process.env.HOME, env = {}, now = new Date(), fetchImpl = fetch, extraReaders = {} } = {}) {
  const dir = resolve(home, '.config/fitsy');
  const snapshotFile = resolve(dir, 'cost-snapshot.json');
  const previous = existsSync(snapshotFile) ? JSON.parse(readFileSync(snapshotFile, 'utf8')) : null;
  const services = loadInventory(root);
  // A service marked `"handEntry": false` has a provider read or a saved charge, so a figure typed for it is ignored: without its
  // read it shows unknown rather than an old figure.
  const typed = new Set(services.filter(service => service.handEntry !== false).map(service => service.name));
  const manual = Object.entries(manualReaders(resolve(dir, 'cost-manual.json'))).filter(([name]) => typed.has(name));
  // Provider readers (registered only when their key file or injected key exists) win over hand-entered figures for the same service.
  const readers = { ...Object.fromEntries(manual), ...defaultReaders({ home, env, fetchImpl }), ...extraReaders };
  const charges = savedCharges(resolve(dir, 'cost-billed.json'));
  const snapshot = await buildSnapshot({ services, readers, charges, now });
  const alerts = evaluateAlerts(snapshot, previous);
  atomicWrite(snapshotFile, `${JSON.stringify(snapshot)}\n`);
  atomicWrite(resolve(dir, 'cost-page/index.html'), renderPage(snapshot, alerts));
  return { snapshot, alerts };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { snapshot, alerts } = await collect({ env: process.env, extraReaders: cliReaders() });
  const withData = snapshot.services.filter(row => row.status === 'ok').length;
  const estimated = snapshot.services.filter(row => row.basis.startsWith('estimated')).length;
  const billed = snapshot.services.filter(row => row.status === 'billed').length;
  process.stdout.write(`cost snapshot: ${withData} of ${snapshot.services.length} services with data, ${estimated} estimated, ${billed} billed, projected $${snapshot.totalProjectedUsd} measured, $${snapshot.totalProjectedWithEstimatesUsd} with estimates and charges\n`);
  for (const alert of alerts) process.stdout.write(`ALERT ${alert}\n`);
}
