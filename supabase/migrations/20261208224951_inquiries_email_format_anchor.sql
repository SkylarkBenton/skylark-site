alter table public.inquiries drop constraint inquiries_email_format_check;
alter table public.inquiries add constraint inquiries_email_format_check check (
  email is not null
  and char_length(email) <= 254
  and email = btrim(email)
  and email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'
);
