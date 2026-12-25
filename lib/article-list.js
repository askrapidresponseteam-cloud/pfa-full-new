'use strict';
/* The columns on articles.html (data/articles.json, scripts/build-articles.js)
   for their upvotes and short links (owner, 25 Dec 2026: "add upvote and
   share link for each article"). An article's vote id is its own id on the
   page, a-<slug>; its short link /n/<code> is made as an update's is
   (lib/site-updates.js shortOf) and lands on articles.html#a-<slug>. */
const { shortOf } = require('./site-updates');
let cache = null;
function articles() {
  if (cache) return cache;
  let data = { articles: [] };
  try { data = require('../data/articles.json'); } catch (error) { console.error('articles not read', error && error.message); }
  cache = (data.articles || []).map((a) => Object.assign({}, a, { short: shortOf(a.id), to: `articles.html#${a.id}` }));
  return cache;
}
const byId = (id) => articles().find((a) => a.id === id) || null;
const byShort = (code) => articles().find((a) => a.short === code) || null;
module.exports = { articles, byId, byShort };
