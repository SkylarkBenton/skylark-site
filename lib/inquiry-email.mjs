// Real-looking address for a booking request.
// Keep this pattern identical in index.html, the edge functions, and
// supabase/migrations/20261208180000_inquiries_email_format.sql.
export const REAL_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

export function isRealEmail(value) {
  const email = String(value ?? '').trim();
  return email.length <= 254 && REAL_EMAIL.test(email);
}
