#!/usr/bin/env node
// Inspects or creates Fitsy's PostHog launch dashboard and delivers it each morning.
// Commands: inspect (read only), apply (creates the dashboard and missing insights), subscribe (daily Slack
// post, once a Slack integration exists), subscribe-email (daily email to the PostHog account's address).
// Reads POSTHOG_PERSONAL_API_KEY from the environment and prints only names and ids, never the key.
// Never touches feature flags.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { argv, env, exit } from 'node:process';
import { DASHBOARD_NAME, INSIGHTS, trendsQuery } from './launch-dashboard-spec.mjs';

const HOST = env.POSTHOG_HOST ?? 'https://us.posthog.com';
const PROJECT_ID = env.POSTHOG_PROJECT_ID ?? '361712';
const KEY = env.POSTHOG_PERSONAL_API_KEY;
// Lines also append to a git-ignored report file, so a run whose stdout is not shown can still be read back.
const REPORT_FILE = env.POSTHOG_REPORT_FILE ?? '.evidence/posthog-launch-dashboard.txt';
let reportReady = false;
function say(line) {
  console.log(line);
  if (!reportReady) {
    mkdirSync(dirname(REPORT_FILE), { recursive: true });
    reportReady = true;
  }
  appendFileSync(REPORT_FILE, `${line}\n`);
}

function requireKey() {
  if (!KEY) {
    console.error('POSTHOG_PERSONAL_API_KEY is not set; run this through scripts/secrets/posthog.sh.');
    exit(2);
  }
}

async function api(method, path, body) {
  const response = await fetch(`${HOST}/api/projects/${PROJECT_ID}${path}`, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`${method} ${path} failed with HTTP ${response.status}: ${text.slice(0, 300)}`);
  }
  return response.status === 204 ? null : response.json();
}

async function listAll(path) {
  const rows = [];
  let next = `${path}${path.includes('?') ? '&' : '?'}limit=200`;
  while (next) {
    const page = await api('GET', next);
    rows.push(...page.results);
    next = page.next ? new URL(page.next).pathname.replace(`/api/projects/${PROJECT_ID}`, '') + new URL(page.next).search : null;
  }
  return rows;
}

async function inspect() {
  const dashboards = await listAll('/dashboards/?deleted=false');
  const insights = await listAll('/insights/?saved=true');
  const dashboard = dashboards.find((d) => d.name === DASHBOARD_NAME);
  say(`dashboard "${DASHBOARD_NAME}": ${dashboard ? `present, id ${dashboard.id}` : 'missing'}`);
  for (const spec of INSIGHTS) {
    const found = insights.find((i) => i.name === spec.name);
    say(`insight "${spec.name}": ${found ? `present, id ${found.id}` : 'missing'}`);
  }
  const integrations = await api('GET', '/integrations/').catch((error) => ({ error: error.message }));
  if (integrations.error) {
    say(`integrations: unreadable (${integrations.error})`);
  } else {
    const slack = (integrations.results ?? []).filter((i) => i.kind === 'slack');
    say(`slack integrations: ${slack.length}${slack.map((i) => ` id ${i.id}`).join('')}`);
  }
  if (dashboard) {
    const subs = await listAll('/subscriptions/');
    const mine = subs.filter((s) => s.dashboard === dashboard.id);
    say(`subscriptions on dashboard: ${mine.length}`);
  }
}

async function apply() {
  const dashboards = await listAll('/dashboards/?deleted=false');
  let dashboard = dashboards.find((d) => d.name === DASHBOARD_NAME);
  if (!dashboard) {
    dashboard = await api('POST', '/dashboards/', {
      name: DASHBOARD_NAME,
      description: 'Fitsy launch numbers, delivered each morning.',
      pinned: true,
    });
    say(`created dashboard "${DASHBOARD_NAME}", id ${dashboard.id}`);
  } else {
    say(`dashboard "${DASHBOARD_NAME}" exists, id ${dashboard.id}`);
  }

  const insights = await listAll('/insights/?saved=true');
  for (const spec of INSIGHTS) {
    const found = insights.find((i) => i.name === spec.name);
    if (!found) {
      const created = await api('POST', '/insights/', {
        name: spec.name,
        query: trendsQuery(spec),
        dashboards: [dashboard.id],
      });
      say(`created insight "${spec.name}", id ${created.id}`);
    } else if (!found.dashboards?.includes(dashboard.id)) {
      await api('PATCH', `/insights/${found.id}/`, { dashboards: [...(found.dashboards ?? []), dashboard.id] });
      say(`added insight "${spec.name}", id ${found.id}, to the dashboard`);
    } else {
      say(`insight "${spec.name}" already on the dashboard, id ${found.id}`);
    }
  }
}

