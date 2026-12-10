'use strict';

/* Her name (owner, 10 Dec 2026: "were you not instructed that there should
   not be maneka gandhi anywhere. always use smt. maneka sanjay gandhi").
   Everywhere a visitor, a member or ma'am herself can read it: pages, the
   panel, emails, data. Two things keep the short form, and are not read
   as her name: the words the search and the chat recognise when someone
   types "maneka gandhi" (lowercase, never shown), and the Supreme Court
   case "Maneka Gandhi v. Union of India", a citation. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.firebase', 'test', '.git', 'dist', 'site', 'public', 'functions']);
const SKIP_FILES = new Set(['CHANGELOG.md', 'CHANGES.md']);
const EXT = new Set(['.html', '.js', '.json', '.svg', '.css', '.txt', '.md']);

function files(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) files(path.join(dir, e.name), out); }
    else if (EXT.has(path.extname(e.name)) && !SKIP_FILES.has(e.name)) out.push(path.join(dir, e.name));
  }
  return out;
}

test('never "Maneka Gandhi": always Smt. Maneka Sanjay Gandhi', () => {
  const bad = [];
  for (const f of files(ROOT)) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/(?:Smt\.? )?Maneka Gandhi(?! v\. Union)|MANEKA GANDHI|श्रीमती मेनका गांधी/g)) {
      bad.push(`${path.relative(ROOT, f)}: ${s.slice(Math.max(0, m.index - 30), m.index + 40).replace(/\s+/g, ' ')}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('and the full name always carries Smt. where it is shown', () => {
  const bad = [];
  for (const f of ['founder.html', 'events.html', 'articles.html', 'manekas-picks.html', 'newsroom.html', 'laws.html', 'pfa-search.js', 'data/newsroom.json']) {
    const s = fs.readFileSync(path.join(ROOT, f), 'utf8')
      .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '')   /* structured data names her with honorificPrefix "Smt." beside it */
      .replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '');
    for (const m of s.matchAll(/(?<!Smt\. )(?<!SMT\. )Maneka Sanjay Gandhi/g)) bad.push(`${f}: ${s.slice(Math.max(0, m.index - 30), m.index + 30)}`);
  }
  assert.deepEqual(bad, []);
});
