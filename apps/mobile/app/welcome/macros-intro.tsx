import { Redirect } from 'expo-router';

// Manual target entry is gone; older checkpoints and links enter the guided questions.
export default function LegacyOnboardingScreen() {
  return <Redirect href="/welcome/height" />;
}
