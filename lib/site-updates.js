'use strict';
/* "From PFA": news and notices PFA puts out to the public (owner, 26 Nov
   2026: "find a best place to display new news/notifications. it could have
   new info that pfa releases to public.. it should have a cool video player
   as well").

   Written in the panel (Updates, lib/routes/admin/updates.js), shown on the
   home page as one slim strip under the hero's buttons and in full at the
   top of the Newsroom (assets/updates.js), read from /api/updates.

   An update is a title, a few lines, and at most one picture and one film:
     media.kind  'file'       a film uploaded from the panel, kept in the
                              project's Storage bucket (lib/update-media.js)
                 'youtube'    a YouTube link, a live one included
                 'vimeo'      a Vimeo link
                 'instagram'  an Instagram post or reel
                 'mux'        a recording of a PFA live show (lib/live-show.js)
   Films play in the site's own player (assets/theatre.js); an Instagram
   reel opens in the reel box the founder and CineKind pages use, since no
   player outside Instagram's frame can drive it.

   Long dashes are turned into plain hyphens on the way in, not refused:
   the site never shows one (owner's standing rule), and a person pasting a
   press note should not be sent back to retype it. */

const crypto = require('crypto');

const COLLECTION = 'siteUpdates';
const MAX_TITLE = 90;
const MAX_BODY = 1200;
const MAX_PUBLIC = 20;
const KINDS = ['news', 'notice', 'event'];
const KIND_LABEL = { news: 'News', notice: 'Notice', event: 'Event' };

const DASHES = /[\u2012\u2013\u2014\u2015\u2212\u2E3A\u2E3B\uFE58\uFE63\uFF0D]/g;
function clean(v, max) {
  return String(v == null ? '' : v)
    .replace(/\r\n?/g, '\n')
    .replace(DASHES, '-')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}
function oneLine(v, max) { return clean(v, max * 2).replace(/\s+/g, ' ').trim().slice(0, max); }

/* A film or post link, read into what the site needs to play it. Only the
   hosts the site's players and its Content-Security-Policy allow. */
function readLink(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch (_) { return { bad: true }; }
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, '').toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  const yt = (id) => (/^[\w-]{11}$/.test(id || '') ? { kind: 'youtube', id } : { bad: true });
  if (host === 'youtu.be') return yt(parts[0]);
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.searchParams.get('v')) return yt(u.searchParams.get('v'));
    if (['embed', 'live', 'shorts', 'v'].includes(parts[0])) return yt(parts[1]);
    return { bad: true };
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = parts.find((p) => /^\d{5,12}$/.test(p));
    return id ? { kind: 'vimeo', id } : { bad: true };
  }
  /* Facebook (owner, 26 Nov 2026: "allow facebook links as well.. and they
     should start playing natively"): a reel, a video, a watch link, a share
     link or fb.watch, kept as the plain address Facebook's own player takes,
     without the tracking that comes after it */
  if (host === 'fb.watch') return /^[\w-]{4,40}$/.test(parts[0] || '') ? { kind: 'facebook', url: `https://fb.watch/${parts[0]}/`, reel: false } : { bad: true };
  if (host === 'facebook.com' || host === 'web.facebook.com' || host === 'fb.com') {
    const num = (v) => (/^\d{5,25}$/.test(v || '') ? v : '');
    if (parts[0] === 'reel' && num(parts[1])) return { kind: 'facebook', url: `https://www.facebook.com/reel/${parts[1]}`, reel: true };
    if (parts[0] === 'watch' && num(u.searchParams.get('v'))) return { kind: 'facebook', url: `https://www.facebook.com/watch/?v=${u.searchParams.get('v')}`, reel: false };
    if (parts[0] === 'share' && ['v', 'r'].includes(parts[1]) && /^[\w-]{4,40}$/.test(parts[2] || '')) return { kind: 'facebook', url: `https://www.facebook.com/share/${parts[1]}/${parts[2]}/`, reel: parts[1] === 'r' };
    const vi = parts.indexOf('videos');
    if (vi >= 0 && num(parts[parts.length - 1])) return { kind: 'facebook', url: `https://www.facebook.com/${parts.slice(0, vi).map(encodeURIComponent).join('/')}${vi ? '/' : ''}videos/${parts[parts.length - 1]}`, reel: false };
    return { bad: true };
  }
  if (host === 'instagram.com') {
    const i = parts.findIndex((p) => ['p', 'reel', 'reels', 'tv'].includes(p));
    const code = i >= 0 ? parts[i + 1] : '';
    return /^[\w-]{5,40}$/.test(code || '') ? { kind: 'instagram', id: code, reel: parts[i] !== 'p' } : { bad: true };
  }
  return { bad: true, other: true };
}

