import wixClient from '@/wixClient';

/**
 * Sign-in helpers.
 *
 * Returning customers with an old sign-in got "We couldn't load the checkout" on
 * the Wix payment page, and logging out and in again cleared it. Checkout uses
 * these helpers to do that for them.
 */

const SIGNED_IN_AT_KEY = 'wix_signed_in_at';
const RESUME_PATH_KEY = 'wix_resume_sign_in_path';
// Wix access tokens last 4 hours, so renew the sign-in a little before that.
const MAX_SIGN_IN_AGE_MS = 3 * 60 * 60 * 1000;

export function markSignedIn() {
  localStorage.setItem(SIGNED_IN_AT_KEY, String(Date.now()));
}

export function isSignInOld() {
  if (!wixClient.auth.loggedIn()) return false;
  // Sign-ins made before this change have no timestamp and count as old.
  const signedInAt = Number(localStorage.getItem(SIGNED_IN_AT_KEY) || 0);
  return Date.now() - signedInAt > MAX_SIGN_IN_AGE_MS;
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
