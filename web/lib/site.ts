/** Business details shown across the site. */
export const SUPPORT_EMAIL = "support@typewit.com";
export const LEGAL_UPDATED = "9 December 2026";
export const PRIVACY_UPDATED = "10 December 2026";

/** Pro prices as shown on the site; they must match the Stripe prices (see README, Launch checklist). */
export const PRO_PRICE = {
  year: { amount: "$5", note: "/ month", saving: "$60 billed yearly · save 28%", total: "$60" },
  month: { amount: "$6.99", note: "/ month", saving: undefined },
} as const;
/** On the Yearly toggle: $60 a year against 12 × $6.99 = $83.88. */
export const YEARLY_SAVING = "save 28%";
export const DAY_PASS_PRICE = "$3.99";
/** Length of the Pro free trial (card required). Must match TRIAL_DAYS in supabase/functions/billing/index.ts. */
export const TRIAL_DAYS = 3;

/** Official TypeWit profiles elsewhere; listed in Organization sameAs so search engines connect them to typewit.com. */
export const FACEBOOK_URL = "https://www.facebook.com/61595826605810/";
export const SAASHUB_URL = "https://www.saashub.com/typewit";
