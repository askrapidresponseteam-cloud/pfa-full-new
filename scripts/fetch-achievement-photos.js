#!/usr/bin/env node
'use strict';

/* Indian photographs for the achievements record.
   ------------------------------------------------------------------------
   Owner, 6 Dec 2026: "use indian images only for achievements. relevant to
   the context". data/achievement-photos.json names, for each entry whose
   photograph was not Indian or not about it, a freely licensed photograph
   on Wikimedia Commons, its author and its licence. The release zip does
   not carry them (the sandbox that builds it cannot reach Commons), so the
   deploy runs this:

     1. each photograph is taken from the live tree (~/Desktop/PFA_Website,
        or PFA_LIVE_TREE) when an earlier deploy already fetched it, and
        otherwise fetched from Commons: 800 wide for the entry, 330 wide
        for the wheel at the top of the page;
     2. once both are here, the entry is pointed at them, with the credit
        its licence asks for under the photograph;
     3. if the page changed, its phone pass and the search index are
        written again, so the tests that follow see one consistent tree.

   Best effort: a photograph that cannot be fetched is reported, and its
   entry keeps the photograph it had until a later run fetches it. Never a
   broken image.

     node scripts/fetch-achievement-photos.js            fetch what is missing
     node scripts/fetch-achievement-photos.js --force    fetch everything again
*/

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const MANIFEST = path.join(ROOT, 'data', 'achievement-photos.json');
const PAGE = path.join(ROOT, 'achievements.html');
const FULL_W = 800;
const RING_W = 330;
const UA = 'PFA-site-build/1.0 (https://peopleforanimalsindia.org; site build)';

function get(url, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA }, timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft) {
        res.resume();
        resolve(get(new URL(res.headers.location, url).href, redirectsLeft - 1));
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode}`)); return; }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}

/* a photograph, not an error page */
function isImage(buf) {
  if (!buf || buf.length < 4000) return false;
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8;
  const png = buf[0] === 0x89 && buf.slice(1, 4).toString() === 'PNG';
  return jpeg || png;
}

function commonsUrl(file, width) {
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file.replace(/ /g, '_'))}?width=${width}`;
}
function pageUrl(file) {
  return `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replace(/ /g, '_'))}`;
}

function liveTree() {
  return process.env.PFA_LIVE_TREE || path.join(os.homedir(), 'Desktop', 'PFA_Website');
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* The entry's figure, pointed at its new photograph and credited. Pure, so
   the tests run it on the page without the network. Idempotent. */
function rewrite(html, photo) {
  const id = `rec-${photo.rec}`;
  const start = html.indexOf(`<article class="rec" id="${id}"`);
  if (start < 0) return { html, changed: false, why: 'no such entry' };
  const end = html.indexOf('</article>', start);
  const block = html.slice(start, end);
  const fig = /<figure class="rec__media">[\s\S]*?<\/figure>/.exec(block);
  if (!fig) return { html, changed: false, why: 'no figure' };
  const w = Math.min(FULL_W, photo.width);
  const h = Math.round(w * photo.height / photo.width);
  const src = `img/achievements/${id}.jpg`;
  const next = `<figure class="rec__media"><img class="rec__image" src="${src}" alt="${esc(photo.alt)}" width="${w}" height="${h}" loading="lazy" decoding="async">`
    + `<figcaption class="rec__credit">Photo: <a href="${pageUrl(photo.file)}" rel="noopener" target="_blank">${esc(photo.author)}</a>, ${esc(photo.licence)}, Wikimedia Commons</figcaption></figure>`;
  if (fig[0] === next) return { html, changed: false, why: 'already' };
  const out = html.slice(0, start) + block.replace(fig[0], () => next) + html.slice(end);
  return { html: out, changed: true };
}

async function bring(photo, live) {
  const id = `rec-${photo.rec}`;
  const want = [
    [path.join(ROOT, 'img', 'achievements', `${id}.jpg`), path.join(live, 'img', 'achievements', `${id}.jpg`), FULL_W],
    [path.join(ROOT, 'img', 'achievements', 'ring', `${id}.jpg`), path.join(live, 'img', 'achievements', 'ring', `${id}.jpg`), RING_W]
  ];
  for (const [here, there, width] of want) {
    if (!process.argv.includes('--force') && fs.existsSync(here) && isImage(fs.readFileSync(here))) continue;
    if (!process.argv.includes('--force') && fs.existsSync(there) && isImage(fs.readFileSync(there))) {
      fs.mkdirSync(path.dirname(here), { recursive: true });
      fs.copyFileSync(there, here);
      continue;
    }
    const buf = await get(commonsUrl(photo.file, Math.min(width, photo.width)));
    if (!isImage(buf)) throw new Error('not a photograph');
    fs.mkdirSync(path.dirname(here), { recursive: true });
    fs.writeFileSync(here, buf);
  }
}

async function main() {
  const { photos } = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const live = liveTree();
  let html = fs.readFileSync(PAGE, 'utf8');
  let here = 0; let changed = 0; const failed = [];
  for (const photo of photos) {
    try {
      await bring(photo, live);
      here += 1;
      const r = rewrite(html, photo);
      if (r.changed) { html = r.html; changed += 1; }
    } catch (e) {
      failed.push(`rec-${photo.rec} (${e.message})`);
    }
  }
  if (changed) {
    fs.writeFileSync(PAGE, html);
    /* what is made from the page, made again from it */
    for (const script of ['mobile-pass.js', 'build-search-index.js', 'build-site-modules.js', 'build-answer-index.js']) {
      try { execFileSync(process.execPath, [path.join(ROOT, 'scripts', script)], { cwd: ROOT, stdio: 'ignore' }); } catch (_) { console.log(`  ${script} could not run; the tests will say what is out of date`); }
    }
  }
  console.log(`  achievement photographs: ${here} of ${photos.length} here, ${changed} entries pointed at them${failed.length ? `, ${failed.length} not fetched: ${failed.join(', ')}` : ''}`);
  if (failed.length) console.log('  those entries keep their earlier photograph until a later run fetches them');
}

if (require.main === module) main().catch((e) => { console.log(`  achievement photographs: ${e.message}`); });

module.exports = { rewrite, commonsUrl, pageUrl, isImage, FULL_W, RING_W };
