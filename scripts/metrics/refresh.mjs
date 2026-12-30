#!/usr/bin/env node
// Writes the metrics dashboard snapshot from read-only provider reads. Outputs live in ~/.config/fitsy/metrics, never in the
// repository: snapshot.json (published beside the page), data.json (the metrics widget's feed, cut from the same snapshot),
// history.jsonl (one line a day for point-in-time numbers) and fitsy-metrics.html (the page with the snapshot inlined, for opening
// without claude.ai). See docs/engineering/devops/metrics-dashboard.md.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect } from '../cost/collect.mjs';
import { costKeys, vercelPlanReader } from '../cost/readers.mjs';
import { netProfit, widgetData } from './profit.mjs';
import { configure, dayOf, SOURCES } from './sources.mjs';

export const SNAPSHOT_SLOT = '<script id="inline-snapshot" type="application/json"></script>';
const PAGE = resolve(dirname(fileURLToPath(import.meta.url)), 'dashboard.html');

function atomicWrite(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, content);
  renameSync(temp, file);
}

async function readSource(id, reader, now) {
  const { label, needs } = SOURCES[id];
  const missing = { label, status: 'not_connected', readAt: null, note: `Needs ${needs}` };
  if (!reader) return { source: missing, data: null };
  try {
    const { status = 'connected', note = null, data } = await reader();
    return { source: { label, status, readAt: now.toISOString(), note }, data };
  } catch (error) {
    if (needs && (error.status === 401 || error.status === 403)) {
      return { source: { ...missing, note: `The key was refused (HTTP ${error.status}). Needs ${needs}` }, data: null };
    }
    // Only the status or the failure kind leaves this machine: messages can quote a request or a response.
    const kind = error.status ? `HTTP ${error.status}` : error.name === 'TimeoutError' ? 'timed out' : 'unreadable response';
    return { source: { label, status: 'error', readAt: now.toISOString(), note: `Last read failed: ${kind}` }, data: null };
  }
}

export async function buildSnapshot({ readers, now }) {
  const snapshot = { version: 1, refreshedAt: now.toISOString(), sources: {} };
  const results = await Promise.all(Object.keys(SOURCES).map(async id => [id, await readSource(id, readers[id], now)]));
  for (const [id, { source, data }] of results) {
    snapshot.sources[id] = source;
    if (data) snapshot[id] = data;
  }
  return snapshot;
}

const historyRow = (snapshot, day) => ({
  date: day,
  mrr: snapshot.revenuecat?.mrr ?? null,
  activeSubscriptions: snapshot.revenuecat?.activeSubscriptions ?? null,
  activeTrials: snapshot.revenuecat?.activeTrials ?? null,
  youtubeViews: snapshot.youtube ? snapshot.youtube.videos.reduce((sum, video) => sum + (video.views ?? 0), 0) : null,
  costProjectedUsd: snapshot.cost?.projectedUsd ?? null,
});

function readHistory(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}

/** The page with the snapshot inside it; `<` is escaped so no title can close the script element. */
export function inlinePage(page, snapshot) {
  if (!page.includes(SNAPSHOT_SLOT)) throw new Error('dashboard.html has no snapshot slot');
  const data = JSON.stringify(snapshot).replaceAll('<', '\\u003c');
  // The doctype keeps the local copy out of quirks mode; claude.ai adds its own around the published page.
  return `<!doctype html>\n${page.replace(SNAPSHOT_SLOT, () => SNAPSHOT_SLOT.replace('></', () => `>${data}</`))}`;
}

export async function refresh({ home = process.env.HOME, env = process.env, now = new Date(), fetchImpl = fetch } = {}) {
  const dir = resolve(home, '.config/fitsy/metrics');
  const { readers, secrets } = configure({ home, env, now, fetchImpl });
  const snapshot = await buildSnapshot({ readers, now });

  const historyFile = resolve(dir, 'history.jsonl');
  const day = dayOf(now);
  const history = [...readHistory(historyFile).filter(row => row.date !== day), historyRow(snapshot, day)];
  // Rows come back from disk, so they pass the same field list as a new one.
  snapshot.history = history.slice(-90).map(row => Object.fromEntries(Object.keys(historyRow({}, day)).map(key => [key, row[key] ?? null])));
  snapshot.profit = netProfit(snapshot, now);

  const published = JSON.stringify(snapshot);
  const widget = JSON.stringify(widgetData(snapshot));
  const page = inlinePage(readFileSync(PAGE, 'utf8'), snapshot);
  // The cost collector's keys count too: its figures reach the snapshot through cost-snapshot.json.
  const keys = [...secrets, ...costKeys({ home, env })];
  if (keys.some(secret => published.includes(secret) || widget.includes(secret) || page.includes(secret))) {
    throw new Error('A key value reached the snapshot; nothing was written');
  }
  atomicWrite(historyFile, `${history.map(row => JSON.stringify(row)).join('\n')}\n`);
  atomicWrite(resolve(dir, 'snapshot.json'), `${published}\n`);
  atomicWrite(resolve(dir, 'data.json'), `${widget}\n`);
  atomicWrite(resolve(dir, 'fitsy-metrics.html'), page);
  return { snapshot, dir };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // A failed cost run leaves the previous cost file, whose own refresh time the page shows.
  try {
    const { alerts } = await collect({ env: process.env, extraReaders: { Vercel: vercelPlanReader() } });
    for (const alert of alerts) process.stdout.write(`ALERT ${alert}\n`);
  } catch {
    process.stdout.write('cost collector failed; using the previous cost snapshot\n');
  }
  const { snapshot, dir } = await refresh();
  for (const source of Object.values(snapshot.sources)) {
    process.stdout.write(`${source.label}: ${source.status}${source.status === 'connected' ? '' : ` (${source.note})`}\n`);
  }
  const { netProfit: profit, period } = snapshot.profit;
  process.stdout.write(`Net profit, ${period.label}: ${profit.status}${profit.gaps.length ? ` (${profit.gaps.length} gaps)` : ''}\n`);
  process.stdout.write(`wrote ${dir}/snapshot.json, data.json, history.jsonl and fitsy-metrics.html\n`);
}
