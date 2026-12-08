import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isRealEmail, REAL_EMAIL } from '../lib/inquiry-email.mjs';

const root = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');

const html = read('index.html');
const approve = read('approve.html');
const migration = read('supabase/migrations/20261208180000_inquiries_email_format.sql');
const createLink = read('supabase/functions/create-agreement-link/index.ts');
const approveFn = read('supabase/functions/approve-inquiry/index.ts');

test('rejects a last name in the email field and accepts a normal address', () => {
  assert.equal(isRealEmail('Stroud'), false);
  assert.equal(isRealEmail('not an email'), false);
  assert.equal(isRealEmail('a@b'), false);
  assert.equal(isRealEmail('a@b.c'), false);
  assert.equal(isRealEmail(''), false);
  assert.equal(isRealEmail('   '), false);
  assert.equal(isRealEmail('jane@example.com'), true);
  assert.equal(isRealEmail(' Jane.Doe+rsvp@mail.co.uk '), true);
  assert.equal(REAL_EMAIL.test('Stroud'), false);
});

test('request form asks for a full name and shows an inline email error', () => {
  assert.match(html, /<label for="i_name">Full name<\/label>/);
  assert.match(html, /placeholder="First and last name"/);
  assert.match(html, /<input type="email" id="i_email"/);
  assert.match(html, /id="i_email_error"/);
  assert.match(html, /Enter a real email address, like name@example\.com\./);
  assert.match(html, new RegExp(REAL_EMAIL.toString().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const checkAt = html.indexOf('if(emailBad)');
  const insertAt = html.indexOf(".from('inquiries').insert");
  assert.ok(checkAt > 0 && insertAt > checkAt, 'invalid email returns before insert');
});

test('migration checks the same address shape and does not add a table', () => {
  assert.match(migration, /inquiries_email_format_check/);
  assert.ok(migration.includes(REAL_EMAIL.source));
  assert.doesNotMatch(migration, /CREATE TABLE/i);
  assert.doesNotMatch(migration, /^\s*GRANT /m);
});

test('agreement email is stamped only after Resend accepts it', () => {
  const sendAt = createLink.indexOf("fetch('https://api.resend.com/emails'");
  const failAt = createLink.indexOf('if (!resendRes.ok)');
  const stampAt = createLink.indexOf('agreement_sent_at: sentAt');
  assert.ok(sendAt > 0 && failAt > sendAt && stampAt > failAt);
  assert.doesNotMatch(createLink, /agreement_sent_at:\s*new Date/);
  assert.match(createLink, /isRealEmail\(customerEmail\)/);
  assert.ok(createLink.includes(REAL_EMAIL.toString()));
});

test('approve warns on a bad stored email and the page does not call that a success', () => {
  const guardAt = approveFn.indexOf('if (!isRealEmail(storedEmail))');
  const sendAt = approveFn.indexOf('/functions/v1/create-agreement-link');
  assert.ok(guardAt > 0 && sendAt > guardAt);
  assert.match(approveFn, /emailWarning:/);
  assert.ok(approveFn.includes(REAL_EMAIL.toString()));
  assert.match(approve, /id="emailFailedState"/);
  assert.match(approve, /Email did not send/);
  const warningAt = approve.indexOf('if(data.emailWarning)');
  const successAt = approve.indexOf("showOnly('successState')");
  assert.ok(warningAt > 0 && successAt > warningAt);
});
