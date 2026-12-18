/**
 * City-launch notification for the waitlist. Shared by the operator route
 * (POST /api/internal/waitlist/notify) and the launch-day cron
 * (GET /api/internal/waitlist/launch-day).
 *
 * Matches unnotified LaunchWaitlist rows whose coarse location is within
 * `radiusMiles` of the launch center. Website signups carry no location and
 * never radius-match; `includeUnlocated` folds them in (first launch only).
 *
 * Attempts BOTH push and email per entry. An email opt-out (unsubscribe)
 * suppresses only the email: "Notify me at launch" is a separately requested
 * notification, and the privacy page promises unsubscribing stops marketing
 * email only. notifiedAt is set when either channel succeeds. An opted-out
 * entry is also closed (`suppressed`) when its only allowed channel, push,
 * cannot deliver: no token, or the attempt failed (stale token). There is
 * nothing else we may ever send it, so retrying would only starve the
 * drain loop. Successful emails are written to the MarketingSend ledger
 * (campaign "launch"), and a ledger hit short-circuits the email so the
 * ledger backs up notifiedAt rather than merely trailing it.
 *
 * Bounded: at most MAX_PER_RUN rows are processed per call and the result
 * carries `remaining`, so a large blast is several calls (each idempotent
 * via notifiedAt) instead of one that dies at the function time limit.
 */
import { prisma } from "@/lib/restaurantService";
import { sendLaunchPush } from "@/lib/launchPush";
import {
  isEmailOptedOut,
  isUndeliverableAddress,
  optedOutAddresses,
  sendMarketingEmail,
} from "@/lib/marketingEmail";
import { launchEmailContent } from "@/lib/launchEmail";
import { recordSend, wasSent } from "@/lib/marketingLedger";

export type LaunchNotifyOptions = {
  lat: number;
  lng: number;
  radiusMiles?: number | undefined;
  city?: string | null | undefined;
  includeUnlocated?: boolean | undefined;
  dryRun?: boolean | undefined;
  /**
   * Epoch ms after which no further row is started; untouched rows are
   * reported in `remaining`. Lets a caller with a function time limit stop a
   * slow batch (provider degrading into retries) before the platform kills it.
   */
  deadline?: number | undefined;
};

/** Rows processed per call; the caller re-invokes while `remaining` > 0. */
export const MAX_PER_RUN = 400;

/**
 * Failed provider attempts after which a row leaves the blast. Bounds the
 * retry per row, not per run: a permanently undeliverable address stops
 * stalling the drain and alerting every daily tick. Such rows are reported
 * in `exhausted` and can be re-armed by hand (reset notifyAttempts).
 */
export const MAX_NOTIFY_ATTEMPTS = 3;

/**
 * Failed attempts recorded before this instant do not count toward
 * MAX_NOTIFY_ATTEMPTS. The provider rejected every attempt before it (the
 * September 2026 ticks failed with domain_unverified because the sender
 * domain was not yet verified; the November 20 cron tick is voided too), so
 * those rows were exhausted without ever being delivered. Reading their
 * attempts as zero re-arms them in reviewed code with no production write.
 * A delivered email is recorded in the MarketingSend ledger (wasSent) and
 * sets notifiedAt, so a row that was delivered is never sent again. Attempts
 * made on or after this instant count normally, so a genuinely undeliverable
 * address still leaves the blast after three tries.
 */
export const ATTEMPTS_COUNT_SINCE = new Date("2026-12-16T00:00:00Z");

/** Attempts that count: those recorded before ATTEMPTS_COUNT_SINCE are void. */
export function countedAttempts(row: { notifyAttempts: number; lastNotifyAttemptAt: Date | null }): number {
  return row.lastNotifyAttemptAt !== null && row.lastNotifyAttemptAt < ATTEMPTS_COUNT_SINCE
    ? 0
    : row.notifyAttempts;
}

/**
 * A row that just failed is not retried before this much time has passed,
 * so attempts are spread across daily ticks rather than burned by the drain
 * loop of one run during a brief provider outage.
 */
export const RETRY_COOLDOWN_MS = 12 * 3600e3;

export type LaunchNotifyResult =
  | { dryRun: true; matched: number; wouldNotify: number; wouldSuppress: number }
  | {
      dryRun: false;
      matched: number;
      viaPush: number;
      viaEmail: number;
      notified: number;
      suppressed: number;
      /** Provider failures this run; retried by a later tick after the cooldown. */
      failed: number;
      /** Matched rows this call did not get to (beyond MAX_PER_RUN): call again now. */
      remaining: number;
      /** Rows that hit MAX_NOTIFY_ATTEMPTS this run and left the blast. */
      exhausted: number;
    };

