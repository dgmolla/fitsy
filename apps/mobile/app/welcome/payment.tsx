import React, { useEffect, useRef, useState } from 'react';
import { useOnboardingStep } from '@/lib/onboardingResume';
import { useIsFocused } from '@react-navigation/native';
import { Alert } from 'react-native';
import { Redirect, router, useLocalSearchParams, useNavigation } from 'expo-router';
import { PaywallView } from '@/components/PaywallView';
import { PurchaseIdentityRecovery } from '@/components/PurchaseIdentityRecovery';
import { PaywallExitModals, type PaywallExitModal } from '@/components/PaywallExitModals';
import { recordOnboardingComplete } from '@/lib/onboardingCompletion';
import { BOOT_VERDICT_CAP_MS, usePurchases } from '@/lib/usePurchases';
import { withinMs } from '@/lib/async';
import { useRedirectOnceEntitled } from '@/lib/useRedirectOnceEntitled';
import { ensureSessionForPurchase } from '@/lib/purchaseSession';
import { trackExitOfferClock, trackOnboardingScreenView, trackPaywallExperimentExposure, trackPaywallShown, trackTrialCatalogMismatch } from '@/lib/analytics';
import { usePreviewAccess } from '@/lib/usePreviewAccess';
import { rememberPaywallDecline } from '@/lib/paywallAccess';
import { openPurchasedDestination, resetWelcomeJourney } from '@/lib/paywallJourney';
import { annualSavingPercent, purchaseTerms, savingPercent, twelveMonthsOfMonthly } from '@/lib/purchaseTerms';
import { defaultTrialPlan, trialPresentation, type PlanId } from '@/lib/trialPresentation';
import { TRIAL_CATALOG_POLICY } from '../../../../packages/shared/src/contracts/trialPolicy';
import { devTrialVisualOffer, devTrialVisualScenario } from '@/lib/devTrialVisualOffer';
import { clearOnboardingPreviewEntry, consumeShowWidgetTip } from '@/lib/onboardingPreviewEntry';
import { usePaywallDiscovery } from '@/lib/usePaywallDiscovery';
import { discountTimerEnabled, paywallVariantConfig, resolvePaywallVariant, type PaywallVariant } from '@/lib/paywallVariant';
import { isRealAccountSession, supabase } from '@/lib/supabase';
import { usePaywallReminderAvailability } from '@/lib/usePaywallReminderAvailability';
import { clearPaymentSignInContinuation, navigateBackFromPayment } from '@/lib/paymentSignInContinuation';
import { exitOfferClock } from '@/lib/exitOfferClock';
import { useOwnedHardwareBack } from '@/lib/useOwnedHardwareBack';