/* A file this site keeps (lib/update-media.js): its address in the
   project's bucket, read back through Firebase Storage with its token. */
const FILE_URL = /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[a-z0-9._-]+\/o\/public%2Fupdates%2F[\w%.-]+\?alt=media&token=[a-f0-9-]{36}$/;
function isOurFile(url) { return FILE_URL.test(String(url || '')); }
/* A picture that ships with the site itself, under img/updates/: the
   updates put on the site with a release (SEED below) carry theirs. */
const SITE_PIC = /^\/img\/updates\/[a-z0-9-]+\.(webp|jpg|png)$/;
function isSitePicture(url) { return SITE_PIC.test(String(url || '')); }
/* a card made to be shared, kept with the site (img/updates/cards/) */
const CARD_PIC = /^\/img\/updates\/cards\/[a-z0-9-]+\.(jpg|png)$/;
/* flashcards kept with an update: a topic, a question, the answer and
   where the answer comes from (owner, 17 Dec 2026, with In Transit's cards) */
function cardsOf(c) {
  if (!Array.isArray(c) || !c.length || c.length > 40) return null;
  const out = c.map((x) => ({
    t: clean(String((x && x.t) || ''), 40), q: clean(String((x && x.q) || ''), 160),
    a: clean(String((x && x.a) || ''), 400), s: clean(String((x && x.s) || ''), 120)
  }));
  return out.every((x) => x.q && x.a) ? out : null;
}
/* where the full piece can be read, shown in the site's own Instagram
   frame: a post's code (owner, 17 Dec 2026, with the post that carries
   Ambika Shukla's article: "piece isnt visible in the newsroom site") */
function postOf(p) {
  return p && p.kind === 'instagram' && /^[\w-]{5,40}$/.test(String(p.id || '')) ? { kind: 'instagram', id: String(p.id), label: clean(String(p.label || 'Read the full article'), 40) } : null;
}
/* a book kept with the site: its pages as pictures (media/books/<name>/)
   and its PDF (media/notices/), read in the site's own book viewer */
const BOOK_PAGE = /^\/media\/books\/[a-z0-9-]+\/page-\d{2,3}\.webp$/;
function bookOf(b) {
  if (!b || typeof b !== 'object' || !Array.isArray(b.pages) || !b.pages.length || b.pages.length > 200) return null;
  if (!b.pages.every((x) => BOOK_PAGE.test(String(x)))) return null;
  const pdf = /^media\/notices\/[a-z0-9-]+\.pdf$/.test(String(b.pdf || '')) ? b.pdf : '';
  const w = Math.round(+b.w) || 0, h = Math.round(+b.h) || 0;
  return { title: clean(String(b.title || ''), 80), pages: b.pages.slice(), pdf, w: w > 0 ? w : 420, h: h > 0 ? h : 594 };
}

