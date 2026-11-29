/* What a photograph says about itself: when and where it was taken, and
   with what (owner, 29 Nov 2026: "automatically extracting details from
   image timestamps, location stamps, and metadata where available").

   Read in the browser from the original file, before the picture is shrunk
   for sending (shrinking drops all of this).

     - EXIF (Exchangeable Image File Format, what a camera or phone writes
       into a JPEG, and into HEIC and many PNG and WebP files): the time it
       was taken (DateTimeOriginal, with its time zone where the phone gave
       one), its GPS (Global Positioning System) position, the camera, and
       any description a stamping app wrote (ImageDescription, UserComment).
     - XMP (Extensible Metadata Platform, text inside the file): position,
       time, city and description, which some GPS camera apps write.
     - The file's name: WhatsApp strips EXIF from every photo it sends, but
       names it IMG-20261129-WA0003.jpg, and most phones name theirs
       IMG_20261129_143205.jpg, so the day (and often the time) is still
       there.
     - Failing all of those, the file's own date, marked as the least sure.

   Text burned into the picture's pixels by a stamping app is not read:
   that needs reading the image itself. Such apps write the same position
   into EXIF as well, which is read.

   Works on the bytes alone (an ArrayBuffer), so the same code is tested in
   Node. window.PFAExif.read(file) -> Promise of the meta object. */