export default function PaymentScreen() {
  const { devTrialVisual, devPaywallVariant, devReminderEnabled, previewReturn } = useLocalSearchParams<{ devTrialVisual?: string; devPaywallVariant?: string; devReminderEnabled?: string; previewReturn?: string }>();
  const visualScenario = devTrialVisualScenario(devTrialVisual);
  const visualRequested = visualScenario !== null;
  const simulatedReminder = visualRequested && devReminderEnabled === '1';
  useOnboardingStep('payment');
  const navigation = useNavigation();
  const focused = useIsFocused();
  useEffect(() => {
    if (focused) void clearOnboardingPreviewEntry();
  }, [focused]);
  const [chosenPlan, setChosenPlan] = useState<PlanId | null>(null);
  const variants = usePreviewAccess();
  const exposure = useRef('');
  const reportedCatalogMismatches = useRef(new Set<string>());
  const identityResolvedForFocus = useRef(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [identityReady, setIdentityReady] = useState(false);
  const [identityUnavailable, setIdentityUnavailable] = useState(false);
  const [identityAttempt, setIdentityAttempt] = useState(0);
  const reminderAvailability = usePaywallReminderAvailability(focused, userId);
  const testerOverride: PaywallVariant | undefined = __DEV__ && (devPaywallVariant === 'A' || devPaywallVariant === 'B') ? devPaywallVariant : undefined;
  useEffect(() => {
    identityResolvedForFocus.current = false;
    setIdentityReady(false);
    setIdentityUnavailable(false);
    if (!focused) { setUserId(null); return; }
    let active = true;
    let authEventReceived = false;
    const resolveIdentity = (id: string | null) => {
      if (!active) return;
      setUserId(id);
      identityResolvedForFocus.current = true;
      setIdentityReady(true);
      setIdentityUnavailable(false);
    };
    // An anonymous session (#801) is not a real account for checkout purposes -
    // resolve it the same as no session, so the redirect below sends it to
    // real sign-in instead of exposing purchase/restore controls.
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      authEventReceived = true;
      resolveIdentity(isRealAccountSession(session) ? session!.user.id : null);
    });
    const sessionRead = supabase.auth.getSession();
    void withinMs(sessionRead, BOOT_VERDICT_CAP_MS).then(result => {
      if (authEventReceived) return;
      if (result) resolveIdentity(isRealAccountSession(result.data.session) ? result.data.session!.user.id : null);
      else {
        if (active) setIdentityUnavailable(true);
        void sessionRead.then(({ data }) => {
          // A slow read is still unknown, not proof of an anonymous visitor.
          // Keep purchase controls hidden until its late answer arrives.
          if (!authEventReceived) resolveIdentity(isRealAccountSession(data.session) ? data.session!.user.id : null);
        }).catch(() => { if (active) setIdentityUnavailable(true); });
      }
    }).catch(() => { if (active) setIdentityUnavailable(true); });
    return () => { active = false; listener.subscription.unsubscribe(); };
  }, [focused, identityAttempt]);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [modal, setModal] = useState<PaywallExitModal>('none');
  const [offerEndsAt, setOfferEndsAt] = useState<number | null>(null);
  const { ready: purchasesReady, isLapsed, isUnknown, offering, introEligibility, introEligibilityReady, refreshOffering, purchase, restore, showManageSubscriptions, entitled } = usePurchases();
  const variantConfig = paywallVariantConfig(offering?.metadata);
  const paywallVariant = resolvePaywallVariant(variantConfig, userId, testerOverride);
  const discovery = usePaywallDiscovery(focused && identityReady && !!userId && paywallVariant === 'A', userId);
  const visual = devTrialVisualOffer(offering, visualRequested, __DEV__, visualScenario ?? undefined);
  const shownOffering = visual?.offering ?? offering;
  const shownEligibility = visual?.eligibility ?? introEligibility;
  const eligibilityReady = !!visual || introEligibilityReady;
  const purchaseBusy = useRef(false);
  const settledDefaultPlan = useRef<PlanId | null>(null);

  // A verdict that turns true while this screen is up (late boot / sign-in
  // answer, a subscription bought on another device) goes through
  // completeOnboarding: an entitled user leaving here has finished onboarding
  // just like a buyer (flag, profile push, onboarding_completed), and that
  // helper tracks no purchase event. See useRedirectOnceEntitled.
  const { claim } = useRedirectOnceEntitled({
    entitled: userId ? entitled : null,
    busy: loading || restoring || !focused,
    onEntitled: () => { void completeOnboarding(false); },
  });

  const annualTerms = purchaseTerms(shownOffering?.annual?.product, shownOffering?.annual ? shownEligibility[shownOffering.annual.product.identifier] : false);
  const monthlyTerms = purchaseTerms(shownOffering?.monthly?.product, shownOffering?.monthly ? shownEligibility[shownOffering.monthly.product.identifier] : false);
  // Follow the trial promised earlier in onboarding unless the user has
  // explicitly chosen another available plan. Recompute when store terms or
  // eligibility change while the paywall is open.
  const defaultPlan = defaultTrialPlan(annualTerms, monthlyTerms);
  const checkingPlans = !!shownOffering && !eligibilityReady;
  if (!checkingPlans) settledDefaultPlan.current = defaultPlan;
  const heldPlan = settledDefaultPlan.current;
  const automaticPlan = checkingPlans && heldPlan && (heldPlan === 'yearly' ? annualTerms : monthlyTerms) ? heldPlan : defaultPlan;
  const plan = chosenPlan && (chosenPlan === 'yearly' ? annualTerms : monthlyTerms) ? chosenPlan : automaticPlan;
  const discountedAnnual = offering?.availablePackages.find((p) => p.identifier === 'annual_discount') ?? null;
  const selected = plan === 'yearly' ? offering?.annual : offering?.monthly;
  const terms = purchaseTerms(selected?.product, selected ? introEligibility[selected.product.identifier] : false);
  const discountTerms = purchaseTerms(discountedAnnual?.product, discountedAnnual ? introEligibility[discountedAnnual.product.identifier] : false);
  const discountPercent = savingPercent(offering?.annual?.product, discountedAnnual?.product);
  // The discount shows only while this account's saved 10-minute clock runs,
  // unless the offering's discount_timer metadata turns the clock off.
  const timerOn = discountTimerEnabled(offering?.metadata);
  const crossedOut = !!twelveMonthsOfMonthly(shownOffering?.annual?.product, shownOffering?.monthly?.product);
  const openExit = async () => {
    if (!discountTerms || !discountPercent || !userId) { setModal('goodbye'); return; }
    if (!timerOn) {
      setOfferEndsAt(null);
      setModal('discount');
      trackExitOfferClock({ state: 'shown', has_clock: false, has_crossed_out_price: crossedOut });
      return;
    }
    const now = Date.now();
    const { remainingMs, failed } = await exitOfferClock(userId, now);
    setOfferEndsAt(remainingMs > 0 ? now + remainingMs : null);
    setModal(remainingMs > 0 ? 'discount' : 'goodbye');
    trackExitOfferClock({ state: failed ? 'unavailable' : remainingMs > 0 ? 'shown' : 'expired', has_clock: true, has_crossed_out_price: crossedOut });
  };
  const onBack = useOwnedHardwareBack(() => {
    // History may still contain a preview whose one-time onboarding access was spent.
    void navigateBackFromPayment(variants.canPreview && (previewReturn === '1' || navigation.canGoBack()), userId ?? undefined,
      () => { if (previewReturn === '1') router.dismissTo('/welcome/preview'); else router.back(); },
      () => { void openExit(); });
  });
  const paywallVisible = focused && identityReady && !!userId && purchasesReady && !isUnknown && !isLapsed && entitled !== true && !visualRequested;

  useEffect(() => {
    if (paywallVisible) trackOnboardingScreenView('payment');
  }, [paywallVisible, userId]);

  // The boot-time offering fetch can fail (offline at launch, StoreKit hiccup).
  // Retry when this screen opens without one so the CTA isn't dead on arrival.
  useEffect(() => {
    if (!offering) void refreshOffering();
  }, [offering, refreshOffering]);

  useEffect(() => {
    if (!focused) { exposure.current = ''; return; }
    if (!offering || !paywallVisible || !identityResolvedForFocus.current) return;
    const key = `${userId}:${offering.identifier}:${variants.access}:${paywallVariant}:${variantConfig.version}:${!!testerOverride}`;
    if (exposure.current === key) return;
    exposure.current = key;
    const attribution = { paywall_variant: paywallVariant, paywall_config_version: variantConfig.version, paywall_tester_override: !!testerOverride };
    trackPaywallShown({ source: 'onboarding', has_crossed_out_price: crossedOut, ...attribution });
    trackPaywallExperimentExposure({ offering_id: offering.identifier, access_variant: variants.access, image_variant: paywallVariant === 'A' ? 'meal' : 'none', layout_variant: paywallVariant === 'A' ? 'mosaic_benefits' : 'trial_timeline', ...attribution });
  }, [offering, variants.access, paywallVisible, userId, focused, paywallVariant, variantConfig.version, testerOverride]);

  useEffect(() => {
    if (visualRequested || !offering || !selected || !eligibilityReady) return;
    const presentation = trialPresentation(terms);
    if (!presentation.catalogMismatch || !presentation.trial) return;
    const key = `${offering.identifier}:${selected.product.identifier}:${presentation.trial}`;
    if (reportedCatalogMismatches.current.has(key)) return;
    reportedCatalogMismatches.current.add(key);
    trackTrialCatalogMismatch({ offering_id: offering.identifier, product_id: selected.product.identifier,
      actual_days: presentation.days, actual_period: presentation.trial, desired_days: TRIAL_CATALOG_POLICY.desiredDays });
  }, [visualRequested, offering, selected, eligibilityReady, terms]);

  async function declineSubscription() {
    try {
      await rememberPaywallDecline();
      await clearPaymentSignInContinuation();
      setModal('none');
      resetWelcomeJourney(navigation, variants.access === 'preview' ? 'preview' : 'payment');
    } catch { Alert.alert('Could not save your choice', 'Please try again.'); }
  }

  // Onboarding completes once the user holds Pro - whether freshly purchased or
  // restored. Shared by handleStart and handleRestore.
  async function completeOnboarding(discounted = false) {
    // Claim the one redirect before anything awaits, so the entitled hook
    // cannot fire a second replace once `loading` flips back. The recording
    // itself is idempotent (a re-entered paywall must not double-count).
    claim();
    await recordOnboardingComplete(discounted);
    // Only a candidate that actually passed through the onboarding preview
    // (welcome/preview) gets the widget tip; a returning sign-in that reaches
    // payment directly (e.g. a never-subscribed account) skips straight to
    // its purchased destination, same as before.
    // A reset, not a push: Back/swipe must not reach this spent payment screen,
    // which renders nothing for an already-entitled user and cannot redirect
    // again once claim() has fired.
    if (await consumeShowWidgetTip()) { resetWelcomeJourney(navigation, 'widget'); return; }
    await openPurchasedDestination(navigation);
    await clearPaymentSignInContinuation();
  }

  // This screen IS the paywall - it renders Fitsy's own design and buys the
  // selected package directly through the RevenueCat SDK (no dashboard-designed
  // hosted paywall).
  async function handleStart(discounted = false) {
    if (visualRequested) {
      Alert.alert('Visual preview only', 'This synthetic trial cannot be purchased. Open the regular paywall for live Test Store plans.');
      return;
    }
    if (purchaseBusy.current || restoring || checkingPlans) return;
    purchaseBusy.current = true;
    setLoading(true);
    try {
      const pick = (off: typeof offering) =>
        discounted
          ? off?.availablePackages.find((p) => p.identifier === 'annual_discount') ?? null
          : plan === 'yearly'
            ? off?.annual
            : off?.monthly;
      // One live retry before giving up: the boot-time fetch may have failed.
      const pkg = pick(offering) ?? pick(await refreshOffering());
      if (!pkg || !purchaseTerms(pkg.product)) {
        Alert.alert(
          'Just a moment',
          discounted
            ? 'This offer is unavailable. You can choose one of the plans shown here.'
            : 'Plans are still loading, please try again.',
        );
        return;
      }
      if (!(await ensureSessionForPurchase())) return;
      const isPro = await purchase(pkg, discounted ? 'onboarding_discount' : 'onboarding', { paywall_variant: paywallVariant, paywall_config_version: variantConfig.version, paywall_tester_override: !!testerOverride });
      if (!isPro) return; // cancelled or errored - stay on screen
      if (discounted) trackExitOfferClock({ state: 'bought', has_clock: timerOn, has_crossed_out_price: crossedOut });
      await completeOnboarding(discounted);
    } finally {
      purchaseBusy.current = false;
      setLoading(false);
    }
  }

  // Apple requires a Restore Purchases path. It lives here (the paywall) rather
  // than in-app, since a reinstalled subscriber re-runs onboarding.
  async function handleRestore() {
    if (visualRequested) {
      Alert.alert('Visual preview only', 'Restore is unavailable in the synthetic trial preview.');
      return;
    }
    if (purchaseBusy.current || restoring) return;
    purchaseBusy.current = true;
    setRestoring(true);
    try {
      if (!(await ensureSessionForPurchase())) return;
      const outcome = await restore();
      if (outcome === 'active') {
        await completeOnboarding();
      } else if (outcome === 'expired') {
        router.replace('/welcome/resubscribe');
      } else if (outcome === 'none') {
        Alert.alert('Nothing to restore', "We couldn't find an active subscription for this account.");
      }
    } finally {
      purchaseBusy.current = false;
      setRestoring(false);
    }
  }
  if (!identityReady) return identityUnavailable
    ? <PurchaseIdentityRecovery onRetry={() => setIdentityAttempt(attempt => attempt + 1)} /> : null;
  // Anonymous deep links and resumes authenticate first; visual fixtures cannot purchase or restore.
  if (!userId && !visualRequested) return <Redirect href="/welcome/signin?returnTo=payment" />;
  if (userId && !purchasesReady) return null;
  if (userId && isUnknown) return <Redirect href="/welcome/subscription-check" />;
  if (userId && isLapsed && entitled !== true) return <Redirect href="/welcome/resubscribe" />;
  if (userId && entitled === true) return null;
  return (
    <>
      <PaywallView
        plan={plan}
        annual={annualTerms}
        monthly={monthlyTerms}
        annualSavingPercent={annualSavingPercent(shownOffering?.annual?.product, shownOffering?.monthly?.product)}
        annualCrossedOut={twelveMonthsOfMonthly(shownOffering?.annual?.product, shownOffering?.monthly?.product)}
        annualPerMonth={shownOffering?.annual?.product.pricePerMonthString ?? null}
        discovery={discovery}
        variant={paywallVariant}
        reminderAvailability={visual ? (simulatedReminder ? 'enabled' : 'opt-in') : reminderAvailability}
        loading={loading}
        restoring={restoring}
        checkingPlans={checkingPlans}
        visualPreview={visual?.label}
        visualReminderSimulated={simulatedReminder}
        onSelect={setChosenPlan}
        onBack={onBack}
        onRestore={() => { void handleRestore(); }}
        onManage={() => { void showManageSubscriptions(); }}
        onRetry={() => { void refreshOffering(); }}
        onPurchase={() => { void handleStart(false); }}
        onDecline={() => { if (!loading && !restoring) void openExit(); }}
      />
      <PaywallExitModals
        modal={modal}
        discountPercent={discountPercent}
        regularPrice={annualTerms?.price ?? ''}
        discountPrice={discountTerms?.price ?? ''}
        periodShort={discountTerms?.periodShort ?? 'year'}
        discountDisclosure={discountTerms?.compactDisclosure ?? ''}
        offerEndsAt={timerOn ? offerEndsAt : null}
        onOfferExpired={() => {
          setModal(current => (current === 'discount' ? 'goodbye' : current));
          trackExitOfferClock({ state: 'expired', has_clock: true, has_crossed_out_price: crossedOut });
        }}
        trialAvailable={!!terms?.trial}
        onClose={() => setModal('none')}
        onClaimDiscount={() => {
          if (timerOn && (offerEndsAt === null || Date.now() >= offerEndsAt)) { setModal('goodbye'); return; }
          setModal('none'); void handleStart(true);
        }}
        onDeclineDiscount={() => setModal('goodbye')}
        onStartTrial={() => { setModal('none'); handleStart(false); }}
        declineLabel={variants.access === 'hard' ? 'Close' : 'Browse the preview'}
        onMaybeLater={() => { void declineSubscription(); }}
      />
    </>
  );
}
