// supabase/functions/approve-inquiry/index.ts
//
// Call with POST body: { "token": "..." }
// Creates a confirmed booking from the inquiry's details, marks the
// inquiry as converted, and sends the guest their combined confirmation
// + agreement email. Called from approve.html when you press the real
// "Approve & Send" button — never directly from an email link, so
// there's no risk of a link-scanner triggering it by accident.
//
// Safe to call twice — if the inquiry's already converted, it just
// reports that instead of creating a duplicate booking.
//
// A bad guest email, or a failed send from create-agreement-link, still
// returns 200 with emailWarning so the page can say the booking exists
// and the email did not go out. approve.html shows that as an error,
// not as "Approved!".
//
// Source checked in from the deployed function so this fix can be reviewed.
// Do not deploy it from the pull request.

import { createClient } from 'npm:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// Keep in sync with lib/inquiry-email.mjs.
function isRealEmail(value: unknown): boolean {
  const email = String(value ?? '').trim();
  return email.length <= 254 && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email);
}

function priceForDate(dateStr: string): number {
  const day = new Date(dateStr + 'T00:00:00').getDay();
  return (day === 0 || day === 5 || day === 6) ? 500 : 350;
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
    const { token } = await req.json();
    if (!token) return json({ error: 'token is required' }, 400);

    const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const { data: inquiry, error } = await sb.from('inquiries').select('*').eq('approve_token', token).maybeSingle();
    if (error || !inquiry) {
      return json({ error: 'This approval link is invalid or has expired.' }, 404);
    }

    if (inquiry.status === 'converted') {
      return json({ error: `This request from ${inquiry.name} was already approved.` }, 400);
    }

    if (!inquiry.requested_date) {
      return json({ error: 'This request has no date attached — use the app instead.' }, 400);
    }

    const rate = priceForDate(inquiry.requested_date);

    const { data: booking, error: insertErr } = await sb.from('bookings').insert({
      source: 'website',
      status: 'confirmed',
      event_date: inquiry.requested_date,
      end_date: inquiry.requested_date,
      customer_name: inquiry.name,
      customer_phone: inquiry.phone,
      customer_email: inquiry.email,
      event_type: inquiry.event_type,
      guest_count: inquiry.guest_count,
      heard_about: inquiry.heard_about,
      rate: rate,
      payment_status: 'unpaid',
    }).select().single();

    if (insertErr || !booking) {
      return json({ error: `Could not create the booking: ${insertErr?.message || 'unknown error'}` }, 500);
    }

    await sb.from('inquiries').update({ status: 'converted', converted_booking_id: booking.id }).eq('id', inquiry.id);

    const storedEmail = String(inquiry.email || '').trim();
    if (!isRealEmail(storedEmail)) {
      return json({
        success: true,
        name: inquiry.name,
        date: inquiry.requested_date,
        rate,
        emailWarning: `Booking created for ${inquiry.name}, but "${storedEmail || 'blank'}" is not a valid email address. Nothing was sent. Correct the email on the booking, then use "Send Confirmation, Agreement & Payment Link" in the booking desk.`,
      });
    }

    const linkRes = await fetch(`${SUPABASE_URL}/functions/v1/create-agreement-link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${SERVICE_ROLE_KEY}`,
        'apikey': SERVICE_ROLE_KEY,
      },
      body: JSON.stringify({ bookingId: booking.id }),
    });

    if (!linkRes.ok) {
      const errText = await linkRes.text();
      return json({
        success: true,
        name: inquiry.name,
        date: inquiry.requested_date,
        rate,
        emailWarning: `Booking created, but the confirmation email failed to send: ${errText}. Use "Send Confirmation, Agreement & Payment Link" in the app to retry.`,
      });
    }

    return json({
      success: true,
      name: inquiry.name,
      date: inquiry.requested_date,
      rate,
    });
  } catch (err) {
    return json({ error: String(err) }, 500);
  }
});
