# Meta attribution build - App Privacy packet

This packet records the App Privacy answers for the first build with Meta's SDK, the tracking prompt and RevenueCat's Meta Ads link (the version after 1.0.3).
It stops at TestFlight.
Nothing here is published or submitted; the answers go into App Store Connect only with an App Store submission the owner asks for, and only the owner presses Release.

## What the build does

- Meta's SDK (`react-native-fbsdk-next`) sends install and app-open events. Its plugin adds the SKAdNetwork IDs `v9wttpbfk9.skadnetwork` and `n38lu8286q.skadnetwork`.
- Apple's tracking prompt (`expo-tracking-transparency`) shows once, right after sign-in and before the free-trial screen, for new accounts only. Purpose line: "Fitsy uses this to measure and improve its ads on Instagram."
- After RevenueCat configures, and again after the tracking answer, the app calls `collectDeviceIdentifiers()` and `setFBAnonymousID()`.
- RevenueCat's Meta Ads integration sends trial, paid and renewal events from its server over the Conversions API, only for people who allowed tracking (the not-authorized switch stays off).
- The integration's Qualified trial event is on with a 12-hour auto-renew check, so Meta can optimize an App Promotion campaign for trials that did not cancel at once. It is set in RevenueCat's Integrations, Meta Ads page, with no app release.
- Meta's automatic in-app purchase logging is off in the Meta app, so purchases are never counted twice.
- No email address or phone number is sent to Meta.

## App Privacy answers (adds to submission-1.0.1-build-13.md section 5)

| Data type (Apple category) | What is sent | Linked to user | Tracking | Purpose |
| --- | --- | --- | --- | --- |
| Identifiers - Device ID | IDFA (after Allow), IDFV, Meta anonymous ID | Yes | Yes | Developer's Advertising or Marketing, Analytics |
| Identifiers - User ID | Hashed account ID RevenueCat sends Meta | Yes | Yes | Developer's Advertising or Marketing |
| Purchases - Purchase History | Trial, paid and renewal events | Yes | Yes | Developer's Advertising or Marketing, Analytics |
| Usage Data - Product Interaction | Install and app-open events | Yes | Yes | Developer's Advertising or Marketing, Analytics |
| Location - Coarse Location | Add only if Meta's guidance says Meta derives location from the IP address RevenueCat sends | Yes | Yes | Developer's Advertising or Marketing |

All other rows keep the answers in `submission-1.0.1-build-13.md`.
"Do you or your third-party partners use data for tracking" becomes Yes.
The Privacy Policy at `https://fitsy.org/privacy` is updated in the same pull request to match.

## EAS environment

Set `META_APP_ID` and `META_CLIENT_TOKEN` in the EAS production environment with plain text or sensitive visibility.
A value saved as secret is unreadable to `eas env:exec` and `eas update`, so the release receipt would miss the Meta plugin, post-submit would refuse the build and later OTAs would target a runtime no binary has.
Both values are readable from any shipped Info.plist.

## Release checks

1. The processed build's Info.plist has both SKAdNetwork IDs, `NSUserTrackingUsageDescription`, `FacebookAppID` and `FacebookClientToken`.
2. Meta Events Manager shows install and app-open events from the build.
3. A RevenueCat customer from the build shows `$fbAnonId`, `$idfv` and `$attConsentStatus`, plus `$idfa` after Allow.
4. An Apple sandbox trial shows a Meta delivery row with a 200 answer in RevenueCat's customer history.
5. A sandbox trial that is still set to renew after the 12-hour check shows a Qualified trial delivery row with a 200 answer.
6. No purchase event from the device reaches Meta.