// Usage: subscribe <slack integration id> <target_value> [start_date]
// target_value is the Slack channel in the form PostHog's Slack picker writes it.
async function subscribe(integrationId, targetValue, startDate) {
  const dashboards = await listAll('/dashboards/?deleted=false');
  const dashboard = dashboards.find((d) => d.name === DASHBOARD_NAME);
  if (!dashboard) throw new Error(`run apply first; "${DASHBOARD_NAME}" does not exist`);
  const subs = await listAll('/subscriptions/');
  const existing = subs.find((s) => s.dashboard === dashboard.id && s.target_type === 'slack');
  if (existing) {
    say(`slack subscription already exists, id ${existing.id}`);
    return;
  }
  const created = await api('POST', '/subscriptions/', {
    dashboard_export_insights: await launchInsightIds(),
    dashboard: dashboard.id,
    title: `${DASHBOARD_NAME} each morning`,
    target_type: 'slack',
    target_value: targetValue,
    integration_id: Number(integrationId),
    frequency: 'daily',
    interval: 1,
    start_date: startDate,
  });
  say(`created daily slack subscription, id ${created.id}, first run ${created.start_date}`);
}

// PostHog requires the insights a dashboard subscription exports; these are the launch tiles.
async function launchInsightIds() {
  const insights = await listAll('/insights/?saved=true');
  const names = new Set(INSIGHTS.map((spec) => spec.name));
  const ids = insights.filter((i) => names.has(i.name)).map((i) => i.id);
  if (ids.length !== INSIGHTS.length) throw new Error(`expected ${INSIGHTS.length} launch insights, found ${ids.length}; run apply first`);
  return ids;
}

// Usage: subscribe-email <start ISO time>
// Sends the dashboard by email to the address already on the PostHog account behind the key, so no address is typed in.
async function subscribeEmail(startDate) {
  const response = await fetch(`${HOST}/api/users/@me/`, { headers: { Authorization: `Bearer ${KEY}` } });
  if (!response.ok) throw new Error(`GET /api/users/@me/ failed with HTTP ${response.status}`);
  const me = await response.json();
  if (!me.email) throw new Error('the PostHog account has no email address');
  const dashboards = await listAll('/dashboards/?deleted=false');
  const dashboard = dashboards.find((d) => d.name === DASHBOARD_NAME);
  if (!dashboard) throw new Error(`run apply first; "${DASHBOARD_NAME}" does not exist`);
  const subs = await listAll('/subscriptions/');
  const existing = subs.find((s) => s.dashboard === dashboard.id && s.target_type === 'email');
  if (existing) {
    say(`email subscription already exists, id ${existing.id}`);
    return;
  }
  const created = await api('POST', '/subscriptions/', {
    dashboard: dashboard.id,
    title: `${DASHBOARD_NAME} each morning`,
    target_type: 'email',
    target_value: me.email,
    frequency: 'daily',
    interval: 1,
    start_date: startDate,
    dashboard_export_insights: await launchInsightIds(),
  });
  say(`created daily email subscription, id ${created.id}, first run ${created.start_date}`);
}

requireKey();
const [command, ...rest] = argv.slice(2);
try {
  if (command === 'inspect') await inspect();
  else if (command === 'apply') await apply();
  else if (command === 'subscribe') await subscribe(rest[0], rest[1], rest[2]);
  else if (command === 'subscribe-email') await subscribeEmail(rest[0]);
  else {
    console.error('usage: launch-dashboard.mjs inspect | apply | subscribe <integration id> <target> <start ISO time> | subscribe-email <start ISO time>');
    exit(2);
  }
} catch (error) {
  say(`error: ${error.message}`);
  exit(1);
}
