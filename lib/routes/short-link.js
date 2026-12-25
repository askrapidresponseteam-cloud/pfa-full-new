'use strict';
/* GET /n/<code>: a Newsroom piece's short link (lib/site-updates.js shortOf):
   an update from PFA, or one of the Newsroom's own stories
   (lib/newsroom-stories.js), which lands on newsroom.html#s-<slug>, or a
   column on the Articles page (lib/article-list.js).
   A person is taken straight to the piece in the Newsroom; WhatsApp and the
   rest read the piece's own title, words and picture from this page, so
   the link shows what it is before anyone opens it. A code that is not a
   piece goes to the Newsroom. */
const firebase = require('../firebase');
const U = require('../site-updates');
const S = require('../newsroom-stories');
const A = require('../article-list');

const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function pictureOf(u, site) {
  if (u.photo) return /^https?:\/\//.test(u.photo) ? u.photo : `${site}${u.photo.startsWith('/') ? '' : '/'}${u.photo}`;
  if (u.media && u.media.kind === 'youtube') return `https://i.ytimg.com/vi/${u.media.id}/hqdefault.jpg`;
  return `${site}/img/og-default.jpg`;
}

function createHandler(deps) {
  const d = deps || {};
  const getDb = d.getDb || firebase.getDb;
  return async function handler(request, response) {
    const site = (d.site || require('../public-site').publicSite)();
    const code = (/\/n\/([a-z0-9]{6})\/?$/.exec(new URL(request.url, 'https://pfa.local').pathname) || [])[1] || '';
    /* one of the Newsroom's own stories first: they need no database */
    let u = code ? S.byShort(code) || A.byShort(code) : null;
    if (!u && code) {
      try { u = (await U.publicList(getDb())).find((x) => x.short === code) || null; } catch (error) { console.error('short link not read', error && error.message); }
    }
    if (!u) {
      response.statusCode = 302;
      response.setHeader('Location', `${site}/newsroom.html`);
      response.setHeader('Cache-Control', 'public, max-age=60');
      return response.end();
    }
    const to = u.to ? `${site}/${u.to}` : u.slug ? `${site}/newsroom.html#s-${u.slug}` : `${site}/newsroom.html#u-${u.id}`;
    const words = String(u.body || '').replace(/\s+/g, ' ').trim();
    const dek = words.length > 180 ? `${words.slice(0, 177).replace(/\s+\S*$/, '')}...` : words;
    response.statusCode = 200;
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
    return response.end(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>${esc(u.title)} | People for Animals</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="${esc(dek)}">
<meta property="og:site_name" content="People for Animals">
<meta property="og:type" content="article">
<meta property="og:title" content="${esc(u.title)}">
<meta property="og:description" content="${esc(dek)}">
<meta property="og:image" content="${esc(pictureOf(u, site))}">
<meta property="og:url" content="${esc(`${site}/n/${u.short}`)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${esc(to)}">
<meta http-equiv="refresh" content="0;url=${esc(to)}">
<style>body{font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;margin:40px 24px;color:#111}a{color:#111}</style>
</head><body><p><a href="${esc(to)}">${esc(u.title)}</a></p></body></html>`);
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.pictureOf = pictureOf;
