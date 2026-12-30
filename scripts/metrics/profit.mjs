// Net profit for the month so far: Apple proceeds (after Apple's commission and refunds) minus every collected cost. It is built
// from one finished snapshot, so the dashboard and the widget feed show the same figure for the same period and refresh time.
// A part that was not read is listed as missing and never counted as zero.
import { isDay } from '../cost/snapshot.mjs';
import { addDays, dayOf, TIME_ZONE } from './sources.mjs';

const cents = value => Math.round(value * 100) / 100;
const monthName = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
const dayNumber = day => Number(day.slice(8, 10));
// Dates people read in the gaps, such as Dec 25: a 2026-12-25 date breaks across lines at its hyphens.
const shortDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const short = day => shortDay.format(new Date(`${day}T12:00:00Z`));

export const COST_TREATMENT = 'Measured usage counts as each provider reports it for the month so far. Billed charges, plan prices,'
  + ' list-price estimates and hand-entered figures are monthly amounts and count for the share of the month\'s days the period covers;'
  + ' an annual fee or charge counts as a twelfth a month. Meta ad spend is not in the cost summary, so it counts once.';
// A charge covers the cycle that starts on its date, so one older than that plus a few days for a late charge is out of date.
const CHARGE_VALID_DAYS = { month: 35, year: 370 };

/** The complete Los Angeles days of the current month: from the 1st through yesterday, so the 1st itself has none yet. */
export function monthToDate(now) {
  const today = dayOf(now);
  const from = `${today.slice(0, 8)}01`;
  const through = addDays(today, -1);
  const days = Math.max(0, dayNumber(today) - 1);
  const monthDays = dayNumber(addDays(`${addDays(from, 32).slice(0, 8)}01`, -1));
  const month = monthName.format(new Date(`${from}T12:00:00Z`));
  const label = days === 0 ? `${month} 1, no complete day yet` : days === 1 ? `${month} 1` : `${month} 1–${dayNumber(through)}`;
  return { kind: 'month to date', from, through: days ? through : null, days, monthDays, timeZone: TIME_ZONE, label };
}

const inPeriod = (period, day) => period.days > 0 && day >= period.from && day <= period.through;

function revenueOf(snapshot, period) {
  const source = 'Apple proceeds after commission and refunds, from App Store Connect Sales reports';
  if (!snapshot.installs) {
    return { usd: null, status: 'incomplete', source, gaps: [`Apple proceeds not read: ${snapshot.sources?.installs?.note ?? 'no App Store Connect Sales key'}`] };
  }
  const days = snapshot.installs.days.filter(day => inPeriod(period, day.date));
  const gaps = [];
  // A snapshot from before proceeds were read has days without them, which are as unknown as a report Apple has not made yet.
  const late = days.filter(day => !day.proceeds).map(day => day.date);
  if (late.length) gaps.push(`Apple has no proceeds yet for ${late.map(short).join(', ')}`);
  const other = {};
  let usd = 0;
  for (const day of days) {
    for (const [currency, amount] of Object.entries(day.proceeds ?? {})) {
      if (currency === 'USD') usd += amount;
      else other[currency] = cents((other[currency] ?? 0) + amount);
    }
  }
  for (const [currency, amount] of Object.entries(other)) gaps.push(`proceeds of ${amount} ${currency} are not converted to USD`);
  return { usd: cents(usd), status: gaps.length ? 'incomplete' : 'measured', source, gaps };
}