/* Where "Read more" goes: a page of this site, or a web address. */
function readMore(raw) {
  const s = String(raw || '').trim();
  if (!s) return { ok: true, link: '' };
  const own = /^https?:\/\/(www\.)?peopleforanimalsindia\.org\/?/i;
  const local = s.replace(own, '').replace(/^\/+/, '');
  /* a document the site keeps, such as a Board's advisory (media/notices/) */
  if (/^media\/notices\/[a-z0-9-]+\.pdf$/.test(local)) return { ok: true, link: local };
  if (local !== s || /^[a-z0-9-]+\.html(#[\w-]+)?$/i.test(local)) {
    return /^([a-z0-9-]+\.html)?(#[\w-]+)?$/i.test(local) ? { ok: true, link: local || 'index.html' } : { ok: false, message: 'That page address is not right.' };
  }
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return { ok: false, message: 'A link must start with https://.' };
    return { ok: true, link: u.href.slice(0, 400) };
  } catch (_) { return { ok: false, message: 'That link is not a web address.' }; }
}

function check(body) {
  const b = body || {};
  const title = require('./her-name').herName(oneLine(b.title, MAX_TITLE));
  if (title.length < 4) return { ok: false, message: 'Give the update a title.' };
  const text = require('./her-name').herName(clean(b.body, MAX_BODY));
  const kind = KINDS.includes(b.kind) ? b.kind : 'news';
  const more = readMore(b.link);
  if (!more.ok) return more;
  const linkLabel = more.link ? oneLine(b.linkLabel, 40) : '';

  let media = null;
  const m = b.media || {};
  if (m.kind === 'file') {
    if (!isOurFile(m.url)) return { ok: false, message: 'Upload the film again.' };
    media = { kind: 'file', url: m.url, type: /^video\/(mp4|webm|quicktime)$/.test(m.type) ? m.type : 'video/mp4' };
  } else if (m.kind === 'mux') {
    if (!/^[A-Za-z0-9]{10,80}$/.test(String(m.id || ''))) return { ok: false, message: 'That recording is not right.' };
    media = { kind: 'mux', id: String(m.id) };
  } else if (m.link) {
    const r = readLink(m.link);
    if (!r || r.bad) return { ok: false, message: r && r.other ? 'Films can come from YouTube, Vimeo, Instagram or Facebook, or be uploaded.' : 'That film link could not be read.' };
    media = r.kind === 'instagram' ? { kind: 'instagram', id: r.id, reel: !!r.reel }
      : r.kind === 'facebook' ? { kind: 'facebook', url: r.url, reel: !!r.reel }
      : { kind: r.kind, id: r.id };
  }
  let photo = '';
  if (b.photo) {
    if (!isOurFile(b.photo) && !isSitePicture(b.photo)) return { ok: false, message: 'Upload the picture again.' };
    photo = b.photo;
  }
  const photoAlt = photo ? oneLine(b.photoAlt, 160) : '';
  const status = b.status === 'draft' ? 'draft' : 'published';
  /* A picture with every update put on the site (owner, 27 Nov 2026: "there
     cannot be any place where a photo is needed and it isnt there"): it is
     the update's photograph in the Newsroom, its picture in the bell at the
     top, and a film's cover. Only a YouTube film or a live show recording
     brings its own; a draft may wait for one. */
  const ownCover = media && (media.kind === 'youtube' || media.kind === 'mux');
  if (status === 'published' && !photo && !ownCover) return { ok: false, needsPicture: true, message: 'Add a picture before it goes on the site: it shows with the update on the home page and in the Newsroom.' };
  return {
    ok: true, title, body: text, kind, link: more.link, linkLabel, media, photo, photoAlt,
    pinned: !!b.pinned, status
  };
}

function newId(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex');
}

/* Updates that go on the site with a release, written once into the list
   the panel keeps, where they can be edited, hidden or taken off like any
   other. One that is already there, taken off included, is left as it is.
   Owner, 17 Dec 2026, with Ambika Shukla's newspaper piece on the draft
   lab animal rules and the Animal Welfare Board of India's winter
   advisory: "can you update in newsroom. and show notif in that bell
   icon". The words are this site's own summary; the picture of the piece
   is its headline, byline and illustration, not the whole page. */
const SEED = [
  /* Owner, 21 Dec 2026, with the founder's new interview: "need this under
     /founder ... and notify in the notification". The film is also first in
     the founder page's films; its cover here is the film's own, as with any
     YouTube update posted from the panel. */
  {
    id: '20261221-a0b203', kind: 'news', pinned: false, status: 'published',
    media: { kind: 'youtube', id: '3OBAXxOqodQ' },
    title: 'Smt. Maneka Sanjay Gandhi on Know Time: animal rights, stray dogs and climate change',
    body: 'Smt. Maneka Sanjay Gandhi talks about animal rights, veganism, stray dogs and climate change on Know Time, episode 203. Watch it here, or with her other interviews on the founder\'s page.',
    link: 'founder.html', linkLabel: 'More of her films',
    photo: '', photoAlt: '',
    publishedAt: '2026-12-20T22:48:00.000Z'
  },
  /* Owner, 17 Dec 2026, with the Board's letter on illegal transport and
     slaughter and a book made from it: "create a book and add it to
     notices. but let it be somewhere down. we dont want animals to be
     killed at all.. this is sad". Kept low in the list (low), under the
     others, whatever its date. */
  {
    id: '20261217-b00c51', kind: 'notice', pinned: false, status: 'published', media: null, low: true, rev: 2,
    title: 'Stop the illegal transport and slaughter of animals: Animal Welfare Board of India letter',
    body: 'Animals are being moved and killed illegally, and they suffer on the way. People for Animals wants no animal killed at all; until then, the Animal Welfare Board of India (AWBI) has asked officials at least to enforce the law that protects them on the road and at the gate.\n\n'
      + 'The Board has written to every state, police chief, animal husbandry department, state animal welfare board and municipal commissioner. It asks them to stop illegal transport and slaughter, especially around festivals; to allow transport certificates only from authorised animal husbandry officials and to insist on a vet\'s fitness certificate; to keep every slaughterhouse licensed and inspected; and to report back to the Board every month. Cruelty to any animal is a punishable offence under the Prevention of Cruelty to Animals Act, 1960.\n\n'
      + 'In Transit is a short book on the letter: what someone who sees a truck on the road can note down, what the certificates are for, and what happens after a report, with the Board\'s letter in English and Hindi at the end.',
    link: 'media/notices/awbi-illegal-transport-slaughter-2026.pdf', linkLabel: 'Read the Board\'s letter',
    photo: '/img/updates/in-transit-book-2026.webp',
    photoAlt: 'The book In Transit: its cover, a red tyre track on a road, and its first page, Where does the journey begin?',
    book: {
      title: 'In Transit', pdf: 'media/notices/in-transit-reading-guide.pdf', w: 420, h: 594,
      pages: Array.from({ length: 16 }, (_, i) => `/media/books/in-transit/page-${String(i + 1).padStart(2, '0')}.webp`)
    },
    /* "In Transit" flashcards (owner, 17 Dec 2026: "update. and ensure the
       styling is in line with the theme"): the owner's ten cards, every short
       form spelt out; a report goes through the site's own Report cruelty
       form, which records it and tells gandhim, never a bare email */
    cardsNote: 'An independent guide to the Animal Welfare Board of India letter AC-02003/2/2025-AWBI.',
    cards: [
      { t: 'Transport', q: 'Who can issue a Rule 96 transport certificate?', a: 'The Board names authorised Animal Husbandry Department officials at or above the rank of Assistant Director or SDO (Sub-Divisional Officer). A job title alone does not make someone authorised.', s: 'Transport of Animals Rules, Rule 96. Letter paragraphs 8 and 10(viii)' },
      { t: 'Towns and cities', q: 'Can slaughter take place anywhere in a town?', a: 'No. Within a municipal area, the Board says slaughter may take place only in a slaughterhouse recognised or licensed by the authority in charge.', s: 'Slaughter House Rules, Rule 3. Letter paragraph 6' },
      { t: 'Age', q: 'Can an animal under three months old be slaughtered?', a: 'No. Being under three months old is a reason on its own. Reaching three months does not make an animal fit.', s: 'Slaughter House Rules, Rule 3. Letter paragraph 6' },
      { t: 'Mothers', q: 'What if her young one is only two months old?', a: 'The mother is protected too. The Board says an animal with young under three months old must not be slaughtered.', s: 'Slaughter House Rules, Rule 3. Letter paragraph 6' },
      { t: 'Pregnancy', q: 'Can a vet\'s certificate overrule a pregnancy?', a: 'No. Pregnancy is a reason on its own why an animal must not be slaughtered.', s: 'Slaughter House Rules, Rule 3. Letter paragraph 6' },
      { t: 'Fitness', q: 'Are transport papers enough at the slaughterhouse?', a: 'No. A veterinary doctor must certify that each animal is fit. Transport papers are for something else.', s: 'Slaughter House Rules, Rule 3. Letter paragraphs 6 and 10(viii)' },
      { t: 'Where the rules begin', q: 'When do the slaughter rules start to apply?', a: 'Before the killing itself. The definition the Board quotes covers everything done to prepare an animal for slaughter for food.', s: 'Slaughter House Rules, Rule 2(b). Letter paragraph 6' },
      { t: 'Stunning', q: 'What does the Board say about stunning?', a: 'It asks the authorities to enforce stunning before slaughter, which the FSSAI (Food Safety and Standards Authority of India) rules make compulsory, and to report on it.', s: 'Letter paragraphs 3, 5, 10(iv) and 10(x)' },
      { t: 'Watching over', q: 'Who keeps watch over slaughterhouses in each state?', a: 'The State Slaughter House Monitoring Committee, chaired by the Secretary for Urban Development. The Board asks every state to make it work.', s: 'Letter paragraph 10(vi)' },
      { t: 'Reporting back', q: 'How often must the authorities report back?', a: 'An Action Taken Report at once, and then every month. That timetable is for the authorities; it sets no deadline for a reply to someone who complains.', s: 'Letter paragraph 10(x)' }
    ],
    publishedAt: '2026-12-17T10:10:00.000Z'
  },
  /* Owner, 17 Dec 2026, with the Board's advisory, its link and a card of
     its own: "add this also. make a short sharable card as well", then
     "use this poster instead" (PFA's green poster) and "awbi circular link
     should work": the button opens the Board's own copy, checked live. */
  {
    id: '20261217-a5b1c7', kind: 'notice', pinned: false, status: 'published', media: null,
    title: 'Be kind to all animals: Animal Welfare Board of India advisory',
    body: 'The Animal Welfare Board of India (AWBI) has asked everyone to treat all animals with kindness, care and responsibility. Compassion for living creatures is a fundamental duty of every citizen under Article 51A(g) of the Constitution, and the Prevention of Cruelty to Animals Act, 1960 protects animals from unnecessary pain and suffering.\n\n'
      + 'In short: never beat, kick, frighten, poison or abandon an animal; give food, clean water, shelter and a vet when needed, and protect animals in heat, cold, rain, floods and fires; keep fireworks, loud music and crowds from scaring animals at festivals, weddings and processions; move and house animals with enough space, air, water and rest; and report cruelty or neglect to the authorities or a recognised animal welfare organisation.\n\n'
      + 'The Board asks states, local bodies, schools and colleges, animal welfare organisations, gaushalas and companies to follow the Act and its rules, and to build compassion through awareness and community action.',
    link: 'https://www.awbi.gov.in/uploads/circular/179390332058Advisory%20on%20Humane%20and%20Compassionate%20Treatment%20of%20All%20Animals.pdf',
    linkLabel: 'Read the full AWBI circular',
    photo: '/img/updates/awbi-be-kind-forest-2026.webp',
    photoAlt: 'People for Animals poster: Be kind to all animals. Compassion is our duty. Give food, water and shelter. Keep animals safe from harm. Report cruelty or neglect.',
    card: '/img/updates/cards/awbi-be-kind-card.jpg',
    publishedAt: '2026-12-17T09:30:00.000Z'
  },
  {
    id: '20261217-0bed1a', kind: 'news', pinned: false, status: 'published', media: null,
    title: 'Ambika Shukla: removing protections for lab animals is a big mistake',
    rev: 3,
    /* the article itself, as PFA and Save Delhi NCR Dogs posted it together */
    post: { kind: 'instagram', id: 'Dg9l4YWTDEY', label: 'Read the full article' },
    body: 'Ambika Shukla of People for Animals says the draft lab animal rules would undo six decades of safeguards. Writing in a newspaper opinion piece, she calls the Laboratory Animals Rules, 2026 wrong for animals, for science and for the economy.\n\n'
      + 'Her concerns: animals from any source, streets, shelters and markets included, could be used; experiments could run outside sterile labs, even in a van; approval would pass from the national committee, the Committee for Control and Supervision of Experiments on Animals (CCSEA), to each institution\'s own ethics committee; surprise inspections would end; and anaesthesia for surgery would no longer be required.\n\n'
      + 'The public consultation drew wide objection by its 5 November deadline, she notes, after which feedback was sought only from medical colleges. Her ask is better research, not less: independent oversight, real inspections, penalties for violations, and investment in methods built on human biology, such as cell-based models, organoids and computer models.',
    link: 'lab-animal-rules.html', linkLabel: 'About the draft rules',
    photo: '/img/updates/lab-animals-op-ed-ambika-shukla.webp',
    photoAlt: 'Newspaper piece by Ambika Shukla, Removing Protections For Lab Animals Is A Big Mistake, with an illustration of dogs and monkeys in cages',
    publishedAt: '2026-12-17T07:30:00.000Z'
  },
  {
    id: '20261217-c01d26', kind: 'notice', pinned: false, status: 'published', media: null,
    title: 'Keep stray animals warm this winter: Animal Welfare Board of India advisory',
    rev: 2,
    body: 'The Animal Welfare Board of India (AWBI) asks every state and every citizen to protect stray animals from the cold this winter. The Board is the statutory body set up under the Prevention of Cruelty to Animals Act, 1960. Puppies, calves and old or sick animals are most at risk.\n\n'
      + 'What you can do: give dry bedding such as straw, jute sacks or old blankets, or a raised cot, and change it when it gets wet or dirty; make sure there is food and clean water; watch for shivering, weakness, stiffness, cold or pale paws and ears, slow breathing or collapse, and get a vet at once if you see them; and ask your neighbours to do the same.\n\n'
      + 'The Board reminds everyone that the Act makes it the duty of anyone in charge of an animal to prevent its suffering, and that compassion for living creatures is a fundamental duty under Article 51A(g) of the Constitution.',
    link: 'media/notices/awbi-winter-advisory-2026.pdf', linkLabel: 'Read the advisory',
    photo: '/img/updates/awbi-winter-advisory-2026.webp',
    photoAlt: 'The Animal Welfare Board of India\'s advisory on keeping stray animals safe and warm in winter',
    publishedAt: '2026-12-17T07:29:00.000Z'
  }
];
let seeded = false;
async function ensureSeed(db, force) {
  if (seeded || (!force && process.env.PFA_SEED_UPDATES === 'off')) return;
  for (const u of SEED) {
    const ref = db.collection(COLLECTION).doc(u.id);
    const d = await ref.get();
    if (d.exists) {
      /* a newer wording of one nobody has edited in the panel replaces the
         old; one edited or taken off there is left as it is */
      const had = d.data() || {};
      if (had.updatedBy === 'site' && had.status !== 'removed' && (had.seedRev || 1) < (u.rev || 1)) {
        await ref.set({ title: u.title, body: u.body, link: u.link, linkLabel: u.linkLabel, photo: u.photo, photoAlt: u.photoAlt, card: u.card || '', book: u.book || null, cards: u.cards || null, cardsNote: u.cardsNote || '', post: u.post || null, low: !!u.low, seedRev: u.rev || 1 }, { merge: true });
      }
      continue;
    }
    const doc = Object.assign({}, u, { photoPrint: '', hidden: false, createdAt: u.publishedAt, createdBy: 'site', updatedAt: u.publishedAt, updatedBy: 'site', seedRev: u.rev || 1 });
    delete doc.id; delete doc.rev;
    await ref.set(doc);
  }
  seeded = true;
}

async function all(db) {
  try { await ensureSeed(db); } catch (_) { /* the list is read as it is; tried again next time */ }
  const snap = await db.collection(COLLECTION).get();
  const out = [];
  snap.forEach((d) => { const v = d.data() || {}; if (v.status !== 'removed') out.push(Object.assign({ id: d.id }, v)); });
  /* pinned first; one kept low (owner, 17 Dec 2026: "let it be somewhere down") after the rest */
  return out.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (a.low ? 1 : 0) - (b.low ? 1 : 0) || String(b.publishedAt || b.createdAt || '').localeCompare(String(a.publishedAt || a.createdAt || '')));
}

