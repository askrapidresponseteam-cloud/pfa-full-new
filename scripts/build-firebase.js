#!/usr/bin/env node
'use strict';

/* Assembles the two directories `firebase deploy` needs, from an allowlist.
 *
 *   public/       what the world may download
 *   functions/    the API, wrapped as one Cloud Function
 *
 * An allowlist, not an ignore list, and deliberately. Firebase Hosting can be
 * pointed at "." with an "ignore" array, and one missing entry there publishes
 * lib/ccavenue.js, api/index.js and firestore.rules as static files anyone can
 * fetch. Naming what ships means a new server file is private by default; the
 * failure mode of a forgotten entry is a missing asset, not a leaked key.
 *
 *   node scripts/build-firebase.js
 *   firebase deploy --project pfa-new-website
 *
 * What Firebase serves, and what it does not
 * -----------------------------------------
 * The public site is on GitHub and served by Vercel. Firebase serves the admin
 * panel and the API behind it, and nothing else. So public/ holds admin.html,
 * the handful of files admin.html loads, and no other page.
 *
 * It used to hold all 31 pages, media/ and a second copy of the library's
 * PDFs, about 480 MB, because `firebase deploy --only functions,hosting`
 * deploys the whole of public/ and public/ was built as a complete mirror of
 * the site. Firebase keeps every version forever and does not dedupe between
 * them, so twenty ships in five days put Hosting storage at 9.73 GB of the
 * 10 GB that is free, for copies of a website Firebase does not serve: the
 * month's downloads were 8.21 MB. See scripts/hosting-limits.js.
 *
 * The full mirror is still one flag away, for comparing the two deployments
 * or moving off Vercel:
 *
 *   node scripts/build-firebase.js --full
 *
 * That bundle is around 480 MB, so the budget below refuses it until the
 * library's PDFs are served from somewhere that is not Hosting. That refusal
 * is the point. It is the thing that was missing on 8 Oct.
 */

const fs = require('fs');
const path = require('path');
const limits = require('./hosting-limits.js');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const FN = path.join(ROOT, 'functions');
/* The public website on Firebase (24 Nov 2026): firebase.json's second
   hosting entry, target 'site'. Built from dist/, which is what Vercel serves
   (scripts/minify.js), less what Vercel never received (.vercelignore) and
   what was never meant to be a page. */
const SITE = path.join(ROOT, 'site');
const DIST = path.join(ROOT, 'dist');
const SITE_NEVER = [
  /^assets\/vendor\/india-districts(\/|$)/,   // the panel's map only (.vercelignore)
  /\.orig$/, /\.bak$/, /~$/,                    // an editor's leftovers
  /^product\.html$/                              // a template the function renders
];

/* ---- what the world may download: the panel, and only the panel --------- */
/* Every other page is on Vercel. admin.html is served here, and every route
   behind it checks the admin token server-side. */
const PANEL_PAGES = ['admin.html'];
/* The files admin.html loads. checkPanel() below reads admin.html and the
   scripts named here and stops the build if any of them wants something that
   is not in this list, so adding a <script> to the panel cannot quietly ship
   a panel that half loads. */
