import { api } from "./api";
import { ADULT_AGE, ageFrom } from "./age";
import type { Profile } from "./dashboard";

export type CheckoutOffer = "year" | "month" | "day";

const RETURN_KEY = "typewit.checkoutReturn";

/**
 * Opens Stripe Checkout for Pro (yearly or monthly) or a Day Pass. Throws with a readable message.
 * `returnTo` is the app page the purchase started from; Plan & usage offers a way back to it after paying.
 */
export async function startCheckout(offer: CheckoutOffer, returnTo?: string): Promise<void> {
  const { url } = await api<{ url: string }>("billing/checkout", { method: "POST", body: { interval: offer } });
  try {
    if (returnTo?.startsWith("/app/") && !returnTo.startsWith("/app/billing")) sessionStorage.setItem(RETURN_KEY, returnTo);
    else sessionStorage.removeItem(RETURN_KEY);
  } catch { /* Browser storage is optional. */ }
  window.location.assign(url);
}

/** The app page a finished checkout started from, read once. */
export function takeCheckoutReturn(): string | null {
  try {
    const path = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return path?.startsWith("/app/") ? path : null;
  } catch {
    return null;
  }
}

/** Paid plans have to be bought by an adult; the server refuses under-18s too. */
export function isMinor(profile: Pick<Profile, "birth_year" | "birth_month">): boolean {
  return profile.birth_year != null && profile.birth_month != null && ageFrom(profile.birth_year, profile.birth_month) < ADULT_AGE;
}