function costsOf(snapshot, period) {
  const lines = [];
  const missing = [];
  const meta = snapshot.meta;
  if (!meta) missing.push({ name: 'Meta ads', why: snapshot.sources?.meta?.note ?? 'not read' });
  else if (meta.currency !== 'USD') missing.push({ name: 'Meta ads', why: `spend is in ${meta.currency ?? 'an unknown currency'}, not USD` });
  else {
    const spend = meta.days.filter(day => inPeriod(period, day.date)).reduce((total, day) => total + day.spend, 0);
    lines.push({ name: 'Meta ads', usd: cents(spend), basis: 'measured' });
    if (period.days && meta.through && meta.through < period.through) missing.push({ name: 'Meta ads', why: `spend after ${short(meta.through)} is not read yet` });
  }

  const cost = snapshot.cost;
  if (!cost) missing.push({ name: 'Cost summary', why: snapshot.sources?.cost?.note ?? 'not read' });
  else {
    // Usage measured in another month says nothing about this one; monthly amounts stay valid.
    const readDay = Number.isFinite(Date.parse(cost.refreshedAt)) ? dayOf(new Date(cost.refreshedAt)) : null;
    const sameMonth = readDay?.slice(0, 7) === period.from.slice(0, 7);
    const share = period.days / period.monthDays;
    for (const service of cost.services) {
      const basis = service.basis ?? 'unknown';
      if (basis === 'measured' && service.spendUsd !== null && sameMonth) lines.push({ name: service.name, usd: cents(service.spendUsd), basis });
      else if (basis === 'measured') missing.push({ name: service.name, why: service.spendUsd === null ? 'no spend figure' : readDay ? `read ${short(readDay)}, before this month` : 'read at an unknown time' });
      else if (basis.startsWith('billed') && service.spendUsd !== null) {
        const validDays = CHARGE_VALID_DAYS[service.cycle] ?? CHARGE_VALID_DAYS.month;
        const dated = isDay(service.chargedOn);
        if (dated && (!period.through || addDays(service.chargedOn, validDays) >= period.through)) lines.push({ name: service.name, usd: cents(service.spendUsd * share), basis });
        else missing.push({ name: service.name, why: dated ? `last charged ${short(service.chargedOn)}; the renewal is not read yet` : 'the charge has no valid date' });
      }
      else if (basis.startsWith('estimated') && service.spendUsd !== null) lines.push({ name: service.name, usd: cents(service.spendUsd * share), basis });
      else missing.push({ name: service.name, why: service.status === 'error' ? 'the last read failed' : 'no read path yet' });
    }
    // A failed cost run keeps the previous file: its usage counts as read so far, like Meta spend, and the later days stay a gap.
    const measured = cost.services.some(service => service.basis === 'measured' && service.spendUsd !== null);
    if (measured && sameMonth && period.through && readDay < period.through) {
      missing.push({ name: 'Cost summary', why: `read ${short(readDay)}; measured usage after that is not read yet` });
    }
  }
  const total = basis => cents(lines.filter(line => basis(line.basis)).reduce((sum, line) => sum + line.usd, 0));
  return {
    usd: cost ? total(() => true) : null,
    measuredUsd: total(basis => basis === 'measured'), billedUsd: total(basis => basis.startsWith('billed')),
    estimatedUsd: total(basis => basis.startsWith('estimated')),
    status: missing.length ? 'incomplete' : lines.some(line => line.basis.startsWith('estimated')) ? 'estimated' : 'measured',
    lines: lines.sort((a, b) => b.usd - a.usd), missing, treatment: COST_TREATMENT,
  };
}

/** The period, then net profit, revenue and costs, in the order the widget shows them. */
export function netProfit(snapshot, now) {
  const period = monthToDate(now);
  const revenue = revenueOf(snapshot, period);
  const costs = costsOf(snapshot, period);
  const gaps = [...period.days ? [] : ['no complete day this month yet'], ...revenue.gaps, ...costs.missing.map(line => `${line.name}: ${line.why}`)];
  const known = period.days > 0 && revenue.usd !== null && costs.usd !== null;
  const status = !known || revenue.status === 'incomplete' || costs.status === 'incomplete' ? 'incomplete' : costs.status;
  return { period, netProfit: { usd: known ? cents(revenue.usd - costs.usd) : null, status, gaps }, revenue, costs };
}

/** The widget feed: the snapshot's own net profit with its refresh time, so the widget can never show another period. */
export function widgetData(snapshot) {
  return { version: 1, refreshedAt: snapshot.refreshedAt, currency: 'USD', ...snapshot.profit };
}