const PANEL_ASSETS = [
  'assets/admin-intern-work.js',
  'assets/admin-intern-onsite.js',
  'assets/card-fields.js',
  'assets/card-print.js',
  'assets/caregiver-card.js',
  'assets/field-rules.js',
  'assets/firebase-config.js',
  'assets/qr.js',
  'img/logo.png',
  'fonts/marcellus-latin.woff2',
  'fonts/marcellus-latin-ext.woff2',
  /* The caregiver card the panel draws (24 Oct 2026, the owner's Classical
     White template): its font, its pattern and its PFA logo. The panel is
     the only place the card is drawn, so these are the panel's assets. */
  'fonts/absans-card.woff2',
  'media/caregiver-card-pattern.jpg',
  'media/caregiver-card-logo.png',
  /* The membership card the panel draws (26 Oct 2026): its renderer, its two
     faces' fonts and the transparent PFA logo. */
  'assets/member-card.js',
  /* the registers (2 Nov 2026): moved out of admin.html to keep it under
     the page-weight ceiling */
  'assets/admin-registers.js',
  /* emailing an internship certificate (2 Nov 2026) */
  'assets/admin-certificates.js', 'assets/admin-donors.js', 'assets/admin-internship.js', 'assets/admin-payreport.js', 'assets/admin-live.js', 'assets/admin-chat-learn.js', 'assets/admin-people.js', 'assets/admin-updates.js', 'assets/admin-subs.js', 'assets/admin-live-show.js', 'assets/admin-partners.js', 'assets/admin-fcdocs.js', 'assets/admin-gifts.js', 'assets/admin-directory.js', 'assets/admin-person-map.js', 'assets/admin-claude.js', 'assets/admin-member-map.js', 'assets/india-map-shapes.js', 'assets/birthday-card.js', 'assets/admin-birthdays.js', 'assets/admin-site-designs.js', 'assets/admin-viewer.js', 'assets/admin-mail.js', 'assets/admin-cert-layout.js', 'assets/admin-cert-pane.js', 'assets/admin-signatures.js', 'assets/admin-digital-cards.js', 'assets/admin-intern-time.js', 'assets/admin-intern-list.js', 'assets/admin-units.js', 'assets/admin-announcements.js', 'assets/announce.js',
  /* the card online, drawn in its studio to place the signature (15 Nov 2026) */
  'assets/digital-card.css', 'assets/digital-card.js', 'img/logo-dark.png',
  /* the People directory's Map (18 Nov 2026): Leaflet, served from the site */
  'assets/vendor/leaflet/leaflet.js', 'assets/vendor/leaflet/leaflet.css', 'assets/vendor/leaflet/LICENSE.txt',
  /* and its district borders (21 Nov 2026): the panel's alone, not the public site's (.vercelignore) */
  'assets/vendor/india-districts/india-districts.json', 'assets/vendor/india-districts/SOURCE.txt', 'assets/vendor/india-districts/LICENSE.txt',
  /* the viewer draws a PDF sent with a case with the site's own pdf.js (11 Nov 2026) */
  'assets/vendor/pdfjs/pdf.min.js', 'assets/vendor/pdfjs/pdf.worker.min.js', 'assets/vendor/pdfjs/wasm/jbig2.wasm', 'assets/vendor/pdfjs/wasm/openjpeg.wasm', 'assets/vendor/pdfjs/wasm/qcms_bg.wasm', 'assets/vendor/pdfjs/LICENSE', 'assets/admin-analytics.js', 'assets/admin-reports.js', 'assets/admin-replies.js', 'assets/admin-wall.js', 'assets/admin-conversations.js', 'assets/admin-live-chat.js', 'assets/admin-taxid.js', 'assets/admin-same-case.js',
  'fonts/cinzel-latin-500.woff2',
  'fonts/cinzel-latin-600.woff2',
  'fonts/dm-sans-latin-400.woff2',
  'fonts/dm-sans-latin-500.woff2',
  'fonts/dm-sans-latin-600.woff2',
  'media/member-card-logo.png',
  /* The internship certificate the panel draws (31 Oct 2026): its renderer
     and the owner's artwork with its blanks taken out. Its fonts are the
     Cinzel and Marcellus above. */
  'assets/certificate.js',
  'fonts/eb-garamond-latin-500.woff2',
  'assets/certificates/completion.webp', 'assets/certificates/frame.webp', 'assets/certificates/signature.png',
  /* the print masters the PDF is drawn on (12 Nov 2026) */
  'assets/certificates/completion-print.png', 'assets/certificates/frame-print.png', 'assets/certificates/signature-print.png',
  /* the signature on a card online, drawn as lines so it stays sharp at any zoom (16 Nov 2026) */
  'assets/certificates/signature.svg',
  /* The birthday card the panel draws (11 Nov 2026): its dahlias and its
     PFA mark; its Marcellus is above. */
  'media/birthday/card-flowers.jpg',
  'media/birthday/card-logo.png',
  /* the Old site members section's styles, out of admin.html (11 Nov 2026) */
  'assets/admin-oldmembers.css',
  /* a case full screen, Previous and Next (14 Nov 2026) */
  'assets/admin-case-nav.css', 'assets/admin-case-nav.js',
  /* care guides for pet parents and caregivers (16 Nov 2026) */
  'assets/admin-mednotes.js',
  /* Check the cards: preview and correct cards, one by one or all at once (17 Nov 2026) */
  'assets/admin-cardcheck.js',
  /* the Letter studio: letters and certificates on letterhead (20 Nov 2026) */
  'assets/admin-letters.js',
  /* Channel Partners: partners, their switches and their numbers (19 Dec 2026) */
  'assets/admin-channels.js', 'assets/channel-insight.js'
];