(function (root) {
  'use strict';

  var MAX = 512 * 1024; // the metadata sits near the start of the file

  function ascii(view, at, len) {
    var s = '';
    for (var i = 0; i < len && at + i < view.byteLength; i++) {
      var c = view.getUint8(at + i);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  }

  /* the TIFF structure inside EXIF: a header, then directories of tags */
  function tiff(view, base) {
    var order = view.getUint16(base);
    var le = order === 0x4949;
    if (!le && order !== 0x4D4D) return null;
    if (view.getUint16(base + 2, le) !== 42) return null;
    var size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
    function dir(off) {
      var out = {};
      if (off <= 0 || base + off + 2 > view.byteLength) return out;
      var n = view.getUint16(base + off, le);
      if (n > 500) return out;
      for (var i = 0; i < n; i++) {
        var e = base + off + 2 + i * 12;
        if (e + 12 > view.byteLength) break;
        var tag = view.getUint16(e, le), type = view.getUint16(e + 2, le), count = view.getUint32(e + 4, le);
        var bytes = (size[type] || 1) * count;
        var at = bytes > 4 ? base + view.getUint32(e + 8, le) : e + 8;
        if (at + Math.min(bytes, 8) > view.byteLength) continue;
        var v;
        try {
          if (type === 2) v = ascii(view, at, count);
          else if (type === 3) v = count === 1 ? view.getUint16(at, le) : null;
          else if (type === 4) v = count === 1 ? view.getUint32(at, le) : null;
          else if (type === 5 || type === 10) {
            v = [];
            for (var k = 0; k < count && k < 4; k++) {
              var num = type === 5 ? view.getUint32(at + k * 8, le) : view.getInt32(at + k * 8, le);
              var den = type === 5 ? view.getUint32(at + k * 8 + 4, le) : view.getInt32(at + k * 8 + 4, le);
              v.push(den ? num / den : 0);
            }
            if (count === 1) v = v[0];
          } else if (type === 1 || type === 7) {
            v = count <= 4 ? view.getUint8(at) : { at: at, len: count };
          }
        } catch (_) { v = null; }
        out[tag] = v;
      }
      return out;
    }
    var ifd0 = dir(view.getUint32(base + 4, le));
    var exif = ifd0[0x8769] ? dir(ifd0[0x8769]) : {};
    var gps = ifd0[0x8825] ? dir(ifd0[0x8825]) : {};
    return { ifd0: ifd0, exif: exif, gps: gps, view: view };
  }

  /* "2026:11:29 14:32:05" with "+05:30" into an ISO time */
  function when(stamp, offset) {
    var m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(stamp || ''));
    if (!m || m[1] === '0000') return '';
    var tz = /^[+-]\d{2}:\d{2}$/.test(String(offset || '')) ? offset : '+05:30'; // India, when the phone did not say
    var t = Date.parse(m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + m[6] + tz);
    return isFinite(t) ? new Date(t).toISOString() : '';
  }
  function degrees(v, ref) {
    if (!v || v.length < 3) return null;
    var d = v[0] + v[1] / 60 + v[2] / 3600;
    if (!isFinite(d) || d === 0) return null;
    return (ref === 'S' || ref === 'W' ? -d : d);
  }
  function comment(view, v) {
    if (!v || typeof v !== 'object') return '';
    var head = ascii(view, v.at, 8);
    return /^ASCII/.test(head) ? ascii(view, v.at + 8, Math.min(v.len - 8, 300)).trim() : '';
  }

  function fromExif(view) {
    /* "Exif\0\0" then the TIFF header, wherever it sits: a JPEG's APP1, a
       HEIC's Exif item, a PNG's eXIf chunk follows the same marker or none */
    var limit = Math.min(view.byteLength - 8, MAX);
    for (var i = 0; i < limit; i++) {
      if (view.getUint32(i) === 0x45786966 && view.getUint16(i + 4) === 0) {
        var t = tiff(view, i + 6);
        if (t) return t;
      }
      /* a PNG's eXIf chunk holds the TIFF header bare */
      if (view.getUint32(i) === 0x65584966) { var p = tiff(view, i + 4); if (p) return p; }
    }
    return null;
  }

  function fromXmp(view) {
    var limit = Math.min(view.byteLength, MAX);
    var text = '';
    for (var i = 0; i < limit; i++) {
      if (view.getUint8(i) === 0x3C && ascii(view, i, 9) === '<x:xmpmet') {
        var end = Math.min(limit, i + 60000);
        var s = '';
        for (var k = i; k < end; k++) s += String.fromCharCode(view.getUint8(k));
        text = s.split('</x:xmpmeta>')[0];
        break;
      }
    }
    if (!text) return null;
    function get(name) {
      var a = new RegExp(name + '="([^"]*)"').exec(text) || new RegExp('<' + name + '>([\\s\\S]*?)</' + name + '>').exec(text);
      return a ? a[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
    }
    function xmpDeg(s) {
      var m = /^(\d+),(\d+(?:\.\d+)?)([NSEW])$/.exec(String(s || '').trim());
      if (!m) return null;
      var d = Number(m[1]) + Number(m[2]) / 60;
      return m[3] === 'S' || m[3] === 'W' ? -d : d;
    }
    return {
      lat: xmpDeg(get('exif:GPSLatitude')), lng: xmpDeg(get('exif:GPSLongitude')),
      takenAt: (function () { var t = Date.parse(get('exif:DateTimeOriginal') || get('xmp:CreateDate') || get('photoshop:DateCreated')); return isFinite(t) ? new Date(t).toISOString() : ''; })(),
      description: get('dc:description') || get('photoshop:Headline'),
      city: get('photoshop:City'), state: get('photoshop:State')
    };
  }

  /* IMG_20261129_143205, IMG-20261129-WA0003, PXL_20261129_090512345,
     20261129_143205, Screenshot_2026-11-29-14-32-05 */
  function fromName(name) {
    var n = String(name || '');
    var m = /(20\d{2})[-_]?(\d{2})[-_]?(\d{2})[-_ ]?(?:(\d{2})[-_.]?(\d{2})[-_.]?(\d{2}))?/.exec(n);
    if (!m) return null;
    var mo = Number(m[2]), d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    var hasTime = m[4] != null && Number(m[4]) < 24 && Number(m[5]) < 60 && !/-WA\d/i.test(n);
    var iso = m[1] + '-' + m[2] + '-' + m[3] + 'T' + (hasTime ? m[4] + ':' + m[5] + ':' + (m[6] || '00') : '12:00:00') + '+05:30';
    var t = Date.parse(iso);
    return isFinite(t) ? { takenAt: new Date(t).toISOString(), timeKnown: hasTime } : null;
  }

  function fromBytes(buffer, name, lastModified) {
    var view = new DataView(buffer);
    var meta = { takenAt: '', source: 'none', lat: null, lng: null, altitude: null, make: '', model: '', description: '', city: '', state: '', timeKnown: false, originalName: String(name || '').slice(0, 120) };
    var t = null;
    try { t = fromExif(view); } catch (_) { t = null; }
    if (t) {
      var x = t.exif, g = t.gps, z = t.ifd0;
      meta.takenAt = when(x[0x9003] || x[0x9004] || z[0x0132], x[0x9011] || x[0x9010]);
      if (meta.takenAt) { meta.source = 'exif'; meta.timeKnown = true; }
      var lat = degrees(g[2], g[1]), lng = degrees(g[4], g[3]);
      if (lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) { meta.lat = Math.round(lat * 1e6) / 1e6; meta.lng = Math.round(lng * 1e6) / 1e6; }
      if (typeof g[6] === 'number' && isFinite(g[6])) meta.altitude = Math.round(g[5] === 1 ? -g[6] : g[6]);
      meta.make = String(z[0x010F] || '').trim().slice(0, 40);
      meta.model = String(z[0x0110] || '').trim().slice(0, 60);
      meta.description = String(z[0x010E] || '').trim() || comment(t.view, x[0x9286]);
      if (!meta.takenAt && g[0x1D]) { meta.takenAt = when(String(g[0x1D]) + ' 12:00:00', '+00:00'); if (meta.takenAt) meta.source = 'exif'; }
    }
    var xm = null;
    try { xm = fromXmp(view); } catch (_) { xm = null; }
    if (xm) {
      if (meta.lat == null && xm.lat != null && xm.lng != null) { meta.lat = xm.lat; meta.lng = xm.lng; }
      if (!meta.takenAt && xm.takenAt) { meta.takenAt = xm.takenAt; meta.source = 'xmp'; meta.timeKnown = true; }
      if (!meta.description && xm.description) meta.description = xm.description;
      meta.city = xm.city || ''; meta.state = xm.state || '';
    }
    if (!meta.takenAt) {
      var f = fromName(name);
      if (f) { meta.takenAt = f.takenAt; meta.source = 'filename'; meta.timeKnown = f.timeKnown; }
    }
    if (!meta.takenAt && lastModified) { meta.takenAt = new Date(lastModified).toISOString(); meta.source = 'file'; meta.timeKnown = true; }
    meta.description = meta.description.replace(/\s+/g, ' ').slice(0, 300);
    return meta;
  }

  function read(file) {
    return new Promise(function (resolve) {
      var r = new FileReader();
      r.onload = function () { try { resolve(fromBytes(r.result, file.name, file.lastModified)); } catch (_) { resolve(fromBytes(new ArrayBuffer(8), file.name, file.lastModified)); } };
      r.onerror = function () { resolve(fromBytes(new ArrayBuffer(8), file.name, file.lastModified)); };
      r.readAsArrayBuffer(file.slice(0, MAX));
    });
  }

  var api = { read: read, fromBytes: fromBytes, fromName: fromName };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PFAExif = api;
})(typeof window !== 'undefined' ? window : this);