/* The picture an update shows, as a key: its own upload by its bytes (or
   its address when those cannot be read), or a film's own cover. */
let printOf = (url) => require('./update-media').fingerprint(url);
function coverKey(media) {
  if (media && media.kind === 'youtube') return `youtube:${media.id}`;
  if (media && media.kind === 'mux') return `mux:${media.id}`;
  return '';
}

/* No two posts carry the same picture (owner, 29 Nov 2026: "cannot have
   same image for multiple posts whatsoever"). Checked against every update
   still on the panel's list, drafts included, so the second is stopped
   when it is written, not found later on the site. */
async function samePicture(db, id, c, photoPrint) {
  const mine = { photo: c.photo, print: photoPrint, cover: c.photo ? '' : coverKey(c.media) };
  if (!mine.photo && !mine.cover) return null;
  for (const u of await all(db)) {
    if (u.id === id) continue;
    const theirCover = u.photo ? '' : coverKey(u.media);
    const hit = (mine.photo && (u.photo === mine.photo || (mine.print && u.photoPrint === mine.print)))
      || (mine.cover && theirCover === mine.cover);
    if (hit) return u;
  }
  return null;
}

async function save(db, who, body, nowMs) {
  const c = check(body);
  if (!c.ok) return c;
  const editing = body && /^\d{8}-[a-f0-9]{6}$/.test(String(body.id || '')) ? String(body.id) : '';
  let photoPrint = '';
  if (c.photo) { try { photoPrint = await printOf(c.photo); } catch (_) { photoPrint = ''; } }
  const twin = await samePicture(db, editing, c, photoPrint);
  if (twin) {
    return { ok: false, samePicture: true, message: c.photo
      ? `That picture is already on "${twin.title}". Every update needs a picture of its own: choose another.`
      : `That film's picture is already on "${twin.title}". Every update needs a picture of its own: add a different picture.` };
  }
  const at = new Date(nowMs).toISOString();
  const id = body && /^\d{8}-[a-f0-9]{6}$/.test(String(body.id || '')) ? String(body.id) : '';
  const ref = db.collection(COLLECTION).doc(id || newId(nowMs));
  const before = id ? await ref.get() : null;
  if (id && (!before || !before.exists)) return { ok: false, message: 'That update is no longer there.' };
  const old = before ? before.data() || {} : {};
  const doc = {
    title: c.title, body: c.body, kind: c.kind, link: c.link, linkLabel: c.linkLabel,
    media: c.media, photo: c.photo, photoAlt: c.photoAlt, photoPrint, pinned: c.pinned, status: c.status,
    /* hidden stays hidden through an edit, until Show is pressed */
    hidden: !!old.hidden,
    updatedAt: at, updatedBy: who,
    createdAt: old.createdAt || at, createdBy: old.createdBy || who,
    /* the date shown is the day it first went out; editing a typo later
       does not make it news again */
    publishedAt: c.status === 'published' ? (old.publishedAt || at) : (old.publishedAt || ''),
    /* a share card stays with its update through an edit in the panel */
    card: CARD_PIC.test(String(old.card || '')) ? old.card : '',
    /* and so do its book and its place low in the list */
    book: bookOf(old.book), cards: cardsOf(old.cards), cardsNote: clean(String(old.cardsNote || ''), 200), post: postOf(old.post), low: !!old.low
  };
  if (c.pinned) {
    const others = await db.collection(COLLECTION).where('pinned', '==', true).get();
    const unpin = [];
    others.forEach((d) => { if (d.id !== ref.id) unpin.push(d.ref.set({ pinned: false }, { merge: true })); });
    await Promise.all(unpin);
  }
  await ref.set(doc);
  return { ok: true, id: ref.id, title: c.title, status: c.status };
}

