# Auth Architecture

> **Status:** living · **Last verified:** 2026-06-12

End-to-end reference for Fitsy authentication: mobile UX, provider flows, JWT verification, middleware, token storage, and open security items.

---

## Data access

Every restaurant endpoint, including guided previews and aggregate stats, and every other data endpoint requires a valid Bearer session.
The server validates the Supabase issuer, authenticated audience, expiry, subject, email and account role, and rejects anonymous-user sessions.
Authentication runs before validation, entitlement queries and cached results; a free subscription can return a locked sample only after sign-in.
The mobile client gets current tokens from the SDK for all data reads and writes, including preview, stats and flag requests.
Onboarding signs in before the location lookup; expired sessions and anonymous restaurant deep links preserve a bounded local destination across authentication and cold resume.
The guided client cache is scoped to the current account and is unavailable after sign-out.
See [API authentication and limits](api-reference.md#authentication-and-rate-limits) for quotas, exact public exceptions and the automatic route regression.

Auth POST bodies are limited to 64 KiB of actual bytes, including chunked requests and ignored fields.
The bounded schemas in `apps/api/lib/authInput.ts` accept Apple/Google identity tokens up to 16,384 characters, Apple nonces up to 256, authorization codes up to 4,096, and Apple name components up to 100 each.
Apple's optional email, nullable full name and nullable name components remain supported; authorization codes are accepted but not used for verification.
Password credentials accept normalized email addresses up to 254 characters and passwords up to 1,024; registration retains the eight-character minimum and accepts names up to 200 characters.
Malformed shapes and out-of-range fields return `400 { error: "Invalid authentication input" }`; invalid JSON returns `400 { error: "Invalid JSON body" }` and oversized bodies return `413 { error: "Request body too large" }`.
Unexpected provider or persistence failures return safe JSON errors, and operational diagnostics omit credentials, provider bodies, personal attributes and account identifiers.
Provider outages return `503 { error: "Authentication provider unavailable" }`; unexpected handler or database failures return `500 { error: "Internal server error" }`.
Both server and mobile Supabase transports contain rejected fetch errors before the SDK can log them, and the mobile RevenueCat log handler reports fixed warning/error codes without forwarding SDK messages.

## Overview

Fitsy uses **Apple Sign-In** and **Google Sign-In** as the only production auth paths. Both are implemented via Supabase's `signInWithIdToken`, which delegates JWKS-based verification to the identity provider (Apple or Google). The resulting Supabase JWT is verified on every protected API request using `jose` against Supabase's own JWKS endpoint — no local `JWT_SECRET` or HS256 signing exists in the codebase.

```mermaid
graph TD
    subgraph Mobile["Mobile (Expo)"]
        A1[Welcome screen\nApple / Google buttons]
        A2[authClient.ts]
        A3[(AsyncStorage\nfitsy:authToken ⚠️ SEC-01)]
    end

    subgraph API["API Backend (Next.js / Vercel)"]
        B1["/api/auth/apple\n/api/auth/google\n(public)"]
        B2["requireAuth middleware\napps/api/lib/auth.ts"]
        B3["verifyToken\napps/api/services/authService.ts\njose JWKS (ES256)"]
        B4[Protected routes]
    end

    subgraph External
        SB["Supabase Auth\nsignInWithIdToken"]
        SB_JWKS["Supabase JWKS\n{SUPABASE_URL}/auth/v1\n/.well-known/jwks.json"]
        AppleJWKS["Apple JWKS\nappleid.apple.com/auth/keys"]
        GoogleJWKS["Google JWKS\noauth2.googleapis.com"]
    end

    A1 --> A2
    A2 --> B1
    B1 --> SB
    SB -->|verify Apple token| AppleJWKS
    SB -->|verify Google token| GoogleJWKS
    SB -->|"{ session.access_token }"| B1
    B1 --> A2
    A2 --> A3
    A2 -->|"Authorization: Bearer JWT"| B2
    B2 --> B3
    B3 -->|ES256 verify + iss + aud| SB_JWKS
    B3 --> B4
```

---

## Mobile UX

The welcome screen (`app/welcome/signin.tsx` and `app/welcome/login.tsx`) shows two buttons: **Continue with Apple** and **Continue with Google**. There is no email/password input in the production UI — see [Legacy note](#legacy-emailpassword-deprecated) below.

### Token Storage (SEC-01 — resolved)

After a successful auth flow, the Supabase SDK persists the full session through its `expo-secure-store` adapter.
The shared `adoptSession` helper rejects SDK errors and missing sessions before any caller continues navigation.
Only then does it copy the confirmed session's access token into the legacy `fitsy_authToken` key, including any token refreshed during adoption.
Failed sign-in cannot leave a new legacy token that a cold launch mistakes for authenticated checkout.

### No-trial checkout

Anonymous checkout after a prior paywall decline enters sign-in before showing plans, including payment deep links and interrupted checkout resumes.
Provider cancellation, rejected credentials and failed session adoption leave the selected meal on sign-in with purchase controls unavailable.
Successful sign-in preserves the meal and uses the account's entitlement verdict to choose payment, resubscribe or the purchased destination.
Purchase and restore recheck the session and native account before invoking the store, including when the session expires while plans are open.
Automatic session expiry preserves the pending selection with its original account ownership, so another account cannot read or claim it.
An authenticated API rejection resumes a pending no-trial checkout at sign-in after clearing expired tokens.
Explicit logout and account deletion abandon the checkout through `clearToken()`; expiry uses `clearToken({ reason: 'session-expired' })`.
Trial invitations, reminders and out-of-area routes retain their existing behavior.
Development login is guarded by `__DEV__` in both the interface and the shared authentication helper.

```mermaid
flowchart LR
    A[Anonymous no-trial checkout] --> S[Sign in with selected meal]
    S --> C{Session established}
    C -->|Failed or cancelled| S
    C -->|Confirmed| V{Account verdict}
    V -->|Never subscribed| P[Payment]
    V -->|Expired| R[Resubscribe]
    V -->|Active| M[Selected meal]
    V -->|Unknown| U[Subscription check]
```

> **SEC-01 (resolved by S-200, 2026-04-26):** the original design stored the JWT in unencrypted `AsyncStorage`. It was migrated to `expo-secure-store` (iOS Keychain / Android Keystore); no auth token is held in AsyncStorage. This is no longer an open risk — relevant because Fitsy ships direct to the public App Store (no trusted-tester beta).

---

## Sign-In Flows

### Apple Sign-In

**File:** `apps/api/app/api/auth/apple/route.ts`

```mermaid
sequenceDiagram
    participant App as iOS App (expo-apple-authentication)
    participant API as POST /api/auth/apple
    participant Supa as Supabase Auth
    participant DB as PostgreSQL (User)

    App->>App: Generate SHA-256 nonce
    App->>App: signInAsync() → identityToken, authorizationCode, fullName
    App->>API: POST { identityToken, authorizationCode, nonce, fullName? }

    API->>API: Validate required fields
    API->>Supa: signInWithIdToken({ provider: "apple", token, nonce })
    Note over Supa: Supabase verifies Apple JWT signature<br/>against Apple JWKS (appleid.apple.com/auth/keys)<br/>Checks aud, iss, exp, nonce

    alt Supabase verification fails
        Supa-->>API: error
        API-->>App: 401 { "error": "Invalid identity token" }
    else Supabase verification succeeds
        Supa-->>API: { session: { access_token }, user: { id, email } }
        API->>DB: findUnique({ id: user.id })
        Note over API,DB: Account linking: if ID not found,<br/>check by email; update ID if match
        API->>DB: upsert({ where: { id }, create: { id, email, name } })
        API-->>App: 200 { token, user: { id, email, name }, isNewUser }
    end
```

**Request:**

| Field | Required | Notes |
|---|---|---|
| `identityToken` | Yes | Apple-signed JWT |
| `nonce` | Yes | Raw nonce (Supabase hashes for comparison) |
| `authorizationCode` | No | Apple one-time code |
| `fullName` | No | Apple only sends on first sign-in |

**Responses:**

| Status | Body | Condition |
|---|---|---|
| 200 | `{ token, user, isNewUser }` | Success |
| 400 | `{ error: "Invalid authentication input" }` | Malformed or oversized fields |
| 413 | `{ error: "Request body too large" }` | Body exceeds 64 KiB |
| 401 | `{ error: "Invalid identity token" }` | Supabase verification failed |

---

### Google Sign-In

**File:** `apps/api/app/api/auth/google/route.ts`

```mermaid
sequenceDiagram
    participant App as Mobile (expo-auth-session)
    participant GA as Google OAuth
    participant API as POST /api/auth/google
    participant Supa as Supabase Auth
    participant DB as PostgreSQL (User)

    App->>GA: PKCE OAuth flow (browser redirect)
    GA-->>App: id_token
    App->>API: POST { idToken }

    API->>API: Rate limit check (authLimiter)
    API->>Supa: signInWithIdToken({ provider: "google", token: idToken })
    Note over Supa: Supabase verifies via Google JWKS

    alt Supabase error
        Supa-->>API: error
        API-->>App: 401 { "error": "Invalid Google ID token" }
    else Success
        Supa-->>API: { session, user }
        Note over API,DB: Account-linking + upsert in a single<br/>$transaction (TOCTOU fix — SEC-06)
        API->>DB: $transaction → findUnique / update / upsert
        API-->>App: 200 { token, refreshToken, user, isNewUser }
    end
```

The `/api/auth/google` handler wraps the account-linking check and upsert in a single Prisma `$transaction` to prevent the TOCTOU race condition identified in SEC-06 (fixed in Sprint 10 security audit).

**Request:**

| Field | Required |
|---|---|
| `idToken` | Yes |

**Responses:**

| Status | Body | Condition |
|---|---|---|
| 200 | `{ token, refreshToken, user, isNewUser }` | Success |
| 400 | `{ error: "Invalid authentication input" }` | Malformed or oversized fields |
| 413 | `{ error: "Request body too large" }` | Body exceeds 64 KiB |
| 400 | `{ error: "Google account has no email" }` | No email on account |
| 401 | `{ error: "Invalid Google ID token" }` | Supabase verification failed |
| 429 | `{ error: "Too many requests…" }` | Rate limit exceeded |

---

## JWT Verification — requireAuth Middleware

**File:** `apps/api/lib/auth.ts`

Every protected route calls `requireAuth(request)` at the top of its handler. The middleware:

1. Extracts the `Bearer <token>` from the `Authorization` header.
2. Calls `verifyToken(token)` from `apps/api/services/authService.ts`.
3. Returns the decoded `JwtPayload` (`{ sub, email }`) on success, `503 { error: "Authentication provider unavailable" }` when Supabase's signing keys cannot be loaded, or a `NextResponse(401)` on any other failure.

The mobile app signs out on a 401 from a data route, so a key-set timeout, network error, non-200 or unreadable key set answers 503 and never 401.
A 401 for a token the session no longer holds, because the person signed in again or the token refreshed, fails only that request and keeps the session.
A token naming a key the set lacks, or an algorithm no key serves, stays a 401.

```mermaid
sequenceDiagram
    participant Client as Mobile Client
    participant Route as API Route Handler
    participant Auth as requireAuth (lib/auth.ts)
    participant VS as verifyToken (authService.ts)
    participant JWKS as Supabase JWKS

    Client->>Route: GET /api/restaurants\nAuthorization: Bearer <token>
    Route->>Auth: requireAuth(request)
    Auth->>Auth: Extract Bearer token

    alt Missing or non-Bearer header
        Auth-->>Route: NextResponse 401
        Route-->>Client: 401 { "error": "Unauthorized" }
    else Token present
        Auth->>VS: verifyToken(token)
        VS->>JWKS: jwtVerify (ES256, iss, aud)
        alt Signing keys cannot be loaded
            JWKS-->>VS: timeout, network error or bad key set
            VS-->>Auth: throws SigningKeysUnavailableError
            Auth-->>Route: NextResponse 503
            Route-->>Client: 503 { "error": "Authentication provider unavailable" }
        else Invalid or expired
            JWKS-->>VS: error
            VS-->>Auth: throws
            Auth-->>Route: NextResponse 401
            Route-->>Client: 401 { "error": "Unauthorized" }
        else Valid
            JWKS-->>VS: payload
            VS-->>Auth: JwtPayload { sub, email }
            Auth-->>Route: JwtPayload
            Route-->>Client: 200 { data... }
        end
    end
```

### JWKS Verification Details

`verifyToken` uses `jose`'s `jwtVerify` against:

```
{SUPABASE_URL}/auth/v1/.well-known/jwks.json
```

The JWKS client is lazily initialized as a module-level singleton (not recreated per request). Verification enforces:

- **Algorithm:** ES256
- **Issuer:** `{SUPABASE_URL}/auth/v1`
- **Audience:** `"authenticated"`

There is **no `JWT_SECRET` in the codebase.** All token verification is signature-based via JWKS.

---

## Protected Routes

Routes that call `requireAuth`:

| Route | Method(s) | Notes |
|---|---|---|
| `/api/restaurants` | GET | Search |
| `/api/restaurants/[id]/menu` | GET | Restaurant detail |
| `/api/saved-items` | GET, POST | User's saved items |
| `/api/saved-items/[id]` | DELETE | Delete saved item |
| `/api/user/profile` | GET, PATCH | User profile |
| `/api/user/push-token` | POST | Register push token |
| `/api/user` | DELETE | Delete account |
| `/api/subscriptions/verify` | POST | RevenueCat subscription check |
| `/api/feedback` | POST | Submit feedback |

Exceptions to user-session authentication (service callbacks still authenticate):

| Route | Notes |
|---|---|
| `GET /api/health` | Health check |
| `POST /api/waitlist/web` | Write-only public website opt-in with abuse controls |
| `POST /api/auth/apple` | Apple sign-in |
| `POST /api/auth/google` | Google sign-in |
| `POST /api/auth/login` | Demo reviewer only in production; dev fixture accounts elsewhere |
| `POST /api/auth/register` | Dev fixtures only; production returns 403 |
| `POST /api/revenuecat/webhook` | RevenueCat webhook (REVENUECAT_WEBHOOK_AUTH header) |
| `GET /api/internal/audit-macro-drift` | Vercel cron (CRON_SECRET Bearer) |
| `POST /api/internal/feedback-digest` | Vercel cron (CRON_SECRET Bearer) |

---

## Environment Variables

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Used by `authService` to construct the JWKS URL, and by the Supabase client for `signInWithIdToken` |
| `SUPABASE_ANON_KEY` | Used by the Supabase client |

Apple's own signing keys are not stored — Supabase fetches them from Apple's JWKS endpoint internally.

---

## Session Refresh

The mobile client listens to `supabase.auth.onAuthStateChange` and records `session_refreshed` when the SDK rotates the access token.
Supabase persists the refreshed session through its SecureStore adapter.
A rejected refresh closes entitlement access and records `session_refresh_failed` for a previously signed-in account.
Pending checkout stays account-bound until reauthentication or explicit abandonment.
An authenticated API rejection clears expired tokens and sends a pending no-trial checkout to sign-in; other expired requests return to welcome.

---

## Legacy: Email/Password (Deprecated)

`POST /api/auth/register` is restricted to nonproduction fixtures; production clients create accounts through Apple or Google.
Production `POST /api/auth/login` accepts only `appreview@fitsy.org`, which must already be provisioned with its own password.
The reviewer deep link remains `fitsy://auth/reviewer`, and the server requires the configured reviewer subscription bypass as well.
Missing deployment identity fails closed, and a production Supabase target overrides dev flags.
Every production data request also checks Supabase-signed provider and authentication-method claims, so direct Supabase password sessions cannot bypass the reviewer restriction.
User-editable metadata never grants provider access.
The original HS256 spec was superseded by Supabase JWKS verification when Apple and Google Sign-In were introduced.

The `passwordHash` column remains on the `User` model (nullable). No production code path sets it.

---

## Open Security Items

| ID | Severity | Finding | Status |
|---|---|---|---|
| SEC-01 / S-103 | P0 | JWT stored in `AsyncStorage` — readable on jailbroken devices. Must migrate to `expo-secure-store`. | **Open** |

For the full Sprint 10 security audit findings (including fixed items SEC-02 through SEC-11), see `docs/engineering/backend/security-audit-sprint10.md`.

---

## Source History

For detailed implementation notes on individual flows, see the archived specs:

- `docs/engineering/archive/apple-signin-spec.md` — S-94 implementation spec
- `docs/engineering/archive/google-signin-validation.md` — S-99 validation + gap analysis
- `docs/engineering/archive/auth-e2e-test-spec.md` — S-93 integration test approach
- `docs/engineering/archive/auth-spec.md` — S-22 original email/password spec (deprecated)
- `docs/engineering/archive/jwt-middleware-spec.md` — S-57 `requireAuth` implementation spec
