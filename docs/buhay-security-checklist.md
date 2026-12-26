# Buhay security release checklist

## Scope and current status

The source rules in `firestore.rules` require an authenticated user whose UID matches the owner in the `/users/{userId}` path (root document and immediate subcollections). `storage.rules` gives access only to that owner's receipt path, with uploaded files limited to image content types and strictly below 10 MiB. Both contain a default-deny rule. Source inspection did not find a cross-account privilege bypass in these rules. This is **not evidence that the production project has the same deployed rules**, nor that every app field is validated server-side. MIME metadata is client-supplied; the storage rule is not a binary content scanner. Authentication and App Check do not replace authorization rules.

The Vercel CSP removes `unsafe-inline` from `script-src`, permits only the two known inline blocks by SHA-256 hash, and sets `script-src-attr 'none'` and `form-action 'self'`. It retains the external Firebase/Google/reCAPTCHA script and frame sources and existing connection sources. Inline styles remain allowed for React and Leaflet; this is a deliberate narrower remaining exception. The hash-based policy is not a full nonce-based strict CSP and is defense in depth, not proof against all script injection. The theme bootstrap remains synchronous to avoid a flash, and JSON-LD stays inline for discovery.

## 1. Verify deployed rules in the intended Firebase project

- In Vercel project settings, identify the deployed `VITE_FIREBASE_PROJECT_ID`, web app ID, auth domain, and Storage bucket. Match the Firebase Console project and active database/bucket to that deployment; do not copy credentials or private values into reports.
- Firebase Console → **Databases & Storage → Firestore → Rules**: compare the published rules against `firestore.rules`, including the owner-equality condition, allowed collection scope, and default deny. Repeat for every database the app uses.
- Firebase Console → **Databases & Storage → Storage → Rules**: compare the active receipt-path rules against `storage.rules`, including authentication/owner check, upload size/type restrictions, and default deny. Confirm the bucket matches the Vercel deployment.
- Record the deployed rules version/date and pass/fail of the local tests below. If the deployed rules differ, investigate with the project owner and prepare a reviewed rule change. **Do not publish rule changes as part of verification.**

