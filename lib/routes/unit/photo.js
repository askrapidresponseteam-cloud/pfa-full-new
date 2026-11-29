'use strict';

/* GET /api/unit/photo?id=PH-...   one of the unit's photographs, to someone
   in that unit (or PFA headquarters, looking in). Never public: the bytes
   are in the private bucket, and only this route reads them. */

const { getDb } = require('../../firebase');
const UNITS = require('../../unit-portal');
const { requireUnit } = require('../../unit-auth');

function createHandler(deps) {
  const d = deps || {};
  const db0 = d.getDb || getDb;
  return async function handler(request, response) {
    if (request.method !== 'GET') { response.statusCode = 405; response.setHeader('Allow', 'GET'); return response.end(); }
    let db;
    try { db = db0(); } catch (_) { response.statusCode = 503; return response.end(); }
    const who = await requireUnit(request, response, 'read', db);
    if (!who) return undefined;
    let id = '';
    try { id = (request.query && request.query.id) || new URL(request.url, 'http://x').searchParams.get('id') || ''; } catch (_) { id = ''; }
    if (!/^PH-[A-Z0-9]{3}-\d{4}-\d{5}$/.test(id)) { response.statusCode = 400; return response.end(); }
    const p = await UNITS.photoBytes(db, who.unit.slug, id);
    if (!p) { response.statusCode = 404; return response.end(); }
    response.statusCode = 200;
    response.setHeader('Content-Type', p.type);
    response.setHeader('Cache-Control', 'private, max-age=86400');
    response.setHeader('Content-Disposition', `inline; filename="${id}.${p.type === 'image/png' ? 'png' : p.type === 'image/webp' ? 'webp' : 'jpg'}"`);
    return response.end(p.bytes);
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
