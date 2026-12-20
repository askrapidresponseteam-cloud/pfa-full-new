'use strict';

/* Rapid Response on PFA's acknowledgements (owner, 20 Dec 2026): when
   someone writes to People for Animals, the letter that says it arrived
   ends with one band asking them to join RRT, in a calm blue, with two
   store buttons of one size and one WhatsApp share button. The hook is what
   the reader gets, never what they must give. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const MAIL = require('../lib/caregiver-mail.js');
const CONFIRM = require('../lib/confirmations.js');

const ROOT = path.join(__dirname, '..');
const base = { name: 'Priya Shetty', reference: 'PFA-CR-7K2M9Q', receivedAt: '2026-12-20T05:40:00Z', siteUrl: 'https://peopleforanimalsindia.org' };
const band = (html) => html.slice(html.indexOf('One more thing'));

test('every acknowledgement of something written to PFA carries the band, after the letter itself', () => {
  const kinds = Object.keys(CONFIRM.KINDS || {}).length ? Object.keys(CONFIRM.KINDS) : ['PFA-CR', 'PFA-Q', 'PFA-V', 'PFA-EV'];
  for (const kind of kinds.concat([''])) {
    const r = MAIL.render('submission_received', Object.assign({ kind, kindLabel: 'Message' }, base));
    assert.match(r.html, /One more thing/, kind);
    assert.ok(r.html.indexOf('One more thing') > r.html.indexOf('PFA-CR-7K2M9Q'), `${kind}: the reference and the letter come first`);
    assert.match(r.text, /Rapid Response puts you in touch/, `${kind}: the plain-text copy has it too`);
  }
  if (kinds.includes('PFA-CR')) assert.ok(MAIL.render('submission_received', Object.assign({ kind: 'PFA-CR' }, base)).html.indexOf('call the police on 112') < MAIL.render('submission_received', Object.assign({ kind: 'PFA-CR' }, base)).html.indexOf('One more thing'), 'the 112 line stays above it');
});

test('the band: what the reader gets, both stores at one size, one share button', () => {
  const html = band(MAIL.render('submission_received', Object.assign({ kind: 'PFA-CR' }, base)).html);
  assert.match(html, /4 crore Indians love animals\. Now they can find each other\./);
  assert.match(html, /Ask your district for/);
  assert.ok(!/give one kind of help|if you can give/i.test(html), 'the hook is never what one must give');
  assert.match(html, /bgcolor="#2459c9"/, 'blue, not red');
  assert.ok(!/#ef4935/i.test(html));
  const stores = html.match(/<a href="https:\/\/(play\.google\.com\/store\/apps\/details\?id=com\.rrt\.sos|apps\.apple\.com\/in\/app\/rapid-response\/id6758672498)"[^>]*>/g);
  assert.equal(stores.length, 2);
  for (const a of stores) assert.match(a, /width:222px/, 'one size for both');
  const share = html.match(/<a href="https:\/\/wa\.me\/\?text=([^"]+)"[^>]*>/);
  assert.ok(share, 'one share button');
  assert.match(share[0], /width:222px/);
  assert.match(decodeURIComponent(share[1]), /https:\/\/rapid-response\.in/, 'it sends the website, where the store links are');
  assert.match(html, /Bring one person\./);
  assert.match(html, /SOS is for what can't wait\./);
  assert.match(html, /say what you can do yourself and what you need from others/);
  assert.match(html, /independent community initiative by RapidResponse Labs/);
  for (const img of ['rrt-sos.png', 'rrt-iphone.png', 'rrt-android.png', 'rrt-share-blue.png']) {
    assert.match(html, new RegExp(`https://peopleforanimalsindia\\.org/img/mail/${img.replace('.', '\\.')}`));
    assert.ok(fs.existsSync(path.join(ROOT, 'img/mail', img)), `${img} ships with the site`);
  }
  assert.ok(!/[\u2013\u2014]/.test(html), 'no long dashes');
});

test('emails that are not someone writing to PFA do not carry it', () => {
  for (const [t, p] of [['replies_working', { mailbox: 'info@x', at: '2026-12-19T12:49:00Z' }], ['replies_stuck', { mailbox: 'info@x', error: 'x' }]]) {
    assert.ok(!/rapid-response/.test(MAIL.render(t, p).html), t);
  }
});

test('an alert\u2019s large line keeps its own words: "Working again since", not "Your working again since"', () => {
  const w = MAIL.render('replies_working', { mailbox: 'info@x', at: '2026-12-19T12:49:00Z', since: '2026-12-19T09:43:00Z' }).html;
  assert.match(w, />Working again since</);
  assert.ok(!/Your working/i.test(w));
  assert.ok(!/Your problem/i.test(MAIL.render('replies_stuck', { mailbox: 'info@x', error: 'x' }).html));
  assert.match(MAIL.render('submission_received', Object.assign({ kind: 'PFA-CR' }, base)).html, /Your reference/, 'a number the person holds is still theirs');
});
