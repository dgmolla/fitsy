import React, { useCallback, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { clearToken, getStoredToken } from '@/lib/authClient';
import { api } from '@/lib/api';
import { TabTitleHeader } from '@/components/TabTitleHeader';
import { ListRow } from '@/components/ListRow';
import { ScreenBackground } from '@/components/ScreenBackground';
import { decodeEmailFromToken } from '@/lib/jwtUtils';
import type { MacroValues } from '@/lib/macroPresets';
import { getMacroTargets, getQuarantinedLegacyTarget, restoreQuarantinedLegacyTarget,
  saveMacroTargets, type MacroTargetMode } from '@/lib/macroStorage';
import { getOnboardingData,
  type OnboardingData, type ActivityLevel, type Goal } from '@/lib/onboardingStorage';
import { calculateAge } from '@fitsy/shared/utils/dateUtils';
import { syncSavedProfileToServer, queueSavedProfileToServer, deliverQueuedProfile } from '@/lib/profileSync';
import { useTheme } from '@/lib/theme';
import { FilterPopup } from '@/components/FilterPopup';
import { ProfileEditSheet, type ProfileEditSheetProps } from '@/components/ProfileEditSheet';
import { DevTestAccountControl } from '@/components/DevTestAccountControl';
import { MACRO_COLORS } from '@/lib/macroColors';
import { updateProfileFieldAndTargets } from '@/lib/profileTargetUpdate';
import { openLegalLink } from '@/lib/legalLinks';
import {
  trackMacroTargetsEdited,
  trackProfileAccountDeleted,
  trackProfileFieldEdited,
  trackProfileLogoutTapped,
  type ProfileField,
} from '@/lib/analytics';
import { EDITORIAL, FONTS } from '@/lib/brand';
import { usePurchases } from '@/lib/usePurchases';
import { useFloatingNavClearance } from '@/lib/floatingNav';
import { isTestflightOta, otaDiagnostics } from '@/lib/otaUpdates';

const GOAL_OPTIONS = [
  { id: 'lose_fat', label: 'Lose Weight', icon: 'flame-outline', description: 'Calorie deficit for fat loss' },
  { id: 'build_muscle', label: 'Build Muscle', icon: 'barbell-outline', description: 'Calorie surplus for growth' },
  { id: 'performance', label: 'Improve performance', icon: 'fitness-outline', description: 'Fuel training and recovery' },
  { id: 'maintain', label: 'Maintain', icon: 'shield-checkmark-outline', description: 'Stay at current weight' },
  { id: 'eat_healthier', label: 'Eat Healthier', icon: 'leaf-outline', description: 'Better food choices' },
];

const ACTIVITY_OPTIONS = [
  { id: 'sedentary', label: 'Low', icon: 'desktop-outline', description: 'Desk job, little exercise' },
  { id: 'lightly_active', label: 'Light', icon: 'walk-outline', description: '1-3 days per week' },
  { id: 'active', label: 'Moderate', icon: 'bicycle-outline', description: '3-5 days per week' },
  { id: 'very_active', label: 'Intense', icon: 'fitness-outline', description: '6-7 days per week' },
];

function formatGoal(g?: string) {
  if (!g) return 'Not set';
  return g.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

type EditField = 'goal' | 'activity' | 'height' | 'weight' | 'age' | null;

export default function ProfileScreen() {
  const { colors } = useTheme();
  const tabBarClearance = useFloatingNavClearance();
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState<string>('—');
  const [macroTargets, setMacroTargets] = useState<MacroValues | null>(null);
  const [legacyTargetMode, setLegacyTargetMode] = useState<MacroTargetMode | null>(null);
  const [filterVisible, setFilterVisible] = useState(false);
  const [profile, setProfile] = useState<OnboardingData>({});
  const [editField, setEditField] = useState<EditField>(null);
  const prevProfile = useRef<string>('');

  useFocusEffect(
    useCallback(() => {
      async function load() {
        try {
          const [token, stored, onboarding] = await Promise.all([
            getStoredToken(),
            getMacroTargets(),
            getOnboardingData(),
          ]);
          if (token) setEmail(decodeEmailFromToken(token));
          if (stored) setMacroTargets(stored as unknown as MacroValues);
          setLegacyTargetMode((await getQuarantinedLegacyTarget())?.mode ?? null);
          setProfile(onboarding);
          const snapshot = JSON.stringify(onboarding);
          if (prevProfile.current && prevProfile.current !== snapshot) {
            await syncSavedProfileToServer();
          }
          prevProfile.current = snapshot;
        } catch {
          // eslint-disable-next-line no-console
          console.warn('[profile] load_failed');
        } finally {
          setLoading(false);
        }
      }
      void load();
    }, []),
  );

  const handleLogout = useCallback(async () => {
    trackProfileLogoutTapped();
    await clearToken();
    router.replace('/welcome/problem');
  }, []);

  const handleDelete = useCallback(async () => {
    try {
      await api.del('/api/user');
      trackProfileAccountDeleted({ success: true });
      await clearToken({ forgetTargets: true });
      router.replace('/welcome/problem');
    } catch {
      trackProfileAccountDeleted({ success: false });
      Alert.alert('Error', 'Could not delete your account. Please try again.');
    }
  }, []);

  // Deleting the Fitsy account does not cancel the subscription with its
  // owning store. A Pro user gets a management action before deletion.
  // Device RevenueCat state is fine for this copy; it is not an access gate.
  const { isPro, showManageSubscriptions } = usePurchases();
  const confirmDelete = useCallback(() => {
    if (isPro) {
      Alert.alert(
        'Delete account?',
        'Deleting your account does not cancel your Fitsy Pro subscription. It may keep renewing until you cancel it with the store where you subscribed.',
        [
          { text: 'Manage subscription', onPress: () => void showManageSubscriptions() },
          { text: 'Delete anyway', style: 'destructive', onPress: handleDelete },
          { text: 'Cancel', style: 'cancel' },
        ],
      );
      return;
    }
    Alert.alert(
      'Delete account?',
      'This permanently removes your account and saved items. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: handleDelete },
      ],
    );
  }, [handleDelete, isPro, showManageSubscriptions]);

  async function updateFieldAndRecalc<K extends keyof OnboardingData>(field: K, value: OnboardingData[K]) {
    const { profile: updated, targets } = await updateProfileFieldAndTargets(field, value);
    await queueSavedProfileToServer();
    deliverQueuedProfile();
    setProfile(updated);
    if (targets) setMacroTargets(targets);
    setEditField(null);
  }

  function offerLegacyRestore() {
    const kind = legacyTargetMode === 'search' ? 'search filter' : 'meal target';
    Alert.alert(`Restore older ${kind}?`,
      `This device has an older ${kind} without an account label. Restore it to this account?`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Restore', onPress: () => {
          void restoreQuarantinedLegacyTarget().then(async snapshot => {
            if (!snapshot) return;
            setLegacyTargetMode(null);
            if (snapshot.mode === 'complete') {
              await queueSavedProfileToServer();
              deliverQueuedProfile();
              setMacroTargets(snapshot.targets);
            }
          }).catch(() => Alert.alert("Save failed", "Please try restoring again."));
        } },
      ]);
  }

  // `editField` is the key used internally by ProfileEditSheet, but the
  // `birthday` field is exposed in the UI as "age". We map back to the UI
  // label for the analytics event so dashboards group by what users see.
  function openEditField(field: ProfileField) {
    trackProfileFieldEdited({ field });
    setEditField(field);
  }

  const initials = email !== '—' ? email.charAt(0).toUpperCase() : '?';
  const age = profile.birthday ? calculateAge(profile.birthday) : null;

  if (loading) {
    return (
      <ScreenBackground>
        <ActivityIndicator size="large" color={colors.spinnerColor} style={{ flex: 1, alignSelf: 'center' }} />
      </ScreenBackground>
    );
  }

  function getEditSheetProps(): ProfileEditSheetProps | null {
    switch (editField) {
      case 'goal':
        return {
          type: 'choice',
          visible: true,
          title: 'Your Goal',
          options: GOAL_OPTIONS,
          value: profile.goal ?? 'maintain',
          onApply: (v) => { return updateFieldAndRecalc('goal', v as Goal); },
          onClose: () => setEditField(null),
        };
      case 'activity':
        return {
          type: 'choice',
          visible: true,
          title: 'Activity Level',
          options: ACTIVITY_OPTIONS,
          value: profile.activity ?? 'lightly_active',
          onApply: (v) => { return updateFieldAndRecalc('activity', v as ActivityLevel); },
          onClose: () => setEditField(null),
        };
      case 'height':
        return {
          type: 'height',
          visible: true,
          title: 'Height',
          valueCm: profile.heightCm ? String(profile.heightCm) : '',
          onApply: (v) => { return updateFieldAndRecalc('heightCm', v.trim() ? Number(v) : undefined); },
          onClose: () => setEditField(null),
        };
      case 'weight':
        return {
          type: 'numeric',
          visible: true,
          title: 'Weight',
          value: profile.weightKg ? String(Math.round(profile.weightKg * 2.20462)) : '',
          unit: 'lbs',
          placeholder: '70',
          onApply: (v) => { return updateFieldAndRecalc('weightKg', v.trim() ? Math.round(Number(v) * 0.453592 * 10) / 10 : undefined); },
          onClose: () => setEditField(null),
        };
      case 'age':
        return {
          type: 'numeric',
          visible: true,
          title: 'Age',
          value: age ? String(age) : '',
          unit: 'years',
          placeholder: '25',
          onApply: (v) => {
            const ageNum = v.trim() ? Number(v) : NaN;
            const year = new Date().getFullYear() - ageNum;
            return updateFieldAndRecalc('birthday', `${year}-01-01`);
          },
          onClose: () => setEditField(null),
        };
      default:
        return null;
    }
  }

  const sheetProps = getEditSheetProps();

  const heightLabel = profile.heightCm ? `${Math.floor(profile.heightCm / 2.54 / 12)}'${Math.round(profile.heightCm / 2.54 % 12)}"` : '—';
  const weightLabel = profile.weightKg ? `${Math.round(profile.weightKg * 2.20462)} lb` : '—';
  const activityLabel = ACTIVITY_OPTIONS.find((o) => o.id === profile.activity)?.label ?? '—';

  return (
    <>
    <ScreenBackground>
      <TabTitleHeader
        title="Profile"
        subtitle={email}
        right={<View style={s.avatar}><Text style={s.avatarText}>{initials}</Text></View>}
      />
      <ScrollView testID="profile-scroll" contentContainerStyle={{ paddingBottom: Math.max(100, tabBarClearance + 24) }}
        scrollIndicatorInsets={{ bottom: tabBarClearance }} keyboardShouldPersistTaps="handled">

        {macroTargets && (
          <>
            <View style={s.sectionHead}>
              <Text style={s.sectionTitle}>Per-meal targets</Text>
              <Pressable testID="profile-edit-meal-targets-link" onPress={() => setFilterVisible(true)} hitSlop={10} accessibilityRole="button">
                <Text style={s.sectionAction}>Edit</Text>
              </Pressable>
            </View>
            <Pressable testID="profile-edit-meal-targets" style={s.macroStrip} onPress={() => setFilterVisible(true)}>
              <MacroBlock label="Protein" value={macroTargets.protein || '—'} unit="g" color={MACRO_COLORS.protein} />
              <MacroBlock label="Carbs" value={macroTargets.carbs || '—'} unit="g" color={MACRO_COLORS.carbs} />
              <MacroBlock label="Fat" value={macroTargets.fat || '—'} unit="g" color={MACRO_COLORS.fat} />
              <MacroBlock label="Calories" value={macroTargets.calories || '—'} unit="" color={EDITORIAL.text} />
            </Pressable>
          </>
        )}

        <Text style={[s.sectionTitle, s.sectionLone]}>About you</Text>
        <ListRow testID="profile-edit-goal" label="Goal" value={formatGoal(profile.goal)} onPress={() => openEditField('goal')} />
        <ListRow testID="profile-edit-age" label="Age" value={age ? String(age) : '—'} onPress={() => openEditField('age')} />
        <ListRow testID="profile-edit-height" label="Height" value={heightLabel} onPress={() => openEditField('height')} />
        <ListRow testID="profile-edit-weight" label="Weight" value={weightLabel} onPress={() => openEditField('weight')} />
        <ListRow testID="profile-edit-activity" label="Activity" value={activityLabel} onPress={() => openEditField('activity')} />

        {legacyTargetMode && (
          <ListRow testID="profile-restore-older-target"
            label={`Restore older ${legacyTargetMode === 'search' ? 'search filter' : 'meal target'}`}
            onPress={offerLegacyRestore} />
        )}

        {__DEV__ && <View style={s.devControl}><DevTestAccountControl /></View>}

        {isTestflightOta() && (
          <Text testID="profile-ota-diagnostics" selectable style={s.otaDiagnostics}>
            {(({ updateId, channel, runtimeVersion, isEmbeddedLaunch }) =>
              `Update ${updateId}\nChannel ${channel} - ${isEmbeddedLaunch ? 'embedded' : 'downloaded'}\nRuntime ${runtimeVersion.slice(0, 8)}`)(otaDiagnostics())}
          </Text>
        )}

        <Text style={[s.sectionTitle, s.sectionLone]}>Help</Text>
        <ListRow testID="profile-feedback" label="Send feedback" onPress={() => router.push('/feedback-board')} />
        <ListRow testID="profile-privacy" label="Privacy" onPress={() => openLegalLink('privacy')} />
        <ListRow testID="profile-terms" label="Terms" onPress={() => openLegalLink('terms')} />
        <ListRow testID="profile-support" label="Support" onPress={() => openLegalLink('support')} />

        <Text style={[s.sectionTitle, s.sectionLone]}>Account</Text>
        <ListRow testID="profile-logout" label="Log out" onPress={handleLogout} />
        <ListRow testID="profile-delete-account" label="Delete account" danger onPress={confirmDelete} />

        {/* Estimates are planning information, not medical advice (App Store listing, #953) */}
        <Text testID="profile-disclaimer" style={s.disclaimer}>
          Nutrition values are estimates and approximate planning information, not medical advice.
        </Text>

      </ScrollView>
    </ScreenBackground>

    <FilterPopup
      visible={filterVisible}
      values={macroTargets ?? { protein: '', carbs: '', fat: '', calories: '' }}
      mode="complete"
      goal={profile.goal}
      onApply={async (updated) => {
        if (!await saveMacroTargets(updated)) throw new Error('Account changed while saving targets');
        await queueSavedProfileToServer();
        deliverQueuedProfile();
        setFilterVisible(false);
        setMacroTargets(updated);
        trackMacroTargetsEdited({
          entry_point: 'profile',
          has_protein: updated.protein !== '',
          has_carbs: updated.carbs !== '',
          has_fat: updated.fat !== '',
          has_calories: updated.calories !== '',
        });
      }}
      onClose={() => setFilterVisible(false)}
    />

    {sheetProps && <ProfileEditSheet {...sheetProps} />}
    </>
  );
}