/* ---- the whole site, for --full only ----------------------------------- */
/* resources/ holds the library's documents, the PDFs PFA supplied. */
const PUBLIC_DIRS = ['assets', 'fonts', 'img', 'media', '.well-known', 'resources', 'units'];
const PUBLIC_FILES = [
  'pfa-search.js', 'pfa-search.css', 'pfa-forms.js',
  'search-index.json', 'search-index.js', 'sitemap.xml', 'robots.txt'
];
/* Never published, whatever else happens. product.html is a template the
   function renders; admin.html is the panel and is served, but every route
   behind it checks the admin token server-side. */
const NEVER = new Set(['product.html']);

/* ---- what the function needs ----------------------------------------- */
const FN_DIRS = ['api', 'lib'];
/* product.html is vercel.json's includeFiles. The two assets/ files are the
   validation rules and district list that lib/ shares with the browser and
   loads as ../assets/<file>. Vercel ships the whole tree so they were always
   there; this bundle ships only what is named, and until 7 Oct 2026 they were
   not named, so every route on the Firebase deployment died on load with
   "Cannot find module '../assets/field-rules.js'" and the panel reported that
   it could not reach /api/admin. checkRequires() below now stops the build if
   anything lib/ or api/ loads is missing from the bundle. */
/* The last six: the birthday card drawn on the server for the 6 am greeting
   (17 Nov 2026, lib/birthday-card.js): its script, its picture and fonts. */
const FN_FILES = ['product.html', 'assets/assistant-answers.json', 'assets/field-rules.js', 'assets/india-districts.js', 'assets/card-print.js', 'assets/site-modules.json', 'assets/unit-pages.json', 'assets/certificate.js', 'data/med-notes.json', 'data/newsroom.json', 'data/articles.json', 'data/wall-films.json',
  'assets/birthday-card.js', 'media/birthday/card-flowers.jpg', 'media/birthday/card-logo.png',
  'fonts/marcellus-latin.woff2', 'fonts/marcellus-latin-ext.woff2', 'fonts/noto-serif-devanagari-400.woff2'];

function rmrf(dir) { fs.rmSync(dir, { recursive: true, force: true }); }

function copyDir(from, to) {
  let n = 0;
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    /* Documentation is not content. A README sitting beside media files should
       not become a URL. */
    if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name.endsWith('.md')) continue;
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) n += copyDir(src, dst);
    else { fs.copyFileSync(src, dst); n += 1; }
  }
  return n;
}

function copyFileInto(rel) {
  const from = path.join(ROOT, rel);
  if (!fs.existsSync(from)) return false;
  const dst = path.join(PUBLIC, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(from, dst);
  return true;
}

/* Every relative require() in the bundled api/ and lib/ must resolve inside
   functions/, or that route crashes on Firebase while working on Vercel. */
function checkRequires() {
  const missing = [];
  const resolves = (p) => [p, p + '.js', p + '.json', path.join(p, 'index.js')].some((c) => fs.existsSync(c) && fs.statSync(c).isFile());
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(full); continue; }
      if (!e.name.endsWith('.js')) continue;
      const src = fs.readFileSync(full, 'utf8');
      const re = /require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;
      let m;
      while ((m = re.exec(src))) {
        const target = path.resolve(path.dirname(full), m[1]);
        if (!resolves(target)) missing.push(`${path.relative(FN, full)} -> ${m[1]}`);
      }
    }
  };
  for (const dir of FN_DIRS) walk(path.join(FN, dir));
  return missing;
}

/* The same idea for the browser side of the panel. The panel bundle names six
   files; admin.html and those files must not reach for a seventh. A missing
   asset on Firebase is not a 404 in a corner, it is the panel loading without
   the script that draws the cards.
 *
 * Only same-origin paths count. https:// and // are somebody else's server,
 * data: and blob: carry their own bytes, and a bare #id is this page. */
