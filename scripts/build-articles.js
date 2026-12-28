'use strict';
/* data/articles.json: the columns on articles.html as the server needs them
   for their upvotes and short links (lib/article-list.js), read from the page
   itself, so the page stays the one place an article is added. Also writes
   each article's short code onto its row.
   npm run build:articles; test/articles-page.test.js holds the two in step. */
const fs = require('node:fs');
const path = require('node:path');
const { shortOf } = require('../lib/site-updates');
const ROOT = path.join(__dirname, '..');
const plain = (v) => String(v || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, '\'').replace(/\s+/g, ' ').trim();

function read(html) {
  return [...html.matchAll(/<li class="ap-story" id="(a-[a-z0-9-]+)"[^>]*>([\s\S]*?)<\/li>/g)].map(([, id, b]) => ({
    id,
    title: plain(/<h3>([\s\S]*?)<\/h3>/.exec(b)[1]),
    body: `${plain(/<p class="ap-sdek">([\s\S]*?)<\/p>/.exec(b)[1])} By Smt. Maneka Sanjay Gandhi, in ${plain(/<p class="ap-stamp dots"><b>([\s\S]*?)<\/b>/.exec(b)[1])}.`,
    /* the large one beside the small one the list shows */
    photo: (/<img src="(img\/articles\/[^"]+)-s\.webp"/.exec(b) || ['', ''])[1].replace(/$/, '.webp').replace(/^\.webp$/, '')
  }));
}
const withCodes = (html) => html.replace(/(<li class="ap-story" id="(a-[a-z0-9-]+)" data-topic="[^"]*")(?: data-short="[a-z0-9]*")?/g, (_, li, id) => `${li} data-short="${shortOf(id)}"`);

if (require.main === module) {
  const file = path.join(ROOT, 'articles.html');
  const html = withCodes(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, html);
  const list = read(html);
  fs.writeFileSync(path.join(ROOT, 'data', 'articles.json'), JSON.stringify({ articles: list }, null, 1) + '\n');
  console.log(`Wrote data/articles.json: ${list.length} articles.`);
}
module.exports = { read, withCodes };