export function milesBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 3958.8; // earth radius, miles
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export async function notifyLaunch(opts: LaunchNotifyOptions): Promise<LaunchNotifyResult> {
  const { lat, lng, includeUnlocated, dryRun } = opts;
  const radius =
    typeof opts.radiusMiles === "number" && opts.radiusMiles > 0 ? opts.radiusMiles : 30;

  // The radius match is computed here, not in SQL, so the fetch is the whole
  // pending set (unnotified, attempts left, past cooldown). That set shrinks
  // with every batch, so the repeated fetch is bounded by the work left.
  const retryBefore = new Date(Date.now() - RETRY_COOLDOWN_MS);
  const pending = await prisma.launchWaitlist.findMany({
    where: {
      notifiedAt: null,
      AND: [
        // Attempts left, counting only attempts made since ATTEMPTS_COUNT_SINCE.
        {
          OR: [
            { notifyAttempts: { lt: MAX_NOTIFY_ATTEMPTS } },
            { lastNotifyAttemptAt: { lt: ATTEMPTS_COUNT_SINCE } },
          ],
        },
        // Confirmed, or the single opt-in cohort that asked for exactly this.
        { OR: [{ confirmedAt: { not: null } }, { legacyConsent: true }] },
        // Past the retry cooldown (or never attempted).
        { OR: [{ lastNotifyAttemptAt: null }, { lastNotifyAttemptAt: { lt: retryBefore } }] },
      ],
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      userId: true,
      email: true,
      lat: true,
      lng: true,
      city: true,
      notifyAttempts: true,
      lastNotifyAttemptAt: true,
      user: { select: { pushToken: true } },
    },
  });

  // Reserved-TLD seed addresses can never be delivered: leave them out so
  // they are neither previewed as reachable nor retried on every run.
  const inArea = pending.filter(
    (w) =>
      !isUndeliverableAddress(w.email) &&
      (w.lat === null || w.lng === null
        ? includeUnlocated === true
        : milesBetween(lat, lng, w.lat, w.lng) <= radius),
  );

  if (dryRun) {
    // Preview the same split the live run reports, so `matched` alone never
    // overstates reach: an opted-out row with no push token produces nothing.
    const optedOut = await optedOutAddresses(inArea.map((w) => w.email));
    const wouldSuppress = inArea.filter((w) => !w.user?.pushToken && optedOut.has(w.email)).length;
    return {
      dryRun: true,
      matched: inArea.length,
      wouldNotify: inArea.length - wouldSuppress,
      wouldSuppress,
    };
  }

  let viaPush = 0;
  let viaEmail = 0;
  let notified = 0;
  let suppressed = 0;
  let failed = 0;
  let exhausted = 0;

  const batch = inArea.slice(0, MAX_PER_RUN);
  let started = 0;
  for (const w of batch) {
    if (opts.deadline !== undefined && Date.now() >= opts.deadline) break;
    started++;
    const effectiveCity = opts.city ?? w.city;
    const pushToken = w.user?.pushToken ?? null;

    // Opt-out is keyed on the address across both tables; it gates email only.
    const optedOut = await isEmailOptedOut(w.email);
    const recipient = w.userId !== null ? { userId: w.userId } : { waitlistId: w.id };
    const step = effectiveCity ?? "launch";
    const alreadyEmailed = !optedOut && (await wasSent(w.email, "launch", step));

    const [pushed, emailed] = await Promise.all([
      pushToken ? sendLaunchPush(pushToken, effectiveCity) : Promise.resolve(false),
      optedOut
        ? Promise.resolve(false)
        : alreadyEmailed
          ? Promise.resolve(true)
          : (async () => {
              const { subject, html } = launchEmailContent(effectiveCity);
              return sendMarketingEmail({
                ...recipient,
                to: w.email,
                subject,
                html,
                idempotencyKey: `launch:${step}:${w.email}`,
              });
            })(),
    ]);

    if (emailed && !alreadyEmailed) await recordSend(w.email, "launch", step);

    // Terminal when a channel succeeded, or when an opted-out row's only
    // allowed channel (push) is absent or just failed: nothing more to try.
    if (pushed || emailed || optedOut) {
      await prisma.launchWaitlist.update({
        where: { id: w.id },
        data: { notifiedAt: new Date() },
      });
      if (pushed) viaPush++;
      if (emailed) viaEmail++;
      if (pushed || emailed) notified++;
      else suppressed++;
    } else {
      // Provider failure: count the attempt; the row is retried next run
      // until it exhausts MAX_NOTIFY_ATTEMPTS and leaves the blast.
      const attempts = countedAttempts(w) + 1;
      await prisma.launchWaitlist.update({
        where: { id: w.id },
        data: { notifyAttempts: attempts, lastNotifyAttemptAt: new Date() },
      });
      if (attempts >= MAX_NOTIFY_ATTEMPTS) exhausted++;
      else failed++;
    }
  }

  return {
    dryRun: false,
    matched: inArea.length,
    viaPush,
    viaEmail,
    notified,
    suppressed,
    failed,
    // Only rows this call did not reach (beyond the batch, or past the
    // deadline). This run's failures are deferred by the retry cooldown to a
    // later tick, so they are not "remaining" work for the caller's drain
    // loop; they are reported in `failed`.
    remaining: inArea.length - started,
    exhausted,
  };
}