const PANEL_DIRS = ['assets', 'img', 'fonts', 'media'];
function panelReferences(text) {
  const out = new Set();
  const add = (raw) => {
    if (!raw) return;
    let p = raw.trim().replace(/^\.\//, '').replace(/^\//, '');
    p = p.split('?')[0].split('#')[0];
    if (!p || /^[a-z][a-z0-9+.-]*:/i.test(raw.trim()) || raw.trim().startsWith('//')) return;
    if (!PANEL_DIRS.some((d) => p.startsWith(d + '/'))) return;
    out.add(p);
  };
  let m;
  const attr = /(?:src|href)\s*=\s*["']([^"']+)["']/gi;
  while ((m = attr.exec(text))) add(m[1]);
  const css = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;
  while ((m = css.exec(text))) add(m[1]);
  /* 'assets/qr.js' written inside a script, however it is quoted. */
  const quoted = new RegExp('["\'`](?:\\./|/)?((?:' + PANEL_DIRS.join('|') + ')/[A-Za-z0-9._/-]+)["\'`]', 'g');
  while ((m = quoted.exec(text))) add(m[1]);
  return out;
}

function checkPanel() {
  const allowed = new Set(PANEL_ASSETS);
  const wanted = new Set();
  for (const rel of PANEL_PAGES.concat(PANEL_ASSETS)) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) continue;
    if (!/\.(html|js|css)$/.test(rel)) continue;
    for (const ref of panelReferences(fs.readFileSync(full, 'utf8'))) wanted.add(`${rel} -> ${ref}`);
  }
  const missing = [];
  const optional = [];
  for (const entry of wanted) {
    const ref = entry.split(' -> ')[1];
    if (allowed.has(ref)) continue;
    if (fs.existsSync(path.join(PUBLIC, ref))) continue;
    /* A reference to a file that is not in the tree at all cannot have been
       left out of the bundle: Vercel does not serve it either. The panel's
       OPTIONAL_FACES are the case this exists for - two brand fonts the card
       uses when they are present and synthesises when they are not. Noted, not
       fatal. A file that IS in the tree and not in the bundle is a real
       omission and stops the build. */
    if (!fs.existsSync(path.join(ROOT, ref))) { optional.push(entry); continue; }
    missing.push(entry);
  }
  return { missing, optional };
}

/* Every deploy reaches the panel at once (owner, 17 Nov 2026, the morning
   after v1.593 went up, with a screenshot of the Birthdays section still
   drawn by the day before's script: "still not fixed . wtf"). admin.html is
   never cached, but the scripts it loads are kept an hour and then served
   stale for up to a day while the browser fetches the new one in the
   background, so a deploy could take a day to be seen. Each script and
   stylesheet admin.html names is asked for with the build's number on it
   (assets/admin-birthdays.js?v=v1.594), so a new build is a new address and
   is fetched the first time the panel opens. Only the copy served from
   public/ is changed; the tree's admin.html stays as it is. */
function buildNumber() {
  const m = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/<meta name="pfa-build" content="([^"]+)"/);
  return m ? m[1] : String(Date.now());
}
function stampAssets(file) {
  const full = path.join(PUBLIC, file);
  if (!fs.existsSync(full)) return 0;
  const v = encodeURIComponent(buildNumber());
  let n = 0;
  const out = fs.readFileSync(full, 'utf8').replace(/(<script\b[^>]*?\bsrc="|<link\b[^>]*?\bhref=")((?:assets|img|fonts)\/[^"?#]+\.(?:js|css))"/g, (m, a, b) => { n += 1; return `${a}${b}?v=${v}"`; });
  fs.writeFileSync(full, out);
  return n;
}

/* ---- the budget ------------------------------------------------------- */
function dirBytes(dir) {
  let total = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) total += dirBytes(full);
    else total += fs.statSync(full).size;
  }
  return total;
}

function biggest(dir, n = 8) {
  const rows = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    rows.push([e.name, e.isDirectory() ? dirBytes(full) : fs.statSync(full).size]);
  }
  return rows.sort((a, b) => b[1] - a[1]).slice(0, n);
}

function checkBudget() {
  /* the project's free storage holds both sites' versions */
  const bytes = dirBytes(PUBLIC) + dirBytes(SITE);
  const worst = limits.worstCaseBytes(bytes);
  const ok = limits.withinBudget(bytes);
  return { bytes, worst, ok };
}

