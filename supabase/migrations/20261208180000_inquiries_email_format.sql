-- Reject a booking request unless public.inquiries.email looks like an address.
-- Proposed only. Do not apply this migration from the pull request.
--
-- No new table. Existing GRANTs and RLS on public.inquiries stay as they are
-- (anon may INSERT; authenticated keeps "admin all inquiries"). A CHECK still
-- runs for every insert, including the public form's direct insert.

ALTER TABLE public.inquiries
  DROP CONSTRAINT IF EXISTS inquiries_email_format_check;

ALTER TABLE public.inquiries
  ADD CONSTRAINT inquiries_email_format_check
  CHECK (
    email IS NOT NULL
    AND char_length(email) <= 254
    AND email = btrim(email)
    AND email ~* $email$^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$email$
  );
