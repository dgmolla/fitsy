import type { Metadata } from "next";
import styles from "../legal.module.css";
import { Nav } from "@/components/Nav";
import { LegalFooter } from "@/components/LegalFooter";

export const metadata: Metadata = {
  title: "Privacy Policy — Fitsy",
  description:
    "How Fitsy collects, uses, and protects your data. We do not sell your data.",
};

const PRIVACY_EMAIL = "privacy@fitsy.app";
const EFFECTIVE_DATE = "December 25, 2026";

export default function PrivacyPage() {
  return (
    <main className={styles.page}>
      <Nav />
      <article className={styles.container}>
        <span className={styles.kicker}>Legal</span>
        <h1 className={styles.title}>Privacy Policy</h1>
        <p className={styles.updated}>Last updated {EFFECTIVE_DATE}</p>

        <p className={styles.lede}>
          Fitsy helps you find restaurants near you with meals that match your
          macro targets. This policy explains what we collect, why, and the
          control you have over it. The short version: we don&rsquo;t sell your
          data, and we collect as little as we can to make the app work.
        </p>

        <section className={styles.section}>
          <h2>Information we collect</h2>

          <h3>Account information</h3>
          <p>
            When you sign in with Apple or Google, we receive your name and
            email address to create and identify your account. If you use Sign
            in with Apple&rsquo;s &ldquo;Hide My Email&rdquo; feature, we only
            ever see the relay address Apple provides. We also create an
            internal account ID that identifies your account across Fitsy.
          </p>

          <h3>Location</h3>
          <p>
            With your permission, Fitsy uses your device&rsquo;s precise
            location <strong>while you are using the app</strong> to find and
            rank nearby restaurants. Your device sends the coordinates to our
            servers with each search so we can return nearby results. We do
            not track your location in the background, and we do not store
            your location history on our servers. You can revoke location access at any time in your
            device&rsquo;s Settings.
          </p>

          <h3>Launch waitlist</h3>
          <p>
            Fitsy launches city by city. If your area isn&rsquo;t covered yet
            and you tap &ldquo;Notify me at launch,&rdquo; we save your email
            and a <strong>coarse, city-level</strong> location so we can let
            you know when Fitsy goes live near you &mdash; by push notification
            and email. If you join the waitlist on fitsy.org instead, we save
            only the email address you enter; no account or location is
            created. Both go on one launch list. We may also send you
            occasional Fitsy updates by email. Every marketing email includes
            an unsubscribe link; you can also email{" "}
            <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a> to be
            removed. Unsubscribing stops marketing email but does not affect
            account or service messages. We keep that location only for this
            purpose, and only if you opt in.
          </p>

          <h3>Profile, targets and saved items</h3>
          <p>
            If you enter them, we store your height, weight, birthday, sex,
            activity level and goal, along with the calorie and macro targets
            you set or accept, and your saved restaurants and meals. This
            information is linked to your account. It is stored so the app can
            rank results for you and sync across sessions, and it is used only
            to power features inside Fitsy.
          </p>

          <h3>Feedback</h3>
          <p>
            If you send feedback from the app, we store your message with your
            account. Feedback you submit also appears as a public post on the
            in-app feedback board, where other people can see and vote on it.
            Do not include personal information in a post.
          </p>

          <h3>Notifications</h3>
          <p>
            If you allow notifications, we store a push notification token for
            your device with your account so we can send notifications you
            have asked for, such as a launch announcement for your area.
            Reminders you turn on are scheduled on your device.
          </p>

          <h3>Subscription information</h3>
          <p>
            Subscriptions are processed by Apple through the App Store. We
            receive a transaction identifier and your subscription status from
            Apple to unlock features. We use RevenueCat to manage subscription
            status; RevenueCat receives your purchase information and your
            account ID. We never receive or store your payment card details.
          </p>

          <h3>Usage analytics</h3>
          <p>
            We use PostHog to collect product analytics (for example, which
            screens are used and which features are popular) so we can
            improve the app. When you&rsquo;re signed in, this activity is
            linked to your account &mdash; your user ID, and your email if
            you&rsquo;ve shared one with us &mdash; so it is not anonymous.
            We filter out location, nutrition values, and other sensitive
            fields before they reach PostHog, and we turn off IP-based
            location in PostHog. We do not use this data to
            track you across other companies&rsquo; apps or websites. We do not
            use this PostHog data for advertising. Fitsy reads your
            Advertising Identifier (IDFA) only if you allow tracking when it
            asks.
          </p>
          <p>
            Fitsy currently serves the Los Angeles area only, so this
            account-linked activity is also used to measure LA launch
            adoption. There is no separate opt-in for this &mdash; it is the
            same identity-linked usage data described above, not a distinct
            tracking program. Fitsy&rsquo;s own staff and test accounts are
            excluded from these counts.
          </p>

          <h3>Crash reports</h3>
          <p>
            We use Sentry to receive crash reports so we can fix problems. We
            remove personal details from reports from the app&rsquo;s code and
            do not attach your account to them. Reports of crashes in the
            device&rsquo;s native code are sent in the standard form and
            include your device model, operating system version, the app
            version and technical details of the crash.
          </p>

          <h3>App updates</h3>
          <p>
            Fitsy can receive app updates through Expo&rsquo;s update service.
            When the app checks for an update, Expo receives the app&rsquo;s
            version, release channel and the request details any internet
            service receives, such as your IP address.
          </p>
        </section>

        <section className={styles.section}>
          <h2>How we use your information</h2>
          <ul>
            <li>To show and rank restaurants that fit your macro targets.</li>
            <li>To create and secure your account.</li>
            <li>To manage your subscription and unlock paid features.</li>
            <li>To understand product usage in aggregate and improve Fitsy.</li>
          </ul>
        </section>

        <section className={styles.section}>
          <h2>Service providers</h2>
          <p>
            We use these service providers to run Fitsy, and each receives only
            the information described above for its purpose: Apple and Google
            (sign-in), Supabase (account sign-in), RevenueCat (subscriptions),
            PostHog (product analytics), Sentry (crash reports), Expo
            (app updates) and Meta (measuring Fitsy&rsquo;s ads). Apart from
            Meta as described above, they process data on our behalf and do
            not use it to advertise to you.
          </p>
        </section>

        <section className={styles.section}>
          <h2>What we don&rsquo;t do</h2>
          <p>
            We do not sell your personal data or share it with data
            brokers.
          </p>
          <p>
            If you allow tracking when Fitsy asks, we share your
            device&rsquo;s advertising identifier and your app install, free
            trial and subscription events with Meta to measure Fitsy&rsquo;s
            ads. If you ask Fitsy not to track, Meta receives only install and
            app-open events, without your advertising identifier.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Your rights and choices</h2>
          <p>
            You can access, export, or delete your data at any time. To delete
            your account and all associated data, open Fitsy, go to{" "}
            <strong>Profile &rarr; Delete account</strong>. This permanently
            removes your account, your profile details (height, weight,
            birthday, sex, activity level and goal), saved items, macro
            targets, feedback and subscription record from our systems.
            Deleting your Fitsy account does not cancel your Apple
            subscription; manage that in your App Store account settings.
            Deleting your account does not by itself remove records held by
            our analytics, crash reporting and subscription providers; email
            us to request removal of those. You can also email us at{" "}
            <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a> to request
            access, export, or deletion.
          </p>
          <p>
            Depending on where you live (for example, under GDPR or CCPA), you
            may have additional rights to access, correct, or restrict the
            processing of your data. We honor these requests regardless of your
            location.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Data retention</h2>
          <p>
            We keep your account data for as long as your account is active.
            When you delete your account, we delete the associated data
            promptly, except where we are required to retain limited records for
            legal or financial compliance.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Health disclaimer</h2>
          <div className={styles.callout}>
            <p>
              Macro estimates in Fitsy are AI-generated and approximate. They
              are intended as a planning guide, not medical or clinical
              nutrition advice. Always consult a registered dietitian or
              physician for health decisions.
            </p>
          </div>
        </section>

        <section className={styles.section}>
          <h2>Children</h2>
          <p>
            Fitsy is not directed to children under 13, and we do not knowingly
            collect personal information from them.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Changes to this policy</h2>
          <p>
            We may update this policy from time to time. When we do, we will
            revise the &ldquo;Last updated&rdquo; date above and, for material
            changes, notify you in the app.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Contact</h2>
          <p>
            Questions about your privacy? Email{" "}
            <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>.
          </p>
        </section>
      </article>
      <LegalFooter />
    </main>
  );
}