/* site/: the public website, from dist/ (made here by scripts/minify.js, as
   Vercel makes it). Unlike the panel's copy, dot folders are kept: the site
   serves .well-known/security.txt. */
function copySite(from, to, rel = '') {
  let n = 0;
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.name === 'node_modules' || entry.name === '.DS_Store' || entry.name === '.git') continue;
    if (SITE_NEVER.some((re) => re.test(r))) continue;
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) n += copySite(src, dst, r);
    else { fs.copyFileSync(src, dst); n += 1; }
  }
  return n;
}
function buildSite(opts) {
  rmrf(SITE);
  if (!(opts && opts.reuseDist && fs.existsSync(DIST))) {
    const made = require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'minify.js')], { cwd: ROOT, encoding: 'utf8' });
    if (made.status !== 0) {
      console.error('\nREFUSING TO BUILD: the website could not be minified for Firebase\n' + String(made.stderr || made.stdout).trim().split('\n').slice(-5).join('\n'));
      process.exit(1);
    }
  }
  const files = copySite(DIST, SITE);
  /* every page's stylesheets and scripts stamped with the files as they ship,
     so a browser never pairs a new page with an old style (scripts/stamp-assets.js) */
  require('./stamp-assets.js').stampTree(SITE);
  const pages = fs.readdirSync(SITE).filter((f) => f.endsWith('.html')).length;
  if (!fs.existsSync(path.join(SITE, 'index.html'))) {
    console.error('\nREFUSING TO BUILD: the website has no index.html');
    process.exit(1);
  }
  return { files, pages };
}

/* nothing server-side may reach a folder the world can download */
function leaksIn(dir) {
  const leaked = [];
  const walk = (d, rel = '') => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else if (/^(lib|api|test|scripts|functions|_inline-extracts|tools)\//.test(r)
               || /(firestore|storage)\.(rules|indexes)/.test(r)
               || r === 'package.json' || r === 'package-lock.json' || r === 'vercel.json'
               || r === 'firebase.json' || r === '.firebaserc' || /(^|\/)\.env/.test(r) || r.endsWith('.md')
               || /firebase-adminsdk|service-?account/i.test(r)) leaked.push(r);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return leaked;
}

