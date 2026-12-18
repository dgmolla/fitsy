import React, { useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { ScreenBackground } from '@/components/ScreenBackground';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import { Ionicons } from '@expo/vector-icons';
import { Pressable } from 'react-native';
import { appleSignIn, completeGoogleSignIn, devLogin } from '@/lib/authClient';
import { readAccountOnboarding, rememberAccountOnboarding } from '@/lib/accountHistory';
import { requireProfileFromServer } from '@/lib/profileSync';
import { useTheme } from '@/lib/theme';
import { BRAND, EDITORIAL, FONTS } from '@/lib/brand';
import { trackAuthFailure, trackAuthSuccess } from '@/lib/analytics';

WebBrowser.maybeCompleteAuthSession();

const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;

/** Sign in, keeping first-time setup open for an account that has not finished it. */
async function signInKeepingSetup<T extends { isNewUser?: boolean; user: { id: string } }>(signIn: () => Promise<T>): Promise<T> {
  // Read before signing in: adopting the session clears this device's mark.
  const unfinished = await readAccountOnboarding();
  const result = await signIn();
  // Apple and Google create a missing account instead of rejecting it, so a
  // person without one can sign up here. Like an account created at the
  // onboarding sign-in step, it resumes onboarding rather than opening plans.
  if (result.isNewUser || result.user.id === unfinished) await rememberAccountOnboarding(result.user.id);
  return result;
}

export default function LoginScreen() {
  const { colors } = useTheme();
  const [appleLoading, setAppleLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const [, response, promptGoogleAsync] = Google.useIdTokenAuthRequest({
    iosClientId: GOOGLE_IOS_CLIENT_ID ?? 'not-configured',
    clientId: GOOGLE_WEB_CLIENT_ID,
  });

  useEffect(() => {
    if (response?.type === 'success') {
      const idToken = response.params['id_token'];
      setGoogleLoading(true);
      signInKeepingSetup(() => completeGoogleSignIn(idToken))
        .then(async (result) => {
          trackAuthSuccess({ provider: 'google', is_new_user: result.isNewUser });
          await requireProfileFromServer();
          setGoogleLoading(false);
          router.replace('/');
        })
        .catch((err: Error) => {
          trackAuthFailure({ provider: 'google', error_message: err.message });
          setGoogleLoading(false);
          Alert.alert('Sign In Failed', err.message);
        });
    } else if (response?.type === 'error') {
      trackAuthFailure({ provider: 'google', error_message: response.error?.message });
      Alert.alert('Google Sign In Error', response.error?.message ?? 'Unknown error');
    }
  }, [response]);

  async function handleAppleSignIn() {
    setAppleLoading(true);
    try {
      const result = await signInKeepingSetup(appleSignIn);
      trackAuthSuccess({ provider: 'apple', is_new_user: result.isNewUser });
      await requireProfileFromServer();
      router.replace('/');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Apple Sign In failed';
      if (!msg.includes('canceled')) {
        trackAuthFailure({ provider: 'apple', error_message: msg });
        Alert.alert('Sign In Failed', msg);
      }
    } finally {
      setAppleLoading(false);
    }
  }

  async function handleGoogleSignIn() {
    if (!GOOGLE_IOS_CLIENT_ID) {
      Alert.alert('Not Configured', 'Google Sign In is not configured yet.');
      return;
    }
    await promptGoogleAsync();
  }

  const [devLoading, setDevLoading] = useState(false);

  async function handleDevLogin() {
    setDevLoading(true);
    try {
      await signInKeepingSetup(devLogin);
      trackAuthSuccess({ provider: 'dev', is_new_user: false });
      await requireProfileFromServer();
      router.replace('/');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Dev login failed';
      trackAuthFailure({ provider: 'dev', error_message: msg });
      Alert.alert('Dev Login Failed', msg);
    } finally {
      setDevLoading(false);
    }
  }

  const isLoading = appleLoading || googleLoading || devLoading;

  return (
    <ScreenBackground>
      <View style={styles.content}>
        <View style={styles.header}>
          <Text style={styles.logo}>{BRAND.name}</Text>
          <Text style={[styles.title, { color: colors.textPrimary }]}>Welcome back</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            Sign in to continue finding meals that fit your goals.
          </Text>
        </View>

        <View style={styles.buttons}>
          <Pressable
            testID="login-apple"
            style={[styles.appleBtn, { backgroundColor: colors.textPrimary }, isLoading && styles.disabled]}
            onPress={handleAppleSignIn}
            disabled={isLoading}
            accessibilityRole="button"
            accessibilityLabel="Continue with Apple"
          >
            <Ionicons name="logo-apple" size={20} color={colors.bg} />
            <Text style={[styles.appleTxt, { color: colors.bg }]}>
              {appleLoading ? 'Signing in...' : 'Continue with Apple'}
            </Text>
          </Pressable>

          <Pressable
            testID="login-google"
            style={[styles.googleBtn, { borderColor: colors.border }, isLoading && styles.disabled]}
            onPress={handleGoogleSignIn}
            disabled={isLoading}
            accessibilityRole="button"
            accessibilityLabel="Continue with Google"
          >
            <Ionicons name="logo-google" size={20} color={colors.textPrimary} />
            <Text style={[styles.googleTxt, { color: colors.textPrimary }]}>
              {googleLoading ? 'Signing in...' : 'Continue with Google'}
            </Text>
          </Pressable>

          {__DEV__ && (
            <Pressable
              testID="login-dev"
              style={[styles.googleBtn, { borderColor: colors.border }, isLoading && styles.disabled]}
              onPress={handleDevLogin}
              disabled={isLoading}
              accessibilityRole="button"
            >
              <Ionicons name="code-slash" size={20} color={colors.textTertiary} />
              <Text style={[styles.googleTxt, { color: colors.textTertiary }]}>
                {devLoading ? 'Signing in...' : 'Dev Login (skip auth)'}
              </Text>
            </Pressable>
          )}
          <Pressable testID="login-start-over" onPress={() => router.replace('/welcome/problem')}
            disabled={isLoading} accessibilityRole="button" style={styles.startOver}>
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>New here? Start over</Text>
          </Pressable>
        </View>
      </View>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flex: 1, paddingHorizontal: 24, justifyContent: 'center', gap: 40 },
  header: { gap: 8 },
  logo: { fontFamily: FONTS.frauncesDisplay, fontSize: 42, color: EDITORIAL.green, letterSpacing: -2, marginBottom: 8 },
  title: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 28, fontWeight: '700' },
  subtitle: { fontFamily: FONTS.nunitoSans, fontSize: 15, lineHeight: 22 },
  buttons: { gap: 12 },
  appleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: 14,
    paddingVertical: 16,
  },
  appleTxt: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 16, fontWeight: '600' },
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: 14,
    paddingVertical: 16,
    borderWidth: 1.5,
  },
  googleTxt: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 16, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  startOver: { alignItems: 'center', paddingVertical: 12 },
});