Official reference: [Firestore Security Rules and local testing](https://firebase.google.com/docs/firestore/security/get-started), [Cloud Storage rules conditions](https://firebase.google.com/docs/storage/security/rules-conditions).

## 2. Verify App Check in monitor mode before enforcing

- Firebase Console → **Security → App Check**: select the deployed web app, confirm it is registered with reCAPTCHA v3, and check the configured site key and authorized app domains. The current client initializes `ReCaptchaV3Provider` only when `VITE_FIREBASE_APPCHECK_SITE_KEY` is configured; source alone cannot establish the production environment has it or enforcement is active.
- Open the reCAPTCHA configuration for that key and verify only intended production domains are registered. Keep development/staging keys and tokens separate; never place secret keys or App Check debug tokens in client code, source control, or support logs.
- Open each product's request metrics in App Check (Firestore, Cloud Storage, and Authentication if supported by this project/client SDK). Check the valid/invalid/unknown request mix after representative synthetic sign-up, sign-in, password reset, email verification, account/transaction CRUD, receipt upload/access/delete, and backup flows in staging. Test desktop and iOS Safari/PWA, installed/current builds, slow/offline reconnect, and CSP console/network errors. Allow enough monitoring time to observe legitimate older-client traffic.
- Only after verifying token delivery and stable representative traffic, consider a staged product-by-product enforcement rollout with owner approval, monitoring, and a rollback plan. Do not blindly enforce; a missing key, unregistered domain, unsupported client, or low reCAPTCHA score can lock out legitimate users. Confirm Authentication enforcement is supported by the deployed SDK/provider before considering it. No enforcement settings changed by this review.

Official references: [reCAPTCHA v3 App Check setup](https://firebase.google.com/docs/app-check/web/recaptcha-provider), [monitor request metrics](https://firebase.google.com/docs/app-check/monitor-metrics), [enable enforcement](https://firebase.google.com/docs/app-check/enable-enforcement), [reCAPTCHA CSP compatibility](https://developers.google.com/recaptcha/docs/faq#im-using-content-security-policy-csp-on-my-website-how-can-i-configure-it-to-work-with-recaptcha).

## 3. Confirm authentication protections

- Firebase Console → **Security → Authentication → Settings → Password policy**: check the minimum length/complexity requirements and whether the policy runs in Notify or Require mode. Align the client sign-up/password-change UX with the backend policy; a client-side length check alone is not a password security control. Test synthetic new accounts and password updates. Plan how existing accounts will transition before using Require mode or requiring password upgrades on sign-in.
- In the same Authentication **Settings → User actions** section, confirm email enumeration protection is enabled. Use generic sign-in and reset responses to avoid disclosing whether an email exists. Test the same behavior with intentionally known and unknown synthetic addresses in a separate test project; never enumerate real addresses. Handle generic authentication errors without relying on the old `user-not-found` or `wrong-password` distinction.
- Confirm **Authorized domains** contain the expected deployment origin and email action links return to the correct project/domain. Test verification and reset links in staging. Do not change passwords, create live users, trigger real emails, or modify console settings in this review.

Official reference: [Firebase password authentication policy and email enumeration guidance](https://firebase.google.com/docs/auth/web/password-auth#recommended_enable_email_enumeration_protection).

## 4. Run synthetic two-user authorization checks locally

Use Firebase Local Emulator Suite with a dedicated `demo-buhay-security` project ID and the repository's `firebase.json` rules configuration. The emulators must be active before any test, and SDK connections must explicitly target localhost; do not fall back to production. Use `@firebase/rules-unit-testing` in a separately approved dev/test setup and `initializeTestEnvironment` with the repository rules, synthetic authenticated contexts `alice-test`/`bob-test`, an unauthenticated context, and `assertSucceeds`/`assertFails`. A setup context with rules disabled can seed disposable records; never do the assertions using an admin context. Clear emulator data between runs. No emulator dependency was added and these tests were not executed by this source-only review.

| Synthetic operation | Expected |
| --- | --- |
| Alice creates/reads/lists/updates/deletes her own `/users/alice-test/accounts/test-account` and profile/expense records | Allow |
| Bob tries any corresponding operation or list at Alice's path | Deny |
| Unauthenticated client reads/writes/deletes/lists either owner's records | Deny |
| Either user accesses unrelated top-level collections or nested paths outside the one-level allowed subcollections | Deny |
| Alice uploads a small test image under `/users/alice-test/receipts/fake.png`, reads, and deletes it | Allow |
| Bob/anonymous accesses or writes Alice's receipt path; Alice writes outside her receipt directory | Deny |
| Alice uploads non-image declared content type, or file exactly 10 MiB or larger | Deny |

Run equivalent Bob-owner success cases to verify symmetry. Test collection queries, not just document reads. See [rules unit testing](https://firebase.google.com/docs/rules/unit-tests) and [Firestore emulator testing](https://firebase.google.com/docs/firestore/security/test-rules-emulator).

## 5. Verify CSP and application behavior in a preview build

From repo root:

```sh
node test_csp.mjs
npm run build
node test_csp.mjs dist/index.html
```

The test verifies both inline hashes exactly, including whitespace, and existing provider allowlist entries. If an approved theme/JSON-LD block changes, recompute its SHA-256 over the exact UTF-8 script text between the tags (normalize CRLF to LF), replace only its hash in `vercel.json`, and rerun against source and build. Do not add back `unsafe-inline` to silence errors.

Static verification is not browser end-to-end verification. In a staging preview with a separate Firebase test project, inspect the actual response CSP header for `/`, `/login`, `/signup`, and `/app` plus direct navigation and Vite module/chunk loading; ensure no other header conflicts. Verify theme before initial paint, JSON-LD present/valid, signup/login/reset, Firebase App Check/reCAPTCHA v3 token exchange, fonts/Leaflet, service-worker update, and intentional form behavior. Check browser console and network for blocked scripts or unexpected restrictions. Confirm two-user rules tests separately; CSP does not enforce Firebase data access. Deploy only after the owner approves the reviewed branch and preview results. Production behavior, configured Firebase controls, and enforcement state remain unverified until those checks are completed.