function build(opts = {}) {
  const full = Boolean(opts.full);
  const withSite = opts.site !== false;

  rmrf(PUBLIC);
  rmrf(path.join(FN, 'api'));
  rmrf(path.join(FN, 'lib'));
  rmrf(path.join(FN, 'assets'));
  fs.mkdirSync(PUBLIC, { recursive: true });
  fs.mkdirSync(FN, { recursive: true });

  let pages = 0;
  let assets = 0;

  if (full) {
    for (const file of fs.readdirSync(ROOT)) {
      if (!file.endsWith('.html') || NEVER.has(file)) continue;
      fs.copyFileSync(path.join(ROOT, file), path.join(PUBLIC, file));
      pages += 1;
    }
    for (const dir of PUBLIC_DIRS) {
      const from = path.join(ROOT, dir);
      if (fs.existsSync(from)) assets += copyDir(from, path.join(PUBLIC, dir));
    }
    for (const file of PUBLIC_FILES) {
      if (copyFileInto(file)) assets += 1;
    }
  } else {
    for (const file of PANEL_PAGES) {
      if (NEVER.has(file)) continue;
      if (copyFileInto(file)) { pages += 1; stampAssets(file); }
    }
    for (const file of PANEL_ASSETS) {
      if (copyFileInto(file)) assets += 1;
      else console.error(`  missing: ${file}`);
    }
    /* Without this the bare domain is a Firebase 404, and the bare domain is
       how the panel is reached: ship.sh has said "the admin panel is used at
       pfa-new-website.web.app" since 8 Oct. Written here rather than added to
       firebase.json as a redirect, because a redirect on "/" would also shadow
       the real index.html in a --full build. A static file cannot: --full
       copies the site's own index.html over this one. */
    fs.writeFileSync(path.join(PUBLIC, 'index.html'),
      '<!doctype html>\n<meta charset="utf-8">\n<title>PFA admin</title>\n'
      + '<meta name="robots" content="noindex, nofollow">\n'
      + '<meta http-equiv="refresh" content="0; url=/admin.html">\n'
      + '<link rel="canonical" href="/admin.html">\n'
      + '<p>Taking you to the <a href="/admin.html">admin panel</a>.\n');
    pages += 1;
  }

  let server = 0;
  for (const dir of FN_DIRS) server += copyDir(path.join(ROOT, dir), path.join(FN, dir));
  for (const file of FN_FILES) {
    const from = path.join(ROOT, file);
    if (!fs.existsSync(from)) continue;
    fs.mkdirSync(path.dirname(path.join(FN, file)), { recursive: true });
    fs.copyFileSync(from, path.join(FN, file)); server += 1;
  }

  const missing = checkRequires();
  if (missing.length) {
    console.error('\nREFUSING TO BUILD: the function loads files that are not in functions/\n  ' + missing.join('\n  ')
      + '\nAdd them to FN_FILES in scripts/build-firebase.js.');
    process.exit(1);
  }

  if (!full) {
    const panel = checkPanel();
    if (panel.missing.length) {
      console.error('\nREFUSING TO BUILD: the panel loads files that are not in the bundle\n  ' + panel.missing.join('\n  ')
        + '\nAdd them to PANEL_ASSETS in scripts/build-firebase.js.');
      process.exit(1);
    }
    for (const entry of panel.optional) console.log(`  optional, not in the tree: ${entry}`);
  }

  /* The guard that matters: nothing server-side may have reached public/,
     nor the website's site/. */
  let site = null;
  if (withSite) site = buildSite(opts);
  const leaked = leaksIn(PUBLIC).map((r) => `public/${r}`).concat(leaksIn(SITE).map((r) => `site/${r}`));
  if (leaked.length) {
    console.error('\nREFUSING TO BUILD: server files reached a public folder\n  ' + leaked.join('\n  '));
    process.exit(1);
  }

  /* The second guard that matters: this bundle, kept as many times as Firebase
     keeps it, must not fill the free allowance. */
  const budget = checkBudget();
  if (!budget.ok) {
    console.error(`\nREFUSING TO BUILD: this bundle would fill Firebase Hosting storage.
  bundle              ${limits.mb(budget.bytes)}
  kept versions       ${limits.RETAINED_RELEASES}
  worst case storage  ${limits.gb(budget.worst)}
  allowed             ${limits.gb(limits.SAFE_BYTES)}  (half of Firebase's free ${limits.gb(limits.CEILING_BYTES)})

  Largest things in public/:`);
    for (const [name, size] of biggest(PUBLIC)) console.error(`    ${limits.mb(size).padStart(10)}  public/${name}`);
    if (fs.existsSync(SITE)) for (const [name, size] of biggest(SITE)) console.error(`    ${limits.mb(size).padStart(10)}  site/${name}`);
    console.error(`
  Hosting keeps every version and does not dedupe between them, so this is
  multiplied by ${limits.RETAINED_RELEASES} + 1, not stored once. Either keep this bundle under
  ${limits.mb(limits.MAX_BUNDLE_BYTES)}, or serve the large files from somewhere that is not Hosting.
  The numbers are in scripts/hosting-limits.js.`);
    process.exit(1);
  }

  console.log(full
    ? `public/     ${pages} pages, ${assets} assets  (--full: the whole site)`
    : `public/     ${pages} pages, ${assets} assets  (the admin panel)`);
  if (site) console.log(`site/       ${site.pages} pages, ${site.files} files  (the public website, ${limits.mb(dirBytes(SITE))})`);
  console.log(`functions/  ${server} server files`);
  console.log(`nothing server-side in public/${site ? ' or site/' : ''}  (checked, not assumed)`);
  console.log(`hosting     ${limits.mb(budget.bytes)} a version, ${limits.RETAINED_RELEASES} kept, worst case ${limits.gb(budget.worst)} of ${limits.gb(limits.CEILING_BYTES)} free`);
}

if (require.main === module) build({ full: process.argv.includes('--full'), site: !process.argv.includes('--panel-only'), reuseDist: process.argv.includes('--reuse-dist') });
module.exports = {
  build, buildSite, leaksIn, checkRequires, checkPanel, panelReferences, checkBudget, dirBytes, SITE_NEVER,
  PANEL_PAGES, PANEL_ASSETS, PUBLIC_DIRS, PUBLIC_FILES, NEVER
};
