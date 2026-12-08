// supabase/functions/create-agreement-link/index.ts
//
// Call with POST body: { "bookingId": "uuid" }
// Generates a random token, saves it on the booking, and emails the guest
// a link to review the rental agreement, e-sign it, and save a card on
// file. Only meant to be called from the admin app on a confirmed booking
// that has a customer_email.
//
// agreement_sent_at is written only after Resend accepts the message.
// A failed send leaves the timestamp unset so the desk does not show
// the agreement as sent.
//
// Source checked in from the deployed function so this fix can be reviewed.
// Do not deploy it from the pull request.

import { createClient } from 'npm:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')!;
const FROM_EMAIL = Deno.env.get('FROM_EMAIL') || 'The Skylark <bookings@skylarkbenton.com>';
const SITE_URL = Deno.env.get('SITE_URL') || 'https://skylarkbenton.com';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// Keep in sync with lib/inquiry-email.mjs.
function isRealEmail(value: unknown): boolean {
  const email = String(value ?? '').trim();
  return email.length <= 254 && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email);
}

function makeToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const { bookingId } = await req.json();
    if (!bookingId) return json({ error: 'bookingId is required' }, 400);

    const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const { data: booking, error: bErr } = await sb.from('bookings').select('*').eq('id', bookingId).single();
    if (bErr || !booking) return json({ error: 'Booking not found' }, 404);

    const customerEmail = String(booking.customer_email || '').trim();
    if (!isRealEmail(customerEmail)) {
      return json({
        error: `No valid email on file for this booking (${customerEmail || 'blank'}). Nothing was sent.`,
      }, 400);
    }

    const token = makeToken();
    const { error: updateErr } = await sb.from('bookings').update({
      agreement_token: token,
    }).eq('id', bookingId);

    if (updateErr) return json({ error: updateErr.message }, 500);

    const link = `${SITE_URL}/agreement.html?token=${token}`;
    const dateLabel = new Date(booking.event_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: FROM_EMAIL,
        to: customerEmail,
        subject: `You're booked at The Skylark — ${dateLabel}`,
        html: `
          <p>Hi ${booking.customer_name || 'there'},</p>
          <p>Your event at The Skylark is confirmed for <strong>${dateLabel}</strong>, noon to midnight.</p>
          ${booking.event_type ? `<p>Event type: ${booking.event_type}</p>` : ''}
          ${booking.guest_count ? `<p>Guests: ${booking.guest_count}</p>` : ''}
          ${booking.rate ? `<p>Total rental: $${booking.rate}</p>` : ''}
          <p>One last step — please review and sign the rental agreement, and save a card on file:</p>
          <p><a href="${link}">${link}</a></p>
          <p>Your deposit (50% of your rental rate) will be charged as soon as you sign and save your card — this counts toward your total rental payment, not a separate security charge. The remaining balance, plus a separate $250 refundable damage hold, will be charged/placed automatically 3-5 days before your event. Your door code will be emailed a few days before your event, alongside the balance charge and damage hold.</p>
        `,
      }),
    });

    if (!resendRes.ok) {
      const errText = await resendRes.text();
      return json({ error: `Resend failed: ${errText}` }, 502);
    }

    const sentAt = new Date().toISOString();
    const { error: sentErr } = await sb.from('bookings').update({
      agreement_sent_at: sentAt,
    }).eq('id', bookingId);

    if (sentErr) {
      return json({
        error: `The email was accepted, but recording agreement_sent_at failed: ${sentErr.message}`,
      }, 500);
    }

    return json({ success: true, link });
  } catch (err) {
    return json({ error: String(err) }, 500);
  }
});
