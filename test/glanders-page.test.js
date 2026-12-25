'use strict';
/* Glanders in horses, donkeys and mules (owner, 25 Dec 2026, with a guide of
   their own: "add this . ensure it aligns with the current pfa theme in every
   way. ensure all links within the page also works, if they dont, dont have
   them. it has to be card like so that one can follow it easily"). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'glanders.html'), 'utf8');
const main = html.slice(html.indexOf('<main>'), html.indexOf('</main>'));
const words = main.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('what keeps people and animals safe is said plainly', () => {
  assert.match(words, /Do not touch the sores or the discharge\./);
  assert.match(words, /Tell the nearest government veterinary officer, or your District Animal Husbandry Department, at once\./);
  assert.match(words, /Not to a shelter, a market or a clinic, unless the government veterinary team tells you to\./);
  assert.match(words, /Do not take samples, drain sores, try to treat it/);
  assert.match(words, /Speak to a doctor urgently, even if you feel well\./);
  assert.match(words, /from looks alone\. A vet has to examine the animal and a laboratory has to confirm it\./);
  assert.match(words, /A drawing made with AI \(artificial intelligence\).*not a photograph of a sick animal, and not for diagnosis\./);
});

test('every link goes somewhere: only the outside pages that were opened and read, and real pages here', () => {
  const ok = ['https://wa.me/', 'https://www.woah.org/en/disease/glanders/', 'https://dahd.gov.in/sites/default/files/2025-08/Final_National_Action_Plan_on_Glanders_0.pdf',
    'https://www.pib.gov.in/PressReleasePage.aspx?PRID=2161305', 'https://www.icarnrce.co.in/uploads/documents/booklet_on_equine_health_and_management-20260824-2b2552.pdf',
    'https://rr-asia.woah.org/app/uploads/2024/10/4-5.-National-control-programme-for-glanders-in-India-1.pdf',
    'https://www.msdvetmanual.com/multimedia/image/cutaneous-glanders-ulcers-with-discharge-forelegs-horse', 'https://www.merckvetmanual.com/multimedia/image/cutaneous-glanders-abdomen-horse'];
  const links = [...main.matchAll(/<a [^>]*href="([^"]+)"[^>]*>/g)];
  assert.ok(links.length > 8);
  for (const [tag, href] of links) {
    if (/^https:/.test(href)) {
      assert.ok(ok.some((u) => href.startsWith(u)), href);
      assert.match(tag, /target="_blank" rel="noopener noreferrer"/);
    } else if (href[0] === '#') assert.ok(main.includes(`id="${href.slice(1)}"`), href);
    else assert.ok(fs.existsSync(path.join(ROOT, href.split(/[?#]/)[0])), href);
  }
  assert.doesNotMatch(main, /NationalActionPlanforControl/, 'the dead link stays out');
});

test('cards in the site\'s own type, no long dashes', () => {
  assert.ok((main.match(/<li class="gl-card/g) || []).length >= 25);
  assert.match(main, /<h1 class="pfa-title display">Glanders\.<\/h1>/);
  assert.match(html, /<link rel="stylesheet" href="assets\/pfa-theme\.css/);
  assert.doesNotMatch(main, /[\u2013\u2014]/);
  assert.ok(fs.existsSync(path.join(ROOT, 'media/glanders-signs.webp')));
});
