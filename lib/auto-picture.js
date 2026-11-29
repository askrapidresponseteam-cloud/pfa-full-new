'use strict';

/* A real photograph for an update that came without one (owner, 29 Nov
   2026: "fetch relevant images from the internet/google. never have same
   images or black/blanks").

   The panel has asked for a picture with every update since 27 Nov 2026;
   this is for the ones before that, and for a film whose platform gives no
   cover (Facebook, Instagram, Vimeo). The server looks one up on Wikimedia
   Commons, the free media library behind Wikipedia: every file there may be
   shown on another site under its licence, which the card names along with
   the photographer. The search is for the animal the update is about, in
   India, found in its title and words ("dog", "calf", "kite", "turtle"),
   and a street dog when it names none. A photograph another update already
   shows is passed over for the next, so no two posts carry the same one.

   Found once and kept on the update (autoPhoto), so a visitor never waits
   for it twice; a search that fails is tried again an hour later. Nothing
   here runs in tests or on a laptop: only on the deployed server. */

const UA = 'PeopleForAnimalsIndia/1.0 (https://peopleforanimalsindia.org; info@peopleforanimalsindia.org)';
const API = 'https://commons.wikimedia.org/w/api.php';
const RETRY_MS = 60 * 60 * 1000;

/* the animal an update is about, and what to look for */
const TOPICS = [
  [/\b(pupp(y|ies)|pups?|dogs?|canines?|strays?|community dogs?|indie)\b/i, 'Indian pariah dog'],
  [/\b(calf|calves|cows?|bulls?|cattle|gau|bovine)\b/i, 'cow street India'],
  [/\b(kittens?|cats?|feline)\b/i, 'cat India street'],
  [/\b(donkeys?)\b/i, 'donkey India'],
  [/\b(horses?|ponies|pony|tonga)\b/i, 'horse India'],
  [/\b(camels?)\b/i, 'camel India'],
  [/\b(elephants?)\b/i, 'Indian elephant'],
  [/\b(monkeys?|macaques?|langurs?)\b/i, 'rhesus macaque India'],
  [/\b(snakes?|cobras?|pythons?|vipers?)\b/i, 'Indian cobra'],
  [/\b(turtles?|tortoises?)\b/i, 'Indian roofed turtle'],
  [/\b(kites?|eagles?|vultures?|owls?|birds?|pigeons?|parrots?|crows?|peacocks?|sparrows?)\b/i, 'black kite bird India'],
  [/\b(goats?|sheep)\b/i, 'goat India'],
  [/\b(buffal(o|oes))\b/i, 'water buffalo India'],
  [/\b(pigs?|piglets?|sows?)\b/i, 'pig India'],
  [/\b(leopards?|tigers?|bears?|deer|wildlife)\b/i, 'Indian wildlife'],
  [/\b(fish|fisheries)\b/i, 'Indian fish market'],
  [/\b(veterinar(y|ian)|vets?|clinic|hospital|treatment)\b/i, 'veterinarian dog India']
];
const FALLBACK = 'Indian pariah dog';
const NOT_A_PHOTO = /\b(map|logo|flag|coat of arms|seal|emblem|signature|diagram|chart|graph|stamp|poster|svg|text|document|letter|page|screenshot|banner|icon|drawing|illustration|painting|sketch|plate|skull|skeleton|specimen|museum|taxiderm)/i;

function queryFor(u) {
  const words = `${u.title || ''} ${u.body || ''}`;
  for (const [re, q] of TOPICS) if (re.test(words)) return q;
  return FALLBACK;
}

function plain(html) {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&[a-z]+;/g, ' ')
    .replace(/[‒-―−]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120);
}

let fetchImpl = (...a) => fetch(...a);

/* Commons' answer to a search, as photographs: the best first */
async function search(q, timeoutMs) {
  const params = new URLSearchParams({
    action: 'query', format: 'json', generator: 'search', gsrnamespace: '6', gsrsearch: `${q} filetype:bitmap`,
    gsrlimit: '30', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '1200', origin: '*'
  });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs || 5000);
  try {
    const r = await fetchImpl(`${API}?${params}`, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA }, signal: ctl.signal });
    if (!r.ok) return [];
    const d = await r.json();
    const pages = Object.values((d && d.query && d.query.pages) || {});
    return pages
      .map((p) => {
        const ii = (p.imageinfo || [])[0] || {};
        const m = ii.extmetadata || {};
        return {
          rank: Number(p.index) || 999, title: String(p.title || ''), url: String(ii.thumburl || ii.url || ''), page: String(ii.descriptionurl || ''),
          mime: String(ii.mime || ''), width: Number(ii.width) || 0, height: Number(ii.height) || 0,
          artist: plain(m.Artist && m.Artist.value), license: plain(m.LicenseShortName && m.LicenseShortName.value),
          about: plain(m.ImageDescription && m.ImageDescription.value)
        };
      })
      .filter((x) => /^https:\/\/upload\.wikimedia\.org\//.test(x.url) && /^image\/(jpeg|png|webp)$/.test(x.mime)
        && x.width >= 800 && x.height >= 500 && x.width / x.height <= 2.2 && x.width / x.height >= 0.6
        && !NOT_A_PHOTO.test(x.title.replace(/[_.-]+/g, ' ')) && x.license && !/non-free|fair use/i.test(x.license))
      .sort((a, b) => a.rank - b.rank);
  } catch (_) {
    return [];
  } finally { clearTimeout(timer); }
}

/* A photograph for this update that no other update shows, or null. */
async function pictureFor(u, taken, opts) {
  const used = new Set([...(taken || [])].map((x) => String(x).toLowerCase()));
  for (const q of [queryFor(u), FALLBACK]) {
    const found = await search(q, opts && opts.timeoutMs);
    const hit = found.find((x) => !used.has(x.url.toLowerCase()) && !used.has(x.page.toLowerCase()));
    if (hit) {
      return {
        url: hit.url, page: hit.page, query: q,
        alt: hit.about || hit.title.replace(/^File:/, '').replace(/\.[a-z]+$/i, '').replace(/[_-]+/g, ' ').slice(0, 120),
        credit: `Photo: ${hit.artist || 'Wikimedia Commons'}${hit.license ? `, ${hit.license}` : ''}, via Wikimedia Commons`
      };
    }
  }
  return null;
}

/* Only where the site is deployed: never in tests, never on a laptop. */
function live() {
  return Boolean(process.env.K_SERVICE || process.env.FUNCTION_TARGET || process.env.VERCEL) && process.env.PFA_AUTO_PICTURES !== 'off';
}

module.exports = { pictureFor, queryFor, search, live, RETRY_MS, TOPICS, _setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); } };
