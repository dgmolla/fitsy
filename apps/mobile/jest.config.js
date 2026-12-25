/** @type {import('jest').Config} */
const config = {
  projects: [
    {
      displayName: 'lib',
      preset: 'ts-jest',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/lib/**/*.test.ts'],
      testPathIgnorePatterns: [
        '<rootDir>/lib/useLocation.test.ts',
        '<rootDir>/lib/useEntitlementMismatch.test.ts',
        '<rootDir>/lib/useRedirectOnceEntitled.test.ts',
      ],
      moduleNameMapper: {
        '^posthog-react-native$': '<rootDir>/__mocks__/posthog-react-native.ts',
        '^@fitsy/shared$': '<rootDir>/../../packages/shared/src/index.ts',
        '^@fitsy/shared/(.*)$': '<rootDir>/../../packages/shared/src/$1',
        '^expo-location$': '<rootDir>/__mocks__/expo-location.ts',
        '^expo-apple-authentication$': '<rootDir>/__mocks__/expo-apple-authentication.ts',
        '^expo-auth-session(/.*)?$': '<rootDir>/__mocks__/expo-auth-session.ts',
        '^expo-web-browser$': '<rootDir>/__mocks__/expo-web-browser.ts',
        '^expo-router$': '<rootDir>/__mocks__/expo-router.ts',
        '^expo-crypto$': '<rootDir>/__mocks__/expo-crypto.ts',
        '^@supabase/supabase-js$': '<rootDir>/__mocks__/supabase-js.ts',
        '^react-native-url-polyfill/auto$': '<rootDir>/__mocks__/react-native-url-polyfill-auto.ts',
        '^expo-secure-store$': '<rootDir>/__mocks__/expo-secure-store.ts',
        '^react-native$': '<rootDir>/__mocks__/react-native.ts',
        '^react-native-purchases$': '<rootDir>/__mocks__/react-native-purchases.ts',
        '^react-native-purchases-ui$': '<rootDir>/__mocks__/react-native-purchases-ui.ts',
        '^react-native-fbsdk-next$': '<rootDir>/__mocks__/react-native-fbsdk-next.ts',
        '^expo-tracking-transparency$': '<rootDir>/__mocks__/expo-tracking-transparency.ts',
        '^expo-constants$': '<rootDir>/__mocks__/expo-constants.ts',
        '^expo-updates$': '<rootDir>/__mocks__/expo-updates.ts',
      },
      transform: {
        '^.+\\.tsx?$': [
          'ts-jest',
          {
            tsconfig: {
              module: 'CommonJS',
              moduleResolution: 'node',
              // Keep the app's workspace aliases when dependencies are linked
              // from another checkout, matching moduleNameMapper above.
              strict: true,
            },
          },
        ],
      },
    },
    {
      displayName: 'hooks',
      preset: 'jest-expo',
      testEnvironment: 'node',
      testMatch: [
        '<rootDir>/lib/useLocation.test.ts',
        '<rootDir>/lib/useEntitlementMismatch.test.ts',
        '<rootDir>/lib/useRedirectOnceEntitled.test.ts',
        '<rootDir>/lib/usePurchases.boot.catalog.test.tsx',
        '<rootDir>/lib/usePurchases.boot.eligibility.test.tsx',
        '<rootDir>/lib/usePurchases.boot.verdict.test.tsx',
        '<rootDir>/lib/usePurchases.staleBoot.test.tsx',
        '<rootDir>/lib/usePurchases.sync.test.tsx',
        '<rootDir>/lib/usePurchases.signin.test.tsx',
        '<rootDir>/lib/usePurchases.signout.test.tsx',
        '<rootDir>/lib/usePurchases.purchase.test.tsx',
        '<rootDir>/lib/usePurchases.restoreHistory.test.tsx',
      ],
      moduleNameMapper: {
        '^@fitsy/shared$': '<rootDir>/../../packages/shared/src/index.ts',
        '^@fitsy/shared/(.*)$': '<rootDir>/../../packages/shared/src/$1',
        '^expo-location$': '<rootDir>/__mocks__/expo-location.ts',
        '^expo-apple-authentication$': '<rootDir>/__mocks__/expo-apple-authentication.ts',
        '^expo-auth-session(/.*)?$': '<rootDir>/__mocks__/expo-auth-session.ts',
        '^expo-web-browser$': '<rootDir>/__mocks__/expo-web-browser.ts',
        '^expo-router$': '<rootDir>/__mocks__/expo-router.ts',
        '^expo-crypto$': '<rootDir>/__mocks__/expo-crypto.ts',
      },
    },
    {
      // Component render tests: jest-expo's own (react-native) environment,
      // no node override, so StyleSheet/Modal/etc. are the real RN mocks.
      displayName: 'components',
      preset: 'jest-expo',
      setupFiles: ['<rootDir>/__mocks__/test-env.cjs'],
      testMatch: ['<rootDir>/components/**/*.test.tsx'],
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/$1',
        // Expo Router's hoisted test helper resolves the mobile workspace peer here.
        '^@testing-library/react-native$': require.resolve('@testing-library/react-native'),
        '^@fitsy/shared$': '<rootDir>/../../packages/shared/src/index.ts',
        '^@fitsy/shared/(.*)$': '<rootDir>/../../packages/shared/src/$1',
      },
    },
  ],
};

module.exports = config;
