/* A Facebook film on the site plays with its sound (owner, 29 Nov 2026:
   "why is this video not playing. you cant break old things. ... do proper
   regression test before each build"; 30 Nov 2026: "the video should be
   playing with audio on when opened.. it was working earlier").

   This runs the real assets/updates.js in a page, with a stand-in for
   Facebook's player that behaves as Facebook's did in Chrome on the live
   site on 30 Nov 2026 (checked with real presses, autoplay allowed to its
   frame and not):

     - asked by the page to play aloud, before it has ever been heard:
       nothing happens;
     - asked to play without sound: it plays silently;
     - asked to turn its sound on while playing silently: it stops;
     - pressed on its own play button: it plays, aloud if its sound is on;
     - once heard, asked by the page to play again: it plays, aloud.

   Every way in is pressed (a card in the Newsroom, the bell's and the Latest
   box's film window). The film must open on Facebook's own play button with
   its sound already on, never be muted by the page, play aloud from that one
   press, and come back aloud from the site's cover after a pause or the end.
   If Facebook does not answer, nothing may be left covering its player. */

'use strict';

/* A Facebook film on the site plays when pressed (owner, 29 Nov 2026: "why
   is this video not playing. you cant break old things. ... do proper
   regression test before each build").

   v1.659 laid the site's own cover over Facebook's player and asked it, on
   a press, to play with its sound on. Facebook refuses that unless the press
   lands on its own button, so the film never started and the cover stayed.
   The earlier checks read the code's wording and passed. This one runs the
   real assets/updates.js in a page, with a stand-in for Facebook's player
   that behaves as Facebook's did in Chrome on the live site that day:

     - asked to play with its sound on, by the page, before it has ever been
       heard: nothing happens;
     - asked to play without sound: it plays, and says so (startedPlaying);
     - asked to turn its sound on while playing: it stops (paused);
     - once heard, asked to play again: it plays, with its sound.

   Every way in is pressed (a card in the Newsroom, the Latest box, the bell's
   film window), and the film must be playing with the cover gone. If
   Facebook's player never answers, the cover must still lift, so Facebook's
   own play button can be pressed. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'assets/updates.js'), 'utf8');
const REEL = { id: 'u1', title: "NCT'S Animal Welfare Order", kind: 'notice', kindLabel: 'Notice', date: '2026-11-26', body: 'Smt. Maneka Sanjay Gandhi on the order.', photo: '', media: { kind: 'facebook', url: 'https://www.facebook.com/reel/1785602909217866', reel: true } };

/* page: the Newsroom's feed; fb: 'real' (as observed), 'silent' (never ready) */
function page(fb) {
  const players = [];
  const dom = new JSDOM('<!doctype html><html><head></head><body><div data-updates="feed"></div><div data-updates="latest" hidden></div></body></html>', {
    url: 'https://peopleforanimalsindia.org/newsroom.html', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const w = dom.window;
  /* time runs fifty times fast, so the waits in the code take a moment here */
  const real = w.setTimeout.bind(w);
  w.setTimeout = (fn, ms) => real(fn, Math.max(0, (ms || 0) / 50));
  w.fetch = async () => ({ ok: true, json: async () => ({ updates: [REEL] }) });
  w.MutationObserver = undefined; /* the frame's attributes are Facebook's business here */
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  /* Facebook's script arrives when the page asks for it */
  const add = w.document.head.appendChild.bind(w.document.head);
  w.document.head.appendChild = (el) => {
    if (el.tagName === 'SCRIPT' && /connect\.facebook\.net/.test(el.src)) {
      if (fb === 'silent') return el; /* never loads, never errors */
      real(() => {
        const subs = [];
        w.FB = {
          init() {},
          Event: { subscribe(name, fn) { if (name === 'xfbml.ready') subs.push(fn); } },
          XFBML: {
            parse(root) {
              root.querySelectorAll('.fb-video').forEach((v) => {
                const frame = w.document.createElement('iframe');
                v.appendChild(frame);
                const on = {};
                const p = {
                  muted: false, playing: false, heard: false, calls: [],
                  fire(ev) { (on[ev] || []).forEach((f) => f()); },
                  subscribe(ev, f) { (on[ev] = on[ev] || []).push(f); return { release() {} }; },
                  play() { p.calls.push('play'); if (p.playing) return; if (p.muted || p.heard) { p.playing = true; if (!p.muted) p.heard = true; real(() => p.fire('startedPlaying'), 5); } },
                  own() { if (p.playing) return; p.playing = true; if (!p.muted) p.heard = true; real(() => p.fire('startedPlaying'), 5); },
                  pause() { p.calls.push('pause'); if (p.playing) { p.playing = false; real(() => p.fire('paused'), 5); } },
                  mute() { p.calls.push('mute'); p.muted = true; },
                  unmute() { p.calls.push('unmute'); p.muted = false; if (p.playing && !p.heard) { p.playing = false; real(() => p.fire('paused'), 5); } },
                  setVolume() {}, seek() {}, isMuted() { return p.muted; }
                };
                players.push(p);
                real(() => subs.forEach((f) => f({ type: 'video', id: v.id, instance: p })), 10);
              });
            }
          }
        };
        if (w.fbAsyncInit) w.fbAsyncInit();
      }, 10);
      return el;
    }
    return add(el);
  };
  w.eval(SRC);
  return { w, players };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const press = (w, el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));

function aloud(p) { assert.equal(p.playing, true, `playing (asked: ${p.calls.join(', ')})`); assert.equal(p.muted, false, 'with its sound'); }

test('a Facebook film in a Newsroom card opens on Facebook\'s own play button, sound on, and one press plays it aloud', async () => {
  const { w, players } = page('real');
  await wait(60);
  const card = w.document.querySelector('[data-fbplay]');
  assert.ok(card, 'the reel is drawn with its picture');
  press(w, card.querySelector('.upd-fbcover'));
  await wait(400);
  assert.equal(players.length, 1, 'Facebook\'s player is made');
  const p = players[0];
  const cover = card.querySelector('.upd-fbcover');
  assert.equal(cover.hidden, true, 'nothing over Facebook\'s own play button');
  assert.ok(p.calls.includes('unmute'), 'its sound is on before it starts');
  assert.ok(!p.calls.includes('mute'), 'never muted by the page');
  assert.equal(p.playing, false, 'not started silently behind anyone\'s back');
  p.own();
  await wait(60);
  aloud(p);
  /* paused with Facebook's own button: the cover comes back over "More in Video", and a press plays it on, aloud */
  p.pause();
  await wait(60);
  assert.equal(cover.hidden, false, 'paused: the cover is back');
  press(w, cover);
  await wait(200);
  aloud(p);
  assert.equal(cover.hidden, true);
  assert.ok(!p.calls.includes('mute'), 'never muted by the page');
});

test('a film that has ended plays again from the cover, aloud', async () => {
  const { w, players } = page('real');
  await wait(60);
  const card = w.document.querySelector('[data-fbplay]');
  press(w, card.querySelector('.upd-fbcover'));
  await wait(300);
  const p = players[0];
  p.own();
  await wait(60);
  p.playing = false; p.fire('finishedPlaying');
  await wait(60);
  const cover = card.querySelector('.upd-fbcover');
  assert.equal(cover.hidden, false);
  assert.match(cover.textContent, /Watch again/);
  press(w, cover);
  await wait(200);
  aloud(p);
  assert.equal(cover.hidden, true);
});

test('if Facebook will not start it from the cover, the cover lifts so its own button can be pressed', async () => {
  const { w, players } = page('real');
  await wait(60);
  const card = w.document.querySelector('[data-fbplay]');
  press(w, card.querySelector('.upd-fbcover'));
  await wait(300);
  const p = players[0];
  p.own();
  await wait(60);
  p.heard = false; p.pause();
  await wait(60);
  const cover = card.querySelector('.upd-fbcover');
  assert.equal(cover.hidden, false);
  press(w, cover);
  await wait(200);
  assert.equal(cover.hidden, true, 'never left covered');
  assert.ok(!p.calls.includes('mute'), 'not started silently instead');
});

test('if Facebook\'s script never answers, nothing is left covering the film', async () => {
  const { w } = page('silent');
  await wait(60);
  const card = w.document.querySelector('[data-fbplay]');
  press(w, card.querySelector('.upd-fbcover'));
  await wait(400);
  assert.equal(card.querySelector('.upd-fbcover').hidden, true, 'never left covered');
  const f = card.querySelector('iframe');
  assert.ok(f, 'Facebook\'s plain player is there');
  assert.match(f.src, /autoplay=0&mute=0/, 'which starts aloud on its own button, not silently by itself');
});

test('the bell\'s and the Latest box\'s film window opens on Facebook\'s own play button, sound on, and plays aloud', async () => {
  const { w, players } = page('real');
  await wait(60);
  w.PFA_UPDATES.play('u1');
  await wait(400);
  const win = w.document.querySelector('.upd-ig');
  assert.ok(win && !win.hidden, 'the film window is open');
  assert.equal(players.length, 1);
  const p = players[0];
  assert.equal(win.querySelector('.upd-fbcover').hidden, true, 'nothing over Facebook\'s own play button');
  assert.ok(p.calls.includes('unmute') && !p.calls.includes('mute'), 'sound on, never muted');
  p.own();
  await wait(60);
  aloud(p);
});
