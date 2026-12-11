import wixClient from '@/wixClient';

/**
 * Sign-in helpers.
 *
 * Customers who come back to the shop (a second visit) with their sign-in saved
 * in the browser got "We couldn't load the checkout" on the Wix payment page,
 * while customers who had just logged in were fine. Logging out and in again
 * cleared it. So checkout does that for them, unless they logged in during this
 * visit. The exact cause on the Wix side is not confirmed.
 */

const SIGNED_IN_AT_KEY = 'wix_signed_in_at';
const SIGNED_IN_THIS_VISIT_KEY = 'wix_signed_in_this_visit';
const RESUME_PATH_KEY = 'wix_resume_sign_in_path';
// A login this recent, made in this same visit, is trusted for payment.
const MAX_SIGN_IN_AGE_MS = 60 * 60 * 1000;

export function markSignedIn() {
  localStorage.setItem(SIGNED_IN_AT_KEY, String(Date.now()));
  // sessionStorage is cleared when the tab is closed, so this marks "this visit".
  sessionStorage.setItem(SIGNED_IN_THIS_VISIT_KEY, '1');
}

/**
 * True when the customer is signed in but did not log in during this visit,
 * or logged in too long ago. Checkout then renews the sign-in before payment.
 */
export function isSignInOld() {
  if (!wixClient.auth.loggedIn()) return false;
  const signedInThisVisit = sessionStorage.getItem(SIGNED_IN_THIS_VISIT_KEY) === '1';
  // Sign-ins made before this change have no timestamp and count as old.
  const signedInAt = Number(localStorage.getItem(SIGNED_IN_AT_KEY) || 0);
  return !signedInThisVisit || Date.now() - signedInAt > MAX_SIGN_IN_AGE_MS;
}

export async function startLogin(returnUrl: string) {
  // 1. Generate OAuth data to secure the login process
  const data = wixClient.auth.generateOAuthData(`${window.location.origin}/login-callback`, returnUrl);

  // 2. Save state temporarily so the callback can verify it
  localStorage.setItem('wix_oauth_data', JSON.stringify(data));

  // 3. Get the secure Wix login URL and redirect the user
  const { authUrl } = await wixClient.auth.getAuthUrl(data);
  window.location.href = authUrl;
}

/** Logs out of Wix. resumeSignIn() then logs in again and returns to `returnPath`. */
export async function restartSignIn(returnPath: string) {
  const { logoutUrl } = await wixClient.auth.logout(window.location.origin);
  localStorage.removeItem('wix_tokens');
  sessionStorage.setItem(RESUME_PATH_KEY, returnPath);
  window.location.href = logoutUrl;
}

/** Runs on app load. Does nothing unless restartSignIn() sent the customer to log out. */
export async function resumeSignIn() {
  const returnPath = sessionStorage.getItem(RESUME_PATH_KEY);
  if (!returnPath) return;
  sessionStorage.removeItem(RESUME_PATH_KEY);
  await startLogin(window.location.origin + returnPath);
}
