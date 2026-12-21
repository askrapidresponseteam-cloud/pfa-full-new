'use strict';
/* The Newsroom's own stories (data/newsroom.json), as the server needs them
   for their upvotes and short links (owner, 21 Dec 2026: "add this share
   and upvote features" to the Newsroom's stories). A story's vote id is
   s-<slug>; its short link /n/<code> is worked out the same way as an
   update's (lib/site-updates.js shortOf), and lands on newsroom.html#s-<slug>,
   where the story opens. */
const { shortOf } = require('./site-updates');

let cache = null;
function stories() {
  if (cache) return cache;
  let data = { stories: [] };
  try { data = require('../data/newsroom.json'); } catch (error) { console.error('newsroom stories not read', error && error.message); }
  cache = (data.stories || []).map((s) => {
    const id = `s-${s.slug}`;
    return { id, short: shortOf(id), slug: s.slug, title: s.title, body: s.dek, photo: s.image && s.image.src ? s.image.src : '', date: s.date };
  });
  return cache;
}
const byId = (id) => stories().find((s) => s.id === id) || null;
const byShort = (code) => stories().find((s) => s.short === code) || null;

module.exports = { stories, byId, byShort, _reset() { cache = null; } };
