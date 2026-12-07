// ooxml.js: writes real Word (.docx) and Excel (.xlsx) files in the browser, for the Books tab of index.html. Nothing leaves the phone: the file is built here and handed to the browser as a download.
// WHY A FILE OF ITS OWN: the app had no library for Office files. This is a small writer, loaded like sheet.js (soft file: if it is missing the app still starts and the Download menu says so).
// WHAT IT NEEDS: sheet.js (for the numbers, dates and formula results of a sheet) and, for a Word file, a browser (DOMParser reads the document's HTML).
// ZIP: an Office file is a zip of XML parts. This writes the "stored" kind (no compression): every Office program opens it, the files here are small, and the code stays short.
//
// Ooxml.docx({html, page:{size:'A4'|'A5', orient:'portrait'|'landscape'}, letter:{name, loc, address, phone, accent, logo} | null, footer, title, author}) -> Promise of Uint8Array
//     html is the document's HTML AFTER the app's own cleaner (only the tags and styles the Word editor can make). Paragraphs, headings, bold / italic / underline / strike / sub / super, font, size, colour,
//     highlight, alignment, indents, lists (bullets, numbers, nested), links, tables (borders, shading, column and row spans), pictures, page breaks, rules. The letterhead is the first-page header; the footer
//     has the page number. Anything else the editor cannot make is ignored.
// Ooxml.xlsx({name, grid, fmt, title, author}) -> Uint8Array
//     grid is what the sheet HOLDS (formulas as typed); fmt is its gridFmt. Formulas are written as real formulas WITH their worked-out result stored beside them (so a viewer that does not recalculate shows the
//     right figures); numbers are numbers; dates (yyyy-mm-dd) are real dates; Kwacha / Number / Percent / Date formats, bold, alignment, fill, borders, column widths and the frozen row are kept.
// Ooxml.fileName(name, ext) -> a safe file name with the right extension (an old ".docx" or ".csv" on the saved name is dropped first).
// Ooxml.save(bytes, fileName, mime) hands the file to the browser as a download.
var Ooxml = (function(){
  'use strict';
  var MIME = {docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
  var enc = (typeof TextEncoder !== 'undefined') ? new TextEncoder() : null;
  function utf8(s){
    if(enc) return enc.encode(s);
    var u = unescape(encodeURIComponent(s)), a = new Uint8Array(u.length); for(var i = 0; i < u.length; i++) a[i] = u.charCodeAt(i); return a;
  }
  function x(s){   // text into XML: the characters XML cannot hold are dropped, the five that mean something are escaped
    return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ================= zip =================
  var CRC = null;
  function crc32(u8){
    if(!CRC){ CRC = new Uint32Array(256); for(var n = 0; n < 256; n++){ var c = n; for(var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); CRC[n] = c >>> 0; } }
    var crc = 0xFFFFFFFF; for(var i = 0; i < u8.length; i++) crc = CRC[(crc ^ u8[i]) & 255] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function zip(files){   // [{name, data: string | Uint8Array}] -> Uint8Array
    var chunks = [], central = [], offset = 0, d = new Date();
    var dt = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF, tm = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF;
    files.forEach(function(f){
      var name = utf8(f.name), data = (typeof f.data === 'string') ? utf8(f.data) : f.data, crc = crc32(data);
      var lh = new Uint8Array(30 + name.length), v = new DataView(lh.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true); v.setUint16(10, tm, true); v.setUint16(12, dt, true);
      v.setUint32(14, crc, true); v.setUint32(18, data.length, true); v.setUint32(22, data.length, true); v.setUint16(26, name.length, true); v.setUint16(28, 0, true); lh.set(name, 30);
      chunks.push(lh, data);
      var ch = new Uint8Array(46 + name.length), w = new DataView(ch.buffer);
      w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(8, 0x0800, true); w.setUint16(10, 0, true); w.setUint16(12, tm, true); w.setUint16(14, dt, true);
      w.setUint32(16, crc, true); w.setUint32(20, data.length, true); w.setUint32(24, data.length, true); w.setUint16(28, name.length, true); w.setUint32(42, offset, true); ch.set(name, 46);
      central.push(ch); offset += lh.length + data.length;
    });
    var cdSize = 0; central.forEach(function(c){ cdSize += c.length; });
    var end = new Uint8Array(22), e = new DataView(end.buffer);
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
    var out = new Uint8Array(offset + cdSize + 22), p = 0;
    chunks.concat(central, [end]).forEach(function(c){ out.set(c, p); p += c.length; });
    return out;
  }

  // ================= names =================
  function fileName(name, ext){
    var s = String(name == null ? '' : name); while(/\.(docx?|xlsx?|csv|pdf)$/i.test(s)) s = s.replace(/\.(docx?|xlsx?|csv|pdf)$/i, '');   // the saved name may still carry the old ".docx" or ".csv" (even twice)
    s = s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '');
    if(s.length > 80) s = s.slice(0, 80).replace(/\s+$/, '');
    return (s || (ext === 'xlsx' || ext === 'csv' ? 'Spreadsheet' : 'Document')) + '.' + ext;
  }
  function baseName(name){ return fileName(name, 'x').replace(/\.x$/, ''); }
  function save(bytes, name, mime){
    var blob = new Blob([bytes], {type: mime || 'application/octet-stream'}), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 4000);
  }

  // ================= colours, sizes =================
  var NAMED = {black:'000000', white:'FFFFFF', red:'FF0000', green:'008000', blue:'0000FF', yellow:'FFFF00', orange:'FFA500', gray:'808080', grey:'808080', purple:'800080', pink:'FFC0CB', brown:'A52A2A',
    cyan:'00FFFF', aqua:'00FFFF', magenta:'FF00FF', fuchsia:'FF00FF', navy:'000080', teal:'008080', maroon:'800000', lime:'00FF00', silver:'C0C0C0', olive:'808000', gold:'FFD700', darkred:'8B0000',
    darkgreen:'006400', darkblue:'00008B', lightgray:'D3D3D3', lightgrey:'D3D3D3', lightblue:'ADD8E6', lightgreen:'90EE90', crimson:'DC143C', coral:'FF7F50', indigo:'4B0082', violet:'EE82EE'};
  function hex6(v){   // a CSS colour -> 'RRGGBB', or null (transparent, unknown)
    if(!v) return null; v = String(v).trim().toLowerCase();
    var m = /^#([0-9a-f]{3})$/.exec(v); if(m) return (m[1].charAt(0) + m[1].charAt(0) + m[1].charAt(1) + m[1].charAt(1) + m[1].charAt(2) + m[1].charAt(2)).toUpperCase();
    m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(v); if(m) return m[1].toUpperCase();
    m = /^#([0-9a-f]{4})$/.exec(v); if(m) return (m[1].charAt(0) + m[1].charAt(0) + m[1].charAt(1) + m[1].charAt(1) + m[1].charAt(2) + m[1].charAt(2)).toUpperCase();
    m = /^rgba?\(\s*([\d.]+)(%?)\s*[, ]\s*([\d.]+)(%?)\s*[, ]\s*([\d.]+)(%?)\s*(?:[,/]\s*([\d.]+)(%?)\s*)?\)$/.exec(v);
    if(m){
      if(m[7] !== undefined && parseFloat(m[7]) === 0) return null;
      var ch = function(n, p){ var q = parseFloat(n); if(p) q = q * 2.55; return Math.max(0, Math.min(255, Math.round(q))); };
      var h = function(n){ return (n < 16 ? '0' : '') + n.toString(16); };
      return (h(ch(m[1], m[2])) + h(ch(m[3], m[4])) + h(ch(m[5], m[6]))).toUpperCase();
    }
    return NAMED[v] || null;
  }
  var KEYSZ = {'xx-small': 7, 'x-small': 8, 'small': 10, 'medium': 12, 'large': 14, 'x-large': 18, 'xx-large': 24};
  function sizePt(v, base){   // a CSS font size -> points, or null
    v = String(v || '').trim().toLowerCase(); if(!v) return null;
    if(KEYSZ[v]) return KEYSZ[v];
    if(v === 'larger') return base * 1.2; if(v === 'smaller') return base / 1.2;
    var m = /^(\d{1,3}(?:\.\d+)?|\.\d+)(px|pt|em|rem|%)$/.exec(v); if(!m) return null;
    var n = parseFloat(m[1]); return m[2] === 'pt' ? n : (m[2] === 'px' ? n * 0.75 : (m[2] === '%' ? base * n / 100 : base * n));
  }
  function twips(v, base){   // a CSS length -> twips (1/20 point), or null
    v = String(v || '').trim().toLowerCase(); var m = /^(-?(?:\d{1,4}(?:\.\d+)?|\.\d+))(px|pt|em|rem|cm|mm|in)?$/.exec(v); if(!m) return null;
    var n = parseFloat(m[1]), u = m[2] || 'px';
    return Math.round(u === 'px' ? n * 15 : (u === 'pt' ? n * 20 : (u === 'em' || u === 'rem' ? n * (base || 14) * 20 : (u === 'cm' ? n * 567 : (u === 'mm' ? n * 56.7 : n * 1440)))));
  }
  function styleOf(el){   // the style attribute as an object
    var o = {}, s = el.getAttribute && el.getAttribute('style'); if(!s) return o;
    s.split(';').forEach(function(d){ var i = d.indexOf(':'); if(i > 0) o[d.slice(0, i).trim().toLowerCase()] = d.slice(i + 1).trim(); });
    return o;
  }
  function borderOf(v){   // '1px solid #333' -> {sz, color} in Word's eighths of a point, or null (none)
    if(!v) return null; v = String(v).trim().toLowerCase(); if(/^(none|hidden|0)\b/.test(v) || /\b0(px|pt)?\s+(solid|none)/.test(v)) return null;
    var w = /(\d{1,2}(?:\.\d+)?)(px|pt)?/.exec(v), px = w ? parseFloat(w[1]) * (w[2] === 'pt' ? 1.333 : 1) : 1;
    var col = null; var cm = /(#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]{3,20})\s*$/.exec(v); if(cm) col = hex6(cm[1]);
    return {sz: Math.max(2, Math.min(24, Math.round(px * 6))), color: col || '000000'};
  }

  // ================= pictures =================
  function b64bytes(b64){ var s = atob(b64), a = new Uint8Array(s.length); for(var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  function imgInfo(u8, kind){   // {w, h} in pixels from the picture's own header, or null
    try{
      if(kind === 'png' && u8.length > 24) return {w: (u8[16] << 24 | u8[17] << 16 | u8[18] << 8 | u8[19]) >>> 0, h: (u8[20] << 24 | u8[21] << 16 | u8[22] << 8 | u8[23]) >>> 0};
      if(kind === 'gif' && u8.length > 10) return {w: u8[6] | (u8[7] << 8), h: u8[8] | (u8[9] << 8)};
      if(kind === 'jpeg'){
        var i = 2; while(i < u8.length - 9){
          if(u8[i] !== 0xFF){ i++; continue; }
          var mk = u8[i + 1]; if(mk === 0xD8 || (mk >= 0xD0 && mk <= 0xD7) || mk === 0x01 || mk === 0xFF){ i += (mk === 0xFF ? 1 : 2); continue; }
          var len = (u8[i + 2] << 8) | u8[i + 3];
          if((mk >= 0xC0 && mk <= 0xCF) && mk !== 0xC4 && mk !== 0xC8 && mk !== 0xCC) return {h: (u8[i + 5] << 8) | u8[i + 6], w: (u8[i + 7] << 8) | u8[i + 8]};
          i += 2 + len;
        }
      }
    }catch(e){}
    return null;
  }
  function dataUrl(src){   // 'data:image/png;base64,....' -> {kind, bytes}, or null. Word reads png, jpeg and gif.
    var m = /^data:image\/(png|jpe?g|gif);base64,([A-Za-z0-9+\/=\s]+)$/i.exec(String(src || '')); if(!m) return null;
    var kind = m[1].toLowerCase().replace('jpg', 'jpeg'); try{ return {kind: kind, bytes: b64bytes(m[2].replace(/\s+/g, ''))}; }catch(e){ return null; }
  }
  function webpToPng(src){   // a Promise of a png data URL (Word does not read webp); null when the browser cannot
    return new Promise(function(res){
      try{
        var im = new Image(); im.onload = function(){ try{ var c = document.createElement('canvas'); c.width = im.naturalWidth || 1; c.height = im.naturalHeight || 1; c.getContext('2d').drawImage(im, 0, 0); res(c.toDataURL('image/png')); }catch(e){ res(null); } };
        im.onerror = function(){ res(null); }; im.src = src;
      }catch(e){ res(null); }
    });
  }

  // ================= docx =================
  var NS_W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  var PAGE = {A4: [11906, 16838], A5: [8391, 11906]}, MARGIN = 1134, BASE_PT = 14;   // the editor's text is 14 pt, Times New Roman, 1.8 line spacing: the file keeps that look
  var HEAD_PT = {h1: 28, h2: 21, h3: 16.4, h4: 14, h5: 11.6, h6: 9.4};

  function mkDocx(o){
    var pg = o.page || {}, size = pg.size === 'A5' ? 'A5' : 'A4', land = pg.orient === 'landscape';
    var pw = PAGE[size][land ? 1 : 0], ph = PAGE[size][land ? 0 : 1], textW = pw - 2 * MARGIN;
    var media = [], mediaKey = {}, rels = [], relN = 0, docPrId = 0, numbering = [], nums = [], absByFmt = {};
    function rel(type, target, ext){ var id = 'rId' + (++relN); rels.push({id: id, type: type, target: target, ext: ext}); return id; }
    var R_IMG = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image', R_LINK = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';
    function addMedia(u, partRels){   // a picture {kind, bytes} -> its relationship id in the given part
      var key = u.kind + ':' + u.bytes.length + ':' + crc32(u.bytes), file = mediaKey[key];
      if(!file){ file = 'media/image' + (media.length + 1) + '.' + (u.kind === 'jpeg' ? 'jpg' : u.kind); mediaKey[key] = file; media.push({name: 'word/' + file, data: u.bytes}); }
      return partRels.add(R_IMG, file);
    }
    function relSet(){ var list = [], n = 0; return {list: list, add: function(type, target, ext){ var id = 'rId' + (++n); list.push({id: id, type: type, target: target, ext: ext}); return id; }}; }
    var mainRels = relSet(), headRels = relSet();
    var R_STYLES = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles', R_NUM = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering', R_HDR = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/header', R_FTR = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer';
    var idStyles = mainRels.add(R_STYLES, 'styles.xml'), idNum = mainRels.add(R_NUM, 'numbering.xml');

    function drawing(u, partRels, wpx, hpx, alt){
      var maxW = textW / 15, info = imgInfo(u.bytes, u.kind) || {w: 300, h: 200};
      var w = wpx || info.w, h = hpx || (wpx ? Math.round(wpx * info.h / info.w) : info.h);
      if(!wpx && hpx) w = Math.round(hpx * info.w / info.h);
      if(w > maxW){ h = Math.round(h * maxW / w); w = Math.round(maxW); }
      w = Math.max(1, w); h = Math.max(1, h);
      var rid = addMedia(u, partRels), id = ++docPrId, cx = w * 9525, cy = h * 9525;
      return '<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + id + '" name="Picture ' + id + '" descr="' + x(alt || '') + '"/>'
        + '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="' + id + '" name="Picture ' + id + '"/><pic:cNvPicPr/></pic:nvPicPr>'
        + '<pic:blipFill><a:blip r:embed="' + rid + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>';
    }

    // ---- runs
    function rPr(p){
      var s = '';
      if(p.link) s += '<w:rStyle w:val="Hyperlink"/>';
      if(p.font) s += '<w:rFonts w:ascii="' + x(p.font) + '" w:hAnsi="' + x(p.font) + '" w:cs="' + x(p.font) + '"/>';
      if(p.b) s += '<w:b/><w:bCs/>'; if(p.i) s += '<w:i/><w:iCs/>'; if(p.strike) s += '<w:strike/>';
      if(p.color) s += '<w:color w:val="' + p.color + '"/>';
      if(p.sz) s += '<w:sz w:val="' + p.sz + '"/><w:szCs w:val="' + p.sz + '"/>';
      if(p.u) s += '<w:u w:val="single"/>';
      if(p.shd) s += '<w:shd w:val="clear" w:color="auto" w:fill="' + p.shd + '"/>';
      if(p.va) s += '<w:vertAlign w:val="' + p.va + '"/>';
      return s ? '<w:rPr>' + s + '</w:rPr>' : '';
    }
    function run(text, p){ return '<w:r>' + rPr(p) + '<w:t xml:space="preserve">' + x(text) + '</w:t></w:r>'; }
    function inheritRun(el, p){   // the character formatting an element adds to what it sits in
      var q = {}; for(var k in p) q[k] = p[k];
      var t = el.localName.toLowerCase(), st = styleOf(el);
      if(t === 'b' || t === 'strong') q.b = true; if(t === 'i' || t === 'em') q.i = true; if(t === 'u') q.u = true; if(t === 's' || t === 'strike' || t === 'del') q.strike = true;
      if(t === 'sub') q.va = 'subscript'; if(t === 'sup') q.va = 'superscript'; if(t === 'mark') q.shd = 'FFFF00';
      if(t === 'small') q.sz = Math.round(((p.sz ? p.sz / 2 : BASE_PT) / 1.2) * 2);
      if(t === 'code' || t === 'pre') q.font = 'Courier New';
      if(/^h[1-6]$/.test(t)){ q.b = true; q.sz = Math.round(HEAD_PT[t] * 2); }
      if(t === 'th') q.b = true;
      if(t === 'a') q.link = true;
      var fw = st['font-weight']; if(fw){ if(/^(bold|bolder|[6-9]00)$/i.test(fw)) q.b = true; else if(/^(normal|lighter|[1-5]00)$/i.test(fw)) q.b = false; }
      if(/^(italic|oblique)$/i.test(st['font-style'] || '')) q.i = true; else if(/^normal$/i.test(st['font-style'] || '')) q.i = false;
      var td = st['text-decoration'] || ''; if(/underline/i.test(td)) q.u = true; if(/line-through/i.test(td)) q.strike = true;
      if(st.color){ var c = hex6(st.color); if(c) q.color = c; }
      if(t === 'font' && el.getAttribute('color')){ var fc = hex6(el.getAttribute('color')); if(fc) q.color = fc; }
      var bg = hex6(st['background-color'] || st.background); if(bg) q.shd = bg;
      var fs = st['font-size']; if(fs){ var pt = sizePt(fs, p.sz ? p.sz / 2 : BASE_PT); if(pt) q.sz = Math.max(2, Math.min(400, Math.round(pt * 2))); }
      if(t === 'font' && el.getAttribute('size')){ var n = parseInt(el.getAttribute('size'), 10); if(n >= 1 && n <= 7) q.sz = Math.round([7.5, 10, 12, 13.5, 18, 24, 36][n - 1] * 2); }
      var ff = st['font-family']; if(ff){ var f1 = ff.split(',')[0].replace(/['"]/g, '').trim(); if(f1 && !/^(serif|sans-serif|monospace|inherit|initial)$/i.test(f1)) q.font = f1; else if(/^monospace$/i.test(f1)) q.font = 'Courier New'; }
      var va = st['vertical-align']; if(/^super$/i.test(va || '')) q.va = 'superscript'; else if(/^sub$/i.test(va || '')) q.va = 'subscript';
      return q;
    }

    // ---- the walk: blocks make paragraphs, inline things make runs
    var body = [], listN = 0;
    function newNum(ordered, fmt0, start){
      var absKey = ordered ? 'o' + (fmt0 || 'decimal') : 'bullet';
      if(absByFmt[absKey] === undefined){ absByFmt[absKey] = numbering.length; numbering.push(absXml(numbering.length, ordered, fmt0)); }
      var id = nums.length + 1;
      nums.push('<w:num w:numId="' + id + '"><w:abstractNumId w:val="' + absByFmt[absKey] + '"/>' + (function(){ var s = ''; for(var l = 0; l < 9; l++) s += '<w:lvlOverride w:ilvl="' + l + '"><w:startOverride w:val="' + (l === 0 ? (start || 1) : 1) + '"/></w:lvlOverride>'; return s; })() + '</w:num>');
      return id;
    }
    function absXml(id, ordered, fmt0){
      var s = '<w:abstractNum w:abstractNumId="' + id + '"><w:multiLevelType w:val="hybridMultilevel"/>';
      var cyc = ['decimal', 'lowerLetter', 'lowerRoman'], bl = ['\u2022', 'o', '\u25AA'];
      for(var l = 0; l < 9; l++){
        var fmt = ordered ? (l === 0 ? (fmt0 || 'decimal') : cyc[l % 3]) : 'bullet', txt = ordered ? ('%' + (l + 1) + '.') : bl[l % 3];
        s += '<w:lvl w:ilvl="' + l + '"><w:start w:val="1"/><w:numFmt w:val="' + fmt + '"/><w:lvlText w:val="' + x(txt) + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + (720 + l * 360) + '" w:hanging="360"/></w:pPr>'
          + (ordered ? '' : '<w:rPr><w:rFonts w:ascii="' + (l % 3 === 1 ? 'Courier New' : 'Arial') + '" w:hAnsi="' + (l % 3 === 1 ? 'Courier New' : 'Arial') + '" w:cs="' + (l % 3 === 1 ? 'Courier New' : 'Arial') + '"/></w:rPr>') + '</w:lvl>';
      }
      return s + '</w:abstractNum>';
    }
    function pPr(c){   // c: {style, num:{id,lvl}, bdrBottom, shd, ind:{left,first,hanging}, jc, spacing:{before,after,line}, pageBreakBefore}
      var s = '';
      if(c.style) s += '<w:pStyle w:val="' + c.style + '"/>';
      if(c.pageBreakBefore) s += '<w:pageBreakBefore/>';
      if(c.num) s += '<w:numPr><w:ilvl w:val="' + c.num.lvl + '"/><w:numId w:val="' + c.num.id + '"/></w:numPr>';
      if(c.bdrBottom) s += '<w:pBdr><w:bottom w:val="single" w:sz="' + c.bdrBottom.sz + '" w:space="1" w:color="' + c.bdrBottom.color + '"/></w:pBdr>';
      if(c.shd) s += '<w:shd w:val="clear" w:color="auto" w:fill="' + c.shd + '"/>';
      if(c.spacing){ var sp = c.spacing; s += '<w:spacing' + (sp.before != null ? ' w:before="' + sp.before + '"' : '') + (sp.after != null ? ' w:after="' + sp.after + '"' : '') + (sp.line != null ? ' w:line="' + sp.line + '" w:lineRule="auto"' : '') + '/>'; }
      if(c.ind){ var d = c.ind; s += '<w:ind' + (d.left != null ? ' w:left="' + d.left + '"' : '') + (d.first != null ? ' w:firstLine="' + d.first + '"' : '') + (d.hanging != null ? ' w:hanging="' + d.hanging + '"' : '') + '/>'; }
      if(c.jc) s += '<w:jc w:val="' + c.jc + '"/>';
      return s ? '<w:pPr>' + s + '</w:pPr>' : '';
    }
    function jcOf(el){ var st = styleOf(el), a = (st['text-align'] || el.getAttribute('align') || '').toLowerCase(); return a === 'center' ? 'center' : (a === 'right' || a === 'end' ? 'right' : (a === 'justify' ? 'both' : (a === 'left' || a === 'start' ? 'left' : null))); }

    // ctx: {out: array of XML for this container, partRels, cell: bool, pre: bool, list: {id, lvl}|null, base: block props}
    function Block(ctx){ this.ctx = ctx; this.runs = []; this.atStart = true; }
    function walk(parent, ctx, p){
      var cur = {runs: [], lastSpace: true, first: true};
      function flush(bp, force){
        var runs = cur.runs.join('');
        if(!runs && !force){ cur.runs = []; cur.lastSpace = true; return; }
        var pp = {}; for(var k in bp) pp[k] = bp[k];
        if(ctx.listItem && !ctx.listItem.used){ pp.num = ctx.listItem.num; ctx.listItem.used = true; pp.ind = null; }
        else if(ctx.listItem){ pp.ind = {left: 720 + (ctx.listItem.num.lvl + 1) * 360}; }
        ctx.out.push('<w:p>' + pPr(pp) + runs + '</w:p>');
        cur.runs = []; cur.lastSpace = true;
      }
      function text(t, rp){
        if(!ctx.pre){ t = t.replace(/[ \t\r\n\f]+/g, ' '); if(cur.lastSpace && t.charAt(0) === ' ') t = t.slice(1); }
        if(!t) return;
        cur.runs.push(run(t, rp)); cur.lastSpace = /\s$/.test(t) && !ctx.pre;
      }
      var SKIP = {script: 1, style: 1, noscript: 1, iframe: 1, object: 1, embed: 1, template: 1, svg: 1, head: 1, title: 1, meta: 1, link: 1, audio: 1, video: 1, canvas: 1, form: 0};   // never text: scripts and the like
      function inline(el, rp, bp){
        var t = el.localName.toLowerCase();
        if(SKIP[t]) return;
        if(t === 'br'){ cur.runs.push('<w:r>' + rPr(rp) + '<w:br/></w:r>'); cur.lastSpace = true; return; }
        if(t === 'img'){
          var u = dataUrl(el.getAttribute('src')); if(!u) return;
          var st = styleOf(el), wpx = parseFloat(el.getAttribute('width') || st.width) || 0, hpx = parseFloat(el.getAttribute('height') || st.height) || 0;
          if(/%$/.test(el.getAttribute('width') || '') || /%$/.test(st.width || '')) wpx = 0;
          if(/%$/.test(el.getAttribute('height') || '') || /%$/.test(st.height || '')) hpx = 0;
          cur.runs.push('<w:r>' + drawing(u, ctx.partRels, wpx, hpx, el.getAttribute('alt')) + '</w:r>'); cur.lastSpace = false; return;
        }
        var q = inheritRun(el, rp);
        if(t === 'a'){
          var href = el.getAttribute('href'), rid = (href && /^(https?:\/\/|mailto:|tel:)/i.test(String(href).trim())) ? mainRels.add(R_LINK, String(href).trim(), 'External') : null, before = cur.runs.length;   // only web, mail and phone links: never javascript: or a file path
          children(el, q, bp);
          if(rid){ var inner = cur.runs.splice(before).join(''); cur.runs.push('<w:hyperlink r:id="' + rid + '" w:history="1">' + inner + '</w:hyperlink>'); }
          return;
        }
        children(el, q, bp);
      }
      var BLOCK = {p: 1, div: 1, h1: 1, h2: 1, h3: 1, h4: 1, h5: 1, h6: 1, ul: 1, ol: 1, li: 1, blockquote: 1, pre: 1, table: 1, hr: 1, caption: 1};
      function children(node, rp, bp){
        for(var n = node.firstChild; n; n = n.nextSibling){
          if(n.nodeType === 3){ text(n.nodeValue, rp); continue; }
          if(n.nodeType !== 1) continue;
          var t = n.localName.toLowerCase();
          if(SKIP[t]) continue;
          if(BLOCK[t]){ flush(bp); block(n, rp, bp); }
          else inline(n, rp, bp);
        }
      }
      function block(el, rp, bp){
        var t = el.localName.toLowerCase(), st = styleOf(el), q = inheritRun(el, rp), nb = {}; for(var k in bp) nb[k] = bp[k];
        var jc = jcOf(el); if(jc) nb.jc = jc;
        var ml = twips(st['margin-left'] || st['padding-left'], BASE_PT), ti = twips(st['text-indent'], BASE_PT);
        if(ml || ti){ nb.ind = {left: (nb.ind && nb.ind.left || 0) + (ml || 0), first: ti || null}; }
        var mt = twips(st['margin-top'], BASE_PT), mb = twips(st['margin-bottom'], BASE_PT);
        if(mt != null || mb != null){ nb.spacing = {before: mt != null ? Math.max(0, mt) : (nb.spacing && nb.spacing.before), after: mb != null ? Math.max(0, mb) : (nb.spacing && nb.spacing.after), line: nb.spacing && nb.spacing.line}; }
        var bgc = hex6(st['background-color']);
        if((st['page-break-before'] || '').toLowerCase() === 'always') nb.pageBreakBefore = true;
        if(t === 'hr'){ var hb = borderOf(st['border-top'] || st.border) || {sz: 6, color: '999999'}; ctx.out.push('<w:p>' + pPr({bdrBottom: hb, spacing: {before: 120, after: 120, line: 240}}) + '</w:p>'); return; }
        if(/^h[1-6]$/.test(t)){
          if(el.textContent.replace(/\s/g, '') === '' && !el.querySelector('img')) return;
          if(t === 'h1' || t === 'h2' || t === 'h3') nb.style = 'Heading' + t.charAt(1);
          nb.spacing = {before: 240, after: 120, line: 240};
          children(el, q, nb); flush(nb); return;
        }
        if(t === 'ul' || t === 'ol'){
          var depth = ctx.listDepth || 0, ordered = t === 'ol', ty = el.getAttribute('type'), stl = (st['list-style-type'] || '').toLowerCase();
          var f0 = ordered ? ({'a': 'lowerLetter', 'A': 'upperLetter', 'i': 'lowerRoman', 'I': 'upperRoman'}[ty] || ({'lower-alpha': 'lowerLetter', 'upper-alpha': 'upperLetter', 'lower-roman': 'lowerRoman', 'upper-roman': 'upperRoman'}[stl]) || 'decimal') : null;
          var start = parseInt(el.getAttribute('start'), 10); if(!(start >= 1)) start = 1;
          var id = newNum(ordered, f0, start), lvl = Math.min(8, depth), self = ctx;
          for(var li = el.firstChild; li; li = li.nextSibling){
            if(li.nodeType !== 1) continue;
            var lt = li.localName.toLowerCase();
            var sub = {out: ctx.out, partRels: ctx.partRels, pre: ctx.pre, listDepth: depth + 1, listItem: {num: {id: id, lvl: lvl}, used: false}, cell: ctx.cell};
            if(lt === 'li'){ walk(li, sub, inheritRun(li, q), nb, true); if(!sub.listItem.used){ ctx.out.push('<w:p>' + pPr({num: sub.listItem.num}) + '</w:p>'); } }
            else if(lt === 'ul' || lt === 'ol'){ var s2 = {out: ctx.out, partRels: ctx.partRels, pre: ctx.pre, listDepth: depth + 1, cell: ctx.cell}; walk({firstChild: li, nodeType: 1, _single: true}, s2, q, nb); }
          }
          return;
        }
        if(t === 'li'){ children(el, q, nb); flush(nb); return; }
        if(t === 'blockquote'){ nb.ind = {left: (nb.ind && nb.ind.left || 0) + 720}; children(el, q, nb); flush(nb); return; }
        if(t === 'pre'){
          var saved = ctx.pre; ctx.pre = true; var lines = el.textContent.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
          lines.forEach(function(ln){ cur.runs = [run(ln, {font: 'Courier New', sz: q.sz})]; flush({spacing: {before: 0, after: 0, line: 240}}, true); });
          ctx.pre = saved; return;
        }
        if(t === 'table'){ table(el, ctx, q); return; }
        if(t === 'caption'){ nb.jc = nb.jc || 'center'; children(el, q, nb); flush(nb); return; }
        // p, div
        var isBreak = /page-break-after/.test(el.getAttribute('style') || '') && /always/i.test(st['page-break-after'] || '');
        if(bgc) nb.shd = bgc;
        var bdb = borderOf(st['border-bottom']); if(bdb && !el.querySelector('table')) nb.bdrBottom = bdb;
        children(el, q, nb);
        flush(nb, t === 'p' && !el.firstChild);
        if(isBreak) ctx.out.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
      }
      walkChildrenEntry(parent);
      function walkChildrenEntry(par){
        if(par && par._single){ var t = par.firstChild.localName.toLowerCase(); block(par.firstChild, p, ctx.base || {}); flush(ctx.base || {}); return; }
        var bp0 = ctx.base || {};
        children(par, p, bp0);
        flush(bp0);
      }
    }

    function table(el, ctx, rp){
      var st = styleOf(el), rows = [];
      Array.prototype.forEach.call(el.querySelectorAll('tr'), function(tr){ if(tr.closest('table') === el) rows.push(tr); });
      if(!rows.length) return;
      var capEl = null; Array.prototype.forEach.call(el.children, function(c){ if(c.localName.toLowerCase() === 'caption') capEl = c; });
      if(capEl){ var cc = {out: ctx.out, partRels: ctx.partRels, base: {jc: 'center'}, cell: ctx.cell}; walk(capEl, cc, rp); }
      // grid: the number of columns, with spans and the places held by a cell above that spans down
      var occ = [], ncols = 0, layout = [];
      rows.forEach(function(tr, ri){
        occ[ri] = occ[ri] || []; var c = 0, cells = [];
        Array.prototype.forEach.call(tr.children, function(td){
          var tn = td.localName.toLowerCase(); if(tn !== 'td' && tn !== 'th') return;
          while(occ[ri][c]) c++;
          var cs = Math.max(1, Math.min(60, parseInt(td.getAttribute('colspan'), 10) || 1)), rs = Math.max(1, Math.min(200, parseInt(td.getAttribute('rowspan'), 10) || 1));
          for(var dr = 0; dr < rs; dr++){ occ[ri + dr] = occ[ri + dr] || []; for(var dc = 0; dc < cs; dc++) occ[ri + dr][c + dc] = true; }
          cells.push({td: td, col: c, cs: cs, rs: rs}); c += cs;
        });
        ncols = Math.max(ncols, c); layout.push(cells);
      });
      ncols = Math.max(1, ncols);
      var avail = ctx.cell ? (ctx.cellW || textW) : textW, widths = [], known = 0, unknown = 0, wTable = parseFloat(el.getAttribute('width') || st.width), pctTable = /%/.test(el.getAttribute('width') || st.width || '');
      var colEls = []; Array.prototype.forEach.call(el.querySelectorAll('col'), function(cl){ var sp = parseInt(cl.getAttribute('span'), 10) || 1; for(var s = 0; s < sp; s++) colEls.push(cl); });
      for(var ci = 0; ci < ncols; ci++){
        var wtw = null, cl = colEls[ci]; if(cl){ var cw = cl.getAttribute('width') || styleOf(cl).width; var tv = twips(cw, BASE_PT); if(tv && !/%/.test(cw)) wtw = tv; }
        if(wtw == null){ layout.forEach(function(cells){ cells.forEach(function(cl2){ if(cl2.col === ci && cl2.cs === 1 && wtw == null){ var w2 = cl2.td.getAttribute('width') || styleOf(cl2.td).width; if(w2 && !/%/.test(w2)){ var tv2 = twips(w2, BASE_PT); if(tv2) wtw = tv2; } } }); }); }
        widths.push(wtw); if(wtw) known += wtw; else unknown++;
      }
      var total = avail; if(!pctTable && wTable && !/%/.test(el.getAttribute('width') || st.width || '')){ var tw = twips(el.getAttribute('width') || st.width, BASE_PT); if(tw) total = Math.min(avail, tw); }
      if(known > total){ var f = total / known; widths = widths.map(function(w){ return w ? Math.max(200, Math.floor(w * f)) : w; }); known = widths.reduce(function(a, w){ return a + (w || 0); }, 0); }
      var rest = Math.max(unknown * 400, total - known); widths = widths.map(function(w){ return w || Math.floor(rest / Math.max(1, unknown)); });
      var tb = borderOf(st.border), tbl = parseInt(el.getAttribute('border'), 10) > 0 ? {sz: 4, color: '000000'} : null, brd = tb || tbl;
      var x1 = '<w:tbl><w:tblPr><w:tblW w:w="' + widths.reduce(function(a, b){ return a + b; }, 0) + '" w:type="dxa"/>'
        + (/^(center)$/i.test(st['margin-left'] === 'auto' ? 'center' : (el.getAttribute('align') || '')) ? '<w:jc w:val="center"/>' : '')
        + (brd ? '<w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(function(s){ return '<w:' + s + ' w:val="single" w:sz="' + brd.sz + '" w:space="0" w:color="' + brd.color + '"/>'; }).join('') + '</w:tblBorders>' : '')
        + '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>'
        + '<w:tblGrid>' + widths.map(function(w){ return '<w:gridCol w:w="' + w + '"/>'; }).join('') + '</w:tblGrid>';
      var vm = {};   // column -> still held by a cell above that spans down
      layout.forEach(function(cells, ri){
        var tr = rows[ri], isHead = tr.parentNode && tr.parentNode.localName.toLowerCase() === 'thead';
        var out = '<w:tr><w:trPr><w:cantSplit/>' + (isHead ? '<w:tblHeader/>' : '') + '</w:trPr>';
        var c = 0, ci2 = 0;
        while(c < ncols){
          var cell = null; for(var q2 = 0; q2 < cells.length; q2++) if(cells[q2].col === c){ cell = cells[q2]; break; }
          if(!cell){
            if(vm[c] && vm[c].left > 0){   // a continuation of a cell above
              var cont = vm[c]; out += '<w:tc><w:tcPr><w:tcW w:w="' + cont.w + '" w:type="dxa"/>' + (cont.cs > 1 ? '<w:gridSpan w:val="' + cont.cs + '"/>' : '') + '<w:vMerge/>' + cont.extra + '</w:tcPr><w:p/></w:tc>';
              cont.left--; c += cont.cs; continue;
            }
            out += '<w:tc><w:tcPr><w:tcW w:w="' + widths[c] + '" w:type="dxa"/></w:tcPr><w:p/></w:tc>'; c++; continue;
          }
          var td = cell.td, cst = styleOf(td), tn = td.localName.toLowerCase(), cw2 = 0; for(var k2 = 0; k2 < cell.cs; k2++) cw2 += widths[cell.col + k2] || 0;
          var tcp = '<w:tcW w:w="' + cw2 + '" w:type="dxa"/>' + (cell.cs > 1 ? '<w:gridSpan w:val="' + cell.cs + '"/>' : '') + (cell.rs > 1 ? '<w:vMerge w:val="restart"/>' : '');
          var cb = {}, any = false;
          ['top', 'right', 'bottom', 'left'].forEach(function(s){ var b = borderOf(cst['border-' + s] || cst.border); if(b){ cb[s] = b; any = true; } });
          var extra = '';
          if(any) extra += '<w:tcBorders>' + ['top', 'left', 'bottom', 'right'].map(function(s){ return cb[s] ? '<w:' + s + ' w:val="single" w:sz="' + cb[s].sz + '" w:space="0" w:color="' + cb[s].color + '"/>' : ''; }).join('') + '</w:tcBorders>';
          var fill = hex6(cst['background-color'] || cst.background); if(fill) extra += '<w:shd w:val="clear" w:color="auto" w:fill="' + fill + '"/>';
          tcp += extra;
          var va = (td.getAttribute('valign') || cst['vertical-align'] || '').toLowerCase(); if(va === 'middle' || va === 'bottom') tcp += '<w:vAlign w:val="' + (va === 'middle' ? 'center' : 'bottom') + '"/>';
          var cctx = {out: [], partRels: ctx.partRels, cell: true, cellW: Math.max(400, cw2 - 200), base: {spacing: {before: 0, after: 0, line: 240}}};
          var cj = jcOf(td) || (tn === 'th' ? 'center' : null); if(cj) cctx.base.jc = cj;
          walk(td, cctx, inheritRun(td, rp));
          if(!cctx.out.length || /^<w:tbl>/.test(cctx.out[cctx.out.length - 1])) cctx.out.push('<w:p>' + pPr({spacing: {before: 0, after: 0, line: 240}}) + '</w:p>');
          out += '<w:tc><w:tcPr>' + tcp + '</w:tcPr>' + cctx.out.join('') + '</w:tc>';
          if(cell.rs > 1) vm[cell.col] = {left: cell.rs - 1, w: cw2, cs: cell.cs, extra: extra};
          c += cell.cs;
        }
        x1 += out + '</w:tr>';
      });
      ctx.out.push(x1 + '</w:tbl>');
      if(!ctx.cell) ctx.out.push('<w:p>' + pPr({spacing: {before: 0, after: 0, line: 240}}) + '</w:p>');
    }

    var doc = null;
    try{ doc = new DOMParser().parseFromString('<!doctype html><html><body>' + String(o.html || '') + '</body></html>', 'text/html'); }catch(e){ doc = null; }
    var bodyCtx = {out: body, partRels: mainRels, base: {spacing: {line: 432}}};
    if(doc && doc.body) walk(doc.body, bodyCtx, {});
    if(!body.length) body.push('<w:p/>');
    if(/^<w:tbl>/.test(body[body.length - 1])) body.push('<w:p/>');

    // ---- the first-page header (letterhead) and the footer
    var L = o.letter, hdrXml = null;
    if(L){
      var acc = hex6(L.accent) || '1E8449', co = L.name || 'Company';
      var initials = co.split(/\s+/).map(function(w){ return w.charAt(0) || ''; }).join('').toUpperCase().slice(0, 3) || 'MDM';
      var logo = L.logo ? dataUrl(L.logo) : null, left = '', right = '', cell = Math.floor(textW / 2);
      if(logo) left += '<w:p>' + pPr({spacing: {before: 0, after: 60, line: 240}}) + '<w:r>' + drawing(logo, headRels, 0, 48, co + ' logo').replace(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/, function(m, cx, cy){ cx = +cx; cy = +cy; var s = Math.min(1, (120 * 9525) / cx, (48 * 9525) / cy); return m; }) + '</w:r></w:p>';
      else left += '<w:p>' + pPr({spacing: {before: 0, after: 60, line: 240}}) + run(' ' + initials + ' ', {b: true, color: 'FFFFFF', shd: acc, sz: 30}) + '</w:p>';
      left += '<w:p>' + pPr({spacing: {before: 0, after: 0, line: 240}}) + run(co, {b: true, sz: 22, color: '1A1A2E'}) + '</w:p>';
      if(L.loc) left += '<w:p>' + pPr({spacing: {before: 0, after: 0, line: 240}}) + run(L.loc, {sz: 18, color: '555555'}) + '</w:p>';
      var rl = [L.address, L.phone ? 'Tel: ' + L.phone : ''].filter(Boolean);
      right = rl.length ? rl.map(function(t){ return '<w:p>' + pPr({jc: 'right', spacing: {before: 0, after: 0, line: 240}}) + run(t, {sz: 18, color: '555555'}) + '</w:p>'; }).join('') : '<w:p/>';
      hdrXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr ' + NS_W + '><w:tbl><w:tblPr><w:tblW w:w="' + textW + '" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="' + cell + '"/><w:gridCol w:w="' + (textW - cell) + '"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="' + cell + '" w:type="dxa"/></w:tcPr>' + left + '</w:tc><w:tc><w:tcPr><w:tcW w:w="' + (textW - cell) + '" w:type="dxa"/><w:vAlign w:val="bottom"/></w:tcPr>' + right + '</w:tc></w:tr></w:tbl>'
        + '<w:p>' + pPr({bdrBottom: {sz: 12, color: acc}, spacing: {before: 0, after: 240, line: 240}}) + '</w:p></w:hdr>';
    }
    var ftxt = o.footer ? String(o.footer) : '';
    function footerXml(){
      var fld = function(code){ return '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="666666"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:sz w:val="16"/><w:color w:val="666666"/></w:rPr><w:instrText xml:space="preserve"> ' + code + ' </w:instrText></w:r><w:r><w:rPr><w:sz w:val="16"/><w:color w:val="666666"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:sz w:val="16"/><w:color w:val="666666"/></w:rPr><w:t>1</w:t></w:r><w:r><w:rPr><w:sz w:val="16"/><w:color w:val="666666"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>'; };
      return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ' + NS_W + '><w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="BBBBBB"/></w:pBdr><w:tabs><w:tab w:val="right" w:pos="' + textW + '"/></w:tabs><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>'
        + run(ftxt, {sz: 16, color: '666666'}) + '<w:r><w:tab/></w:r>' + run('Page ', {sz: 16, color: '666666'}) + fld('PAGE') + run(' of ', {sz: 16, color: '666666'}) + fld('NUMPAGES') + '</w:p></w:ftr>';
    }
    var idHdr = L ? mainRels.add(R_HDR, 'header1.xml') : null, idF1 = mainRels.add(R_FTR, 'footer1.xml'), idF2 = mainRels.add(R_FTR, 'footer2.xml');
    var sect = '<w:sectPr>' + (L ? '<w:headerReference w:type="first" r:id="' + idHdr + '"/>' : '') + '<w:footerReference w:type="default" r:id="' + idF1 + '"/><w:footerReference w:type="first" r:id="' + idF2 + '"/>'
      + '<w:pgSz w:w="' + pw + '" w:h="' + ph + '"' + (land ? ' w:orient="landscape"' : '') + '/><w:pgMar w:top="' + MARGIN + '" w:right="' + MARGIN + '" w:bottom="' + MARGIN + '" w:left="' + MARGIN + '" w:header="567" w:footer="567" w:gutter="0"/>' + (L ? '<w:titlePg/>' : '') + '</w:sectPr>';
    var documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + NS_W + '><w:body>' + body.join('') + sect + '</w:body></w:document>';
    if(!L) { /* no first-page header: the first page uses the same footer as the others, so titlePg is not set */ }

    var styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ' + NS_W + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:color w:val="111111"/><w:sz w:val="' + (BASE_PT * 2) + '"/><w:szCs w:val="' + (BASE_PT * 2) + '"/><w:lang w:val="en-GB" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="432" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
      + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
      + [1, 2, 3].map(function(n){ return '<w:style w:type="paragraph" w:styleId="Heading' + n + '"><w:name w:val="heading ' + n + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120" w:line="240" w:lineRule="auto"/><w:outlineLvl w:val="' + (n - 1) + '"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="' + Math.round(HEAD_PT['h' + n] * 2) + '"/><w:szCs w:val="' + Math.round(HEAD_PT['h' + n] * 2) + '"/></w:rPr></w:style>'; }).join('')
      + '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>'
      + '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:basedOn w:val="DefaultParagraphFont"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>';
    var numXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ' + NS_W + '>' + numbering.join('') + nums.join('') + '</w:numbering>';
    function relsXml(list){ return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list.map(function(r){ return '<Relationship Id="' + r.id + '" Type="' + r.type + '" Target="' + x(r.target) + '"' + (r.ext ? ' TargetMode="External"' : '') + '/>'; }).join('') + '</Relationships>'; }
    var iso = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    var files = [
      {name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>'
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
        + (L ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : '') + '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/word/footer2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
        + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>'},
      {name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>'},
      {name: 'word/document.xml', data: documentXml}, {name: 'word/styles.xml', data: styles}, {name: 'word/numbering.xml', data: numXml},
      {name: 'word/_rels/document.xml.rels', data: relsXml(mainRels.list)}, {name: 'word/footer1.xml', data: footerXml()}, {name: 'word/footer2.xml', data: footerXml()},
      {name: 'docProps/core.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>' + x(o.title || '') + '</dc:title><dc:creator>' + x(o.author || '') + '</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">' + iso + '</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">' + iso + '</dcterms:modified></cp:coreProperties>'},
      {name: 'docProps/app.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Shop Inventory &amp; Sales Manager</Application></Properties>'}
    ];
    if(L){ files.push({name: 'word/header1.xml', data: hdrXml}); files.push({name: 'word/_rels/header1.xml.rels', data: relsXml(headRels.list)}); }
    media.forEach(function(m){ files.push(m); });
    return zip(files);
  }

  // webp pictures (a browser can show them, Word cannot read them) are turned into png first; this is why docx() is a Promise
  function docx(o){
    return new Promise(function(resolve, reject){
      var html = String(o.html || ''), jobs = [], out = html;
      var re = /<img\b[^>]*\bsrc="(data:image\/webp;base64,[^"]+)"/gi, m, seen = {};
      while((m = re.exec(html))){ if(!seen[m[1]]){ seen[m[1]] = 1; jobs.push(m[1]); } }
      var L = o.letter && o.letter.logo && /^data:image\/webp/i.test(o.letter.logo) ? o.letter.logo : null; if(L) jobs.push(L);
      Promise.all(jobs.map(function(u){ return webpToPng(u); })).then(function(res){
        jobs.forEach(function(u, i){ if(res[i]) out = out.split(u).join(res[i]); });
        var o2 = {}; for(var k in o) o2[k] = o[k]; o2.html = out;
        if(L){ var idx = jobs.indexOf(L); o2.letter = {}; for(var k2 in o.letter) o2.letter[k2] = o.letter[k2]; o2.letter.logo = res[idx] || null; }
        try{ resolve(mkDocx(o2)); }catch(e){ reject(e); }
      }, reject);
    });
  }

  // ================= xlsx =================
  function xlsx(o){
    var grid = o.grid || [[]], fmt = o.fmt || {cells: {}, cw: {}, fz: 0}, cells = fmt.cells || {}, cw = fmt.cw || {};
    var E = o.engine || (typeof Sheet !== 'undefined' ? Sheet : null); if(!E) throw new Error('sheet.js is needed to write a spreadsheet');
    var ev = E.make(function(r, c){ return (grid[r] || [])[c]; });
    // the used area: anything typed, anything formatted
    var maxR = -1, maxC = -1;
    grid.forEach(function(row, r){ (row || []).forEach(function(v, c){ if(v !== '' && v != null){ if(r > maxR) maxR = r; if(c > maxC) maxC = c; } }); });
    Object.keys(cells).forEach(function(k){ var p = k.split(','); if(+p[0] > maxR) maxR = +p[0]; if(+p[1] > maxC) maxC = +p[1]; });
    Object.keys(cw).forEach(function(k){ if(+k > maxC) maxC = +k; });
    // styles are collected as they are met
    var fonts = ['<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>', '<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>'];
    var fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'], fillIx = {};
    var borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'], borderIx = {};
    var numFmts = [], nfIx = {}, xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'], xfIx = {};
    var NF = {kw: '"K"#,##0.00;-"K"#,##0.00', date: 'dd\\ mmm\\ yyyy', iso: 'yyyy\\-mm\\-dd'};
    function numFmtId(kind){
      if(kind === 'num') return 4; if(kind === 'pct') return 10;
      if(nfIx[kind] === undefined){ nfIx[kind] = 164 + numFmts.length; numFmts.push('<numFmt numFmtId="' + nfIx[kind] + '" formatCode="' + x(NF[kind]) + '"/>'); }
      return nfIx[kind];
    }
    function styleId(s, extraNf, wrap){   // s: a cell's gridFmt entry (or null); extraNf: 'iso' for a date that has no format of its own
      s = s || {};
      var nf = s.nf || extraNf || '', key = [s.b ? 1 : 0, s.al || '', s.bg || '', s.bd || '', nf, wrap ? 1 : 0].join('|');
      if(key === '0|||||0') return 0;
      if(xfIx[key] !== undefined) return xfIx[key];
      var fill = 0; if(s.bg){ if(fillIx[s.bg] === undefined){ fillIx[s.bg] = fills.length; fills.push('<fill><patternFill patternType="solid"><fgColor rgb="FF' + s.bg.slice(1).toUpperCase() + '"/><bgColor indexed="64"/></patternFill></fill>'); } fill = fillIx[s.bg]; }
      var bd = 0; if(s.bd){ if(borderIx[s.bd] === undefined){ borderIx[s.bd] = borders.length; var sd = function(ch, name){ return s.bd.indexOf(ch) >= 0 ? '<' + name + ' style="thin"><color auto="1"/></' + name + '>' : '<' + name + '/>'; }; borders.push('<border>' + sd('l', 'left') + sd('r', 'right') + sd('t', 'top') + sd('b', 'bottom') + '<diagonal/></border>'); } bd = borderIx[s.bd]; }
      var nid = nf ? numFmtId(nf) : 0, al = s.al ? ({l: 'left', c: 'center', r: 'right'})[s.al] : '';
      var xf = '<xf numFmtId="' + nid + '" fontId="' + (s.b ? 1 : 0) + '" fillId="' + fill + '" borderId="' + bd + '" xfId="0"' + (nid ? ' applyNumberFormat="1"' : '') + (s.b ? ' applyFont="1"' : '') + (fill ? ' applyFill="1"' : '') + (bd ? ' applyBorder="1"' : '')
        + ((al || wrap) ? ' applyAlignment="1"><alignment' + (al ? ' horizontal="' + al + '"' : '') + (wrap ? ' wrapText="1"' : '') + ' vertical="top"/></xf>' : '/>');
      xfIx[key] = xfs.length; xfs.push(xf); return xfIx[key];
    }
    var sst = [], sstIx = {};
    function sstId(t){ if(sstIx[t] === undefined){ sstIx[t] = sst.length; sst.push(t); } return sstIx[t]; }
    function colL(c){ return E.colName(c); }
    var rowsXml = [];
    for(var r = 0; r <= maxR; r++){
      var cx = '';
      for(var c = 0; c <= maxC; c++){
        var rawv = (grid[r] || [])[c], raw = rawv == null ? '' : String(rawv), s = cells[r + ',' + c] || null, ref = colL(c) + (r + 1);
        if(raw === ''){ if(s) cx += '<c r="' + ref + '" s="' + styleId(s) + '"/>'; continue; }
        var multiline = raw.indexOf('\n') >= 0;
        if(raw.charAt(0) === '='){
          var ex = E.toExcel ? E.toExcel(raw) : null;
          if(ex === null || ex === undefined){ cx += '<c r="' + ref + '" s="' + styleId(s, '', multiline) + '" t="s"><v>' + sstId(raw) + '</v></c>'; continue; }   // a formula that cannot be read is kept as the text it is
          var v = ev.value(r, c), sid = styleId(s);
          if(typeof v === 'number') cx += '<c r="' + ref + '" s="' + sid + '"><f>' + x(ex) + '</f><v>' + String(v) + '</v></c>';
          else if(typeof v === 'boolean') cx += '<c r="' + ref + '" s="' + sid + '" t="b"><f>' + x(ex) + '</f><v>' + (v ? 1 : 0) + '</v></c>';
          else if(E.isErr(v)) cx += '<c r="' + ref + '" s="' + sid + '" t="e"><f>' + x(ex) + '</f><v>' + (v === '#CIRC!' ? '#REF!' : (v === '#ERROR!' ? '#NAME?' : v)) + '</v></c>';
          else cx += '<c r="' + ref + '" s="' + sid + '" t="str"><f>' + x(ex) + '</f><v>' + x(v) + '</v></c>';
          continue;
        }
        var iso = E.isoSerial(raw.trim());
        if(iso !== null && !(s && (s.nf === 'num' || s.nf === 'kw' || s.nf === 'pct'))){ cx += '<c r="' + ref + '" s="' + styleId(s, s && s.nf === 'date' ? '' : 'iso') + '"><v>' + iso + '</v></c>'; continue; }   // a date is a real date, as the engine reads it
        var nlike = E.numLike(raw), keepText = /^-?0\d/.test(raw.trim()) || raw.replace(/[^0-9]/g, '').length > 15;   // 007 and long account numbers stay text
        if(nlike !== null && !keepText){ cx += '<c r="' + ref + '" s="' + styleId(s) + '"><v>' + String(nlike) + '</v></c>'; continue; }
        cx += '<c r="' + ref + '" s="' + styleId(s, '', multiline) + '" t="s"><v>' + sstId(raw) + '</v></c>';
      }
      if(cx) rowsXml.push('<row r="' + (r + 1) + '">' + cx + '</row>');
    }
    var cols = '';
    for(var cc = 0; cc <= maxC; cc++) if(cw[cc]) cols += '<col min="' + (cc + 1) + '" max="' + (cc + 1) + '" width="' + Math.max(2, Math.round(((cw[cc] - 5) / 7) * 100) / 100) + '" customWidth="1"/>';
    var dim = maxR >= 0 && maxC >= 0 ? 'A1:' + colL(maxC) + (maxR + 1) : 'A1';
    var sheetName = String(o.name || 'Sheet1').replace(/[\[\]:*?\/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Sheet1';
    var pane = fmt.fz ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' : '';
    var sheetXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="' + dim + '"/>'
      + '<sheetViews><sheetView workbookViewId="0" tabSelected="1">' + pane + '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"' + (fmt && Object.keys(cw).length ? '' : ' defaultColWidth="16"') + '/>' + (cols ? '<cols>' + cols + '</cols>' : '') + '<sheetData>' + rowsXml.join('') + '</sheetData><pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup orientation="landscape" paperSize="9"/></worksheet>';
    var stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + (numFmts.length ? '<numFmts count="' + numFmts.length + '">' + numFmts.join('') + '</numFmts>' : '')
      + '<fonts count="' + fonts.length + '">' + fonts.join('') + '</fonts><fills count="' + fills.length + '">' + fills.join('') + '</fills><borders count="' + borders.length + '">' + borders.join('') + '</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      + '<cellXfs count="' + xfs.length + '">' + xfs.join('') + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
    var sstXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="' + sst.length + '" uniqueCount="' + sst.length + '">' + sst.map(function(t){ return '<si><t xml:space="preserve">' + x(t) + '</t></si>'; }).join('') + '</sst>';
    var iso8 = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    return zip([
      {name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>'},
      {name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>'},
      {name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="20000" windowHeight="10000"/></bookViews><sheets><sheet name="' + x(sheetName) + '" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'},
      {name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>'},
      {name: 'xl/worksheets/sheet1.xml', data: sheetXml}, {name: 'xl/styles.xml', data: stylesXml}, {name: 'xl/sharedStrings.xml', data: sstXml},
      {name: 'docProps/core.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>' + x(o.title || '') + '</dc:title><dc:creator>' + x(o.author || '') + '</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">' + iso8 + '</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">' + iso8 + '</dcterms:modified></cp:coreProperties>'},
      {name: 'docProps/app.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Shop Inventory &amp; Sales Manager</Application></Properties>'}
    ]);
  }

  return {docx: docx, xlsx: xlsx, zip: zip, crc32: crc32, fileName: fileName, baseName: baseName, save: save, MIME: MIME, hex6: hex6};
})();
if(typeof module !== 'undefined' && module.exports) module.exports = Ooxml;
