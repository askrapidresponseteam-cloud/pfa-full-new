'use strict';

/* The bell on every page (owner, 11 Dec 2026: "let this appear on all
   pages"), and her name written in full in every update a visitor gets. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const SC = require('../scripts/sync-chrome.js');

test('every page with the site header carries the bell', () => {
  const pages = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html') && !['submission-collage.html', 'admin.html', 'read.html'].includes(f));
  const missing = pages.filter((f) => {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    return /<header class="site"/.test(html) && !/class="pfa-notification"[^>]*data-updates="bell"/.test(html);
  });
  assert.deepEqual(missing, []);
  assert.ok(SC.PAGES);
});

test('a page without the updates script fetches it, by its fingerprint, when the bell is there', () => {
  const js = fs.readFileSync(path.join(ROOT, 'assets', 'chrome.js'), 'utf8');
  const v = /var UPDATES_V = '([a-f0-9]+)';/.exec(js);
  assert.ok(v, 'the fingerprint is written');
  assert.match(js, /'\/assets\/updates\.js\?v=' \+ UPDATES_V/);
  assert.match(js, /'\/assets\/updates\.css\?v=' \+ UPDATES_V/);
  const up = fs.readFileSync(path.join(ROOT, 'assets', 'updates.js'), 'utf8');
  assert.match(up, /s\.src = '\/assets\/theatre\.js'/, 'the film player is found from any page, a unit page in its folder too');
});

test('her name is written in full in every update a visitor gets, and when one is saved', () => {
  const { herName } = require('../lib/her-name');
  assert.equal(herName('Smt. Maneka Gandhi discusses a Delhi order'), 'Smt. Maneka Sanjay Gandhi discusses a Delhi order');
  assert.equal(herName('John Abraham, Maneka Gandhi and others'), 'John Abraham, Smt. Maneka Sanjay Gandhi and others');
  assert.equal(herName('Smt. Maneka Sanjay Gandhi'), 'Smt. Maneka Sanjay Gandhi');
  assert.equal(herName('Maneka Gandhi v. Union of India'), 'Maneka Gandhi v. Union of India');
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'site-updates.js'), 'utf8');
  assert.match(src, /title: herName\(u\.title\), body: herName\(u\.body \|\| ''\)/);
  assert.match(src, /const text = require\('\.\/her-name'\)\.herName\(clean\(b\.body, MAX_BODY\)\)/);
});
