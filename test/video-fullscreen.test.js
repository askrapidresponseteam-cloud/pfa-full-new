'use strict';

/* Owner, 29 Nov 2026, a Facebook film in the Newsroom's From PFA: "fullscreen
   not working". Two things stopped it. The site's Permissions-Policy let
   only YouTube and Vimeo go fullscreen, so a Facebook frame was refused
   whatever it asked; and Facebook's own frame asks for autoplay but not
   fullscreen, so updates.js, seeing autoplay, left it as it was. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const HOSTS = ['https://www.youtube.com', 'https://www.youtube-nocookie.com', 'https://player.vimeo.com', 'https://www.facebook.com', 'https://www.instagram.com', 'https://drive.google.com'];

test('every host the site plays films from may go fullscreen, on Firebase and on Vercel', () => {
  for (const file of ['firebase.json', 'vercel.json']) {
    const policies = [];
    const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (v.key === 'Permissions-Policy') policies.push(v.value); Object.values(v).forEach(walk); } };
    walk(JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')));
    assert.ok(policies.length, `${file} sets a Permissions-Policy`);
    for (const p of policies) {
      const full = (/fullscreen=\(([^)]*)\)/.exec(p) || [])[1] || '';
      for (const h of HOSTS) assert.ok(full.includes(`"${h}"`), `${file}: ${h} may go fullscreen`);
      const frames = (/frame-src ([^;]*)/.exec(p) || [])[1];
      if (frames) for (const h of full.match(/https:\/\/[^"]+/g)) assert.ok(frames.includes(h));
    }
  }
});

test('Facebook\'s own frame is given fullscreen even when it already asks for autoplay', () => {
  const src = fs.readFileSync(path.join(ROOT, 'assets', 'updates.js'), 'utf8');
  const i = src.indexOf('  function letPlaySound(box) {');
  const body = src.slice(i, src.indexOf('  function fbFrame(', i));
  assert.doesNotMatch(body, /if \(\/autoplay\/\.test\(allow\)\) return;/, 'autoplay alone no longer stops it');
  assert.match(body, /'fullscreen'/);
  assert.match(body, /setAttribute\('allowfullscreen', ''\)/);
});