/* Taken off the site. The record is kept (marked removed), like every
   other record in this project: nothing is deleted. */
async function remove(db, who, id, nowMs) {
  const ref = db.collection(COLLECTION).doc(String(id || ''));
  const d = await ref.get();
  if (!d.exists) return { ok: false, message: 'That update is no longer there.' };
  await ref.set({ status: 'removed', pinned: false, removedAt: new Date(nowMs).toISOString(), removedBy: who }, { merge: true });
  return { ok: true, id: ref.id, title: (d.data() || {}).title || '' };
}

/* Hidden from the site, or shown again, one update at a time (owner,
   10 Dec 2026: "ensure there is an option to hide the video in admin panel
   ... option to individually hide stuff"). Unlike Take off the site, the
   update stays on the panel's list as it is, ready to show again with one
   press. While hidden it is in no list a visitor's browser gets, so the
   Newsroom, the Latest box and the bell close up round it. */
async function setHidden(db, who, id, hidden, nowMs) {
  const ref = db.collection(COLLECTION).doc(String(id || ''));
  const d = await ref.get();
  const v = d.exists ? d.data() || {} : null;
  if (!v || v.status === 'removed') return { ok: false, message: 'That update is no longer there.' };
  const at = new Date(nowMs).toISOString();
  await ref.set(hidden ? { hidden: true, hiddenAt: at, hiddenBy: who } : { hidden: false, shownAt: at, shownBy: who }, { merge: true });
  return { ok: true, id: ref.id, title: v.title || '', hidden: !!hidden };
}

