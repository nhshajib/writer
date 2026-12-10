# Marketing email: consent, unsubscribe and Resend

TypeWit sends three kinds of email through Resend. All use the same Resend account and API key as Mailflare (mail.typewit.com).

| Kind | From | Needs consent? | Where it's controlled |
|---|---|---|---|
| Session updates (finished, needs you) | `TypeWit Notification <noreply@typewit.com>` | No (service email) | Settings → Notifications |
| Payments, renewals, trial reminders | Stripe | No (service email) | Stripe → Settings → Billing → Customer emails |
| Plan-ended emails and newsletters | `TypeWit <noreply@typewit.com>` | **Yes, opt-in, adults only** | Join form checkbox, Settings → Notifications, unsubscribe link |

Replies to every TypeWit email go to `support@typewit.com` (Reply-To), which you read in Mailflare.

## The rules this follows

- **Opt-in first (UK/EU GDPR and PECR):** the box on the Join form is unticked. Nobody is opted in by default.
- **Adults only:** the database refuses opt-in unless the account's confirmed age is 18 or over. If a corrected birth date puts someone under 18, consent is withdrawn automatically.
- **Proof of consent:** every opt-in and opt-out is logged in `marketing_consent_events` with its source and time.
- **Unsubscribe (US CAN-SPAM):** every marketing email has an unsubscribe link that works without signing in, plus TypeWit's postal address. Opt-outs take effect immediately.
- **One-click unsubscribe (Gmail and Yahoo bulk-sender rules, RFC 8058):** marketing emails carry `List-Unsubscribe` and `List-Unsubscribe-Post` headers, so mail apps can show an Unsubscribe button.

## Turning it on

1. **Apply the migration** `supabase/migrations/20261209000001_marketing_consent.sql`.
2. **Deploy the functions:** `supabase functions deploy marketing`, `drip-tick`, `drips`, `billing` and `stripe-webhook`. `marketing` runs with `verify_jwt = false`; its requests are signed instead.
3. **Set these Edge Function secrets** in Supabase:
   - `MARKETING_POSTAL_ADDRESS`: TypeWit's postal address (a PO box or registered agent is fine). **Required:** nothing is sent without it.
   - `RESEND_API_KEY`: already set. For the contact list sync it must be a **Full access** key, not a sending-only key.
   - `RESEND_SYNC_CONTACTS`: `true` to copy opted-in adults into Resend's contact list for Broadcasts.
   - Optional overrides: `EMAIL_FROM`, `MARKETING_EMAIL_FROM`, `EMAIL_REPLY_TO`.
4. **Resend webhook (for Broadcast unsubscribes):** in Resend → Webhooks, add `https://jopggisumjlfitapkgjh.supabase.co/functions/v1/marketing/resend-webhook` with the `contact.updated` and `contact.deleted` events. Save its signing secret (`whsec_…`) as `RESEND_WEBHOOK_SECRET`.
5. **Verify `typewit.com` in Resend** (Mailflare may already have done this). The sending domain must have SPF, DKIM and DMARC records.

## Sending a newsletter (Resend Broadcasts)

The contact list in Resend only ever holds opted-in adults, kept up to date every 10 minutes. To send to everyone on it:

1. Go to **resend.com → Broadcasts → Create broadcast**.
2. Design the email in the visual editor, or paste your own HTML.
3. Set **From** to `TypeWit <noreply@typewit.com>` and **Reply-To** to `support@typewit.com`.
4. Make sure the footer has the unsubscribe link (`{{{RESEND_UNSUBSCRIBE_URL}}}`) and TypeWit's postal address.
5. Choose the audience (all contacts), use **Send test** to check it in your own inbox, then **Send** (or schedule it).

When someone unsubscribes from a broadcast, the webhook records it in TypeWit too.

## Building the list from existing users

Emailing people to ask for consent is itself marketing, so existing users are asked inside the app instead. Adults who haven't chosen yet see a "Get tips and offers by email?" card on their dashboard once. **Yes** opts them in; **No thanks** or closing it hides the card for good on that device. Under-18s never see it.

## Limits

Resend's free plan allows 100 emails a day and 3,000 a month, shared with Mailflare and session emails. Check Resend's pricing before a large send.
