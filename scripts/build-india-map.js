#!/usr/bin/env node
'use strict';

/* Builds assets/india-map-shapes.js: India's districts and states as SVG
   paths, for the panel's Member map (owner, 23 Dec 2026: "can you build a
   member map. that gives a count of members. and by state and dist if
   possible.. you built it for rapid-response.in").

     node scripts/build-india-map.js dists11.geojson states.geojson

   The shapes are DataMeet India community's (github.com/datameet/maps,
   website/docs/data/geojson/dists11.geojson and states.geojson), shared
   under CC BY 4.0, which the map credits under itself. They show India's
   whole territory as the Survey of India does. Districts are as in the
   2011 census; the map places members by their PIN code's position, so a
   district made since is counted inside the 2011 shape it was carved from,
   while the lists name the district as the member gave it.

   Projected once here (an equal-scale view centred on India), simplified
   and rounded to a tenth of a unit, so the browser draws plain paths with
   no map library and no tiles from anywhere else. Run again only to change
   the shapes; the file it writes is kept in the repository. */

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'assets', 'india-map-shapes.js');
const LON0 = 68.0;
const LAT_TOP = 37.2;
const COS = Math.cos(22 * Math.PI / 180);
const W = 1000;
const K = W / ((97.5 - LON0) * COS);
const H = Math.ceil((LAT_TOP - 6.6) * K);

const project = ([lon, lat]) => [(lon - LON0) * COS * K, (LAT_TOP - lat) * K];

/* Douglas-Peucker on one ring. A ring starts and ends on the same point,
   so it is cut in two at the point farthest from its start and each half
   simplified, or the whole ring would collapse to its first point. */
function simplify(points, tol) {
  if (points.length > 4) {
    const [x0, y0] = points[0];
    let far = 0; let at = 0;
    points.forEach(([x, y], i) => { const d = Math.hypot(x - x0, y - y0); if (d > far) { far = d; at = i; } });
    if (at > 0 && at < points.length - 1) return line(points.slice(0, at + 1), tol).concat(line(points.slice(at), tol).slice(1));
  }
  return line(points, tol);
}

function line(points, tol) {
  if (points.length <= 4) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1; keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = points[a]; const [bx, by] = points[b];
    const dx = bx - ax; const dy = by - ay; const len = Math.hypot(dx, dy) || 1e-9;
    let far = -1; let at = -1;
    for (let i = a + 1; i < b; i += 1) {
      const d = Math.abs(dy * points[i][0] - dx * points[i][1] + bx * ay - by * ax) / len;
      if (d > far) { far = d; at = i; }
    }
    if (far > tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

function area(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) s += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(s / 2);
}

const r1 = (n) => Math.round(n * 10) / 10;

function pathOf(geometry, tol, minArea) {
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  const rings = [];
  polys.forEach((poly) => poly.forEach((ring) => rings.push(ring.map(project))));
  const big = Math.max(0, ...rings.map(area));
  const out = [];
  rings.forEach((ring) => {
    const a = area(ring);
    if (a < minArea && a < big) return;
    let s = simplify(ring, tol);
    if (s.length < 4) s = ring.length >= 4 ? [ring[0], ring[Math.floor(ring.length / 3)], ring[Math.floor(2 * ring.length / 3)], ring[0]] : ring;
    let prev = null; let d = '';
    s.forEach((p, i) => {
      const x = r1(p[0]); const y = r1(p[1]);
      if (prev && prev[0] === x && prev[1] === y) return;
      d += i === 0 ? `M${x} ${y}` : `L${x} ${y}`;
      prev = [x, y];
    });
    if (d) out.push(`${d}Z`);
  });
  return out.join('').replace(/L/g, ' ').replace(/ (?=-)/g, '');
}

function bboxOf(geometry) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  const walk = (c) => { if (typeof c[0] === 'number') { const [x, y] = project(c); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } else c.forEach(walk); };
  walk(geometry.coordinates);
  return [r1(x0), r1(y0), r1(x1), r1(y1)];
}

function main(distFile, stateFile) {
  const dists = JSON.parse(fs.readFileSync(distFile, 'utf8')).features;
  const states = JSON.parse(fs.readFileSync(stateFile, 'utf8')).features;
  const districts = dists.map((f) => ({
    n: String(f.properties.DISTRICT || f.properties.district || '').trim(),
    s: String(f.properties.ST_NM || f.properties.st_nm || '').trim(),
    b: bboxOf(f.geometry),
    d: pathOf(f.geometry, 1.6, 0.6)
  })).filter((x) => x.d);
  const st = states.map((f) => ({ n: String(f.properties.ST_NM || '').trim(), d: pathOf(f.geometry, 1.2, 0.4) })).filter((x) => x.d);
  const body = `/* India's districts (2011 census) and states as SVG paths, for the panel's
   Member map. Made by scripts/build-india-map.js from DataMeet India
   community's maps (github.com/datameet/maps), CC BY 4.0. Do not edit by
   hand. */
window.PFAIndiaMap = ${JSON.stringify({ w: W, h: H, lon0: LON0, latTop: LAT_TOP, cos: Number(COS.toFixed(6)), k: Number(K.toFixed(6)), credit: 'District and state boundaries: DataMeet India community (datameet.org), CC BY 4.0', districts, states: st })};
`;
  fs.writeFileSync(OUT, body);
  console.log(`assets/india-map-shapes.js: ${districts.length} districts, ${st.length} states, ${(body.length / 1024).toFixed(0)} KB`);
}

if (require.main === module) {
  const [a, b] = process.argv.slice(2);
  if (!a || !b) { console.error('Usage: node scripts/build-india-map.js dists11.geojson states.geojson'); process.exit(1); }
  main(a, b);
}

module.exports = { project, simplify, W, H, K, LON0, LAT_TOP, COS };