/* The day it went out, in India: a note posted at 1 am IST on the 26th is
   dated the 26th, not the 25th it still is in UTC. */
function istDay(iso) {
  const t = Date.parse(String(iso || ''));
  return Number.isFinite(t) ? new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10) : '';
}

/* What a visitor's browser gets: never who wrote it. */
const { herName } = require('./her-name');
/* A piece's short link (owner, 21 Dec 2026: "it gets shared as a short link
   to that particular piece"): peopleforanimalsindia.org/n/<six letters and
   numbers>, the same for a piece always, made from its id */
function shortOf(id) {
  const h = crypto.createHash('sha256').update(`pfa-update:${id}`).digest();
  let out = '';
  for (let i = 0; out.length < 6; i += 1) out += '23456789abcdefghjkmnpqrstuvwxyz'[h[i] % 31];
  return out;
}

function publicOf(u) {
  return {
    id: u.id, short: shortOf(u.id), title: herName(u.title), body: herName(u.body || ''), kind: u.kind || 'news', kindLabel: KIND_LABEL[u.kind] || 'News',
    date: istDay(u.publishedAt), link: u.link || '', linkLabel: u.linkLabel || '',
    media: u.media || null, photo: u.photo || (u.autoPhoto && u.autoPhoto.url) || '',
    photoAlt: herName(u.photo ? (u.photoAlt || '') : ((u.autoPhoto && u.autoPhoto.alt) || '')),
    photoCredit: !u.photo && u.autoPhoto ? u.autoPhoto.credit || '' : '', pinned: !!u.pinned,
    card: CARD_PIC.test(String(u.card || '')) ? u.card : '',
    book: bookOf(u.book), cards: cardsOf(u.cards), cardsNote: clean(String(u.cardsNote || ''), 200), post: postOf(u.post), low: !!u.low
  };
}