function MacroBlock({ label, value, unit, color }: { label: string; value: string; unit: string; color: string }) {
  return (
    <View style={s.macroBlock}>
      <View style={[s.macroDot, { backgroundColor: color }]} />
      <Text style={[s.macroValue, { color }]}>{value}<Text style={s.macroUnit}>{unit}</Text></Text>
      <Text style={s.macroLabel}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: EDITORIAL.creamCard, alignItems: 'center', justifyContent: 'center' },
  devControl: { paddingHorizontal: 18, marginTop: 16 },
  avatarText: { fontFamily: FONTS.frauncesDisplay, fontSize: 20, color: EDITORIAL.green },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingTop: 18, paddingBottom: 10 },
  sectionTitle: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 13, fontWeight: '700', color: EDITORIAL.textSoft },
  sectionLone: { paddingHorizontal: 18, paddingTop: 26, paddingBottom: 8 },
  sectionAction: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 14, fontWeight: '700', color: EDITORIAL.greenAccent },
  macroStrip: { flexDirection: 'row', paddingHorizontal: 6, paddingBottom: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: EDITORIAL.border },
  macroBlock: { flex: 1, alignItems: 'center', gap: 3 },
  macroDot: { width: 6, height: 6, borderRadius: 3 },
  macroValue: { fontFamily: FONTS.frauncesRegular, fontSize: 24, letterSpacing: -0.6 },
  macroUnit: { fontFamily: FONTS.nunitoSans, fontSize: 12, fontWeight: '500', color: EDITORIAL.textSoft },
  macroLabel: {
    fontFamily: FONTS.nunitoSansSemiBold,
    fontSize: 9,
    fontWeight: '600',
    color: EDITORIAL.textSoft,
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  otaDiagnostics: { fontFamily: FONTS.nunitoSans, fontSize: 11, lineHeight: 15, color: EDITORIAL.textSoft, textAlign: 'center', marginTop: 12 },
  disclaimer: { fontFamily: FONTS.nunitoSans, fontSize: 12, lineHeight: 17, color: EDITORIAL.textSoft, paddingHorizontal: 18, marginTop: 20 },
});