/* An update with no picture of its own and no film cover gets a real
   photograph from the web, once (lib/auto-picture.js; owner, 29 Nov 2026:
   "fetch relevant images from the internet/google. never have same images
   or black/blanks"). Never one another update already shows. */
let PICTURES = require('./auto-picture');
const needsPicture = (u) => !u.photo && !(u.autoPhoto && u.autoPhoto.url) && !(u.media && (u.media.kind === 'youtube' || u.media.kind === 'mux'));
async function fillPictures(db, list, nowMs) {
  if (!PICTURES.live()) return list;
  const taken = new Set();
  list.forEach((u) => { if (u.photo) taken.add(u.photo); if (u.autoPhoto && u.autoPhoto.url) { taken.add(u.autoPhoto.url); if (u.autoPhoto.page) taken.add(u.autoPhoto.page); } });
  for (const u of list) {
    if (!needsPicture(u)) continue;
    if (u.autoTriedAt && nowMs - Date.parse(u.autoTriedAt) < PICTURES.RETRY_MS) continue;
    let found = null;
    try { found = await PICTURES.pictureFor(u, taken, { timeoutMs: 4000 }); } catch (_) { found = null; }
    const at = new Date(nowMs).toISOString();
    try {
      await db.collection(COLLECTION).doc(u.id).set(found ? { autoPhoto: Object.assign({ at }, found) } : { autoTriedAt: at }, { merge: true });
    } catch (_) { /* shown this time, kept next time */ }
    if (found) { u.autoPhoto = found; taken.add(found.url); taken.add(found.page); } else u.autoTriedAt = at;
  }
  return list;
}

async function publicList(db, nowMs) {
  const list = (await all(db)).filter((u) => u.status === 'published' && !u.hidden).slice(0, MAX_PUBLIC);
  await fillPictures(db, list, nowMs || Date.now());
  return list.map(publicOf);
}

module.exports = { shortOf, postOf, cardsOf, bookOf, SEED, ensureSeed, _resetSeed() { seeded = false; }, isSitePicture, _setPictures(p) { PICTURES = p || require('./auto-picture'); }, fillPictures, _setFingerprint(fn) { printOf = fn || ((url) => require('./update-media').fingerprint(url)); }, istDay, COLLECTION, MAX_TITLE, MAX_BODY, KINDS, clean, readLink, readMore, isOurFile, check, all, save, remove, setHidden, publicList, publicOf };
