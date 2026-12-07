// sheet.js: the spreadsheet engine shared by index.html (Books) and pos.html (the till's read-only Documents reader).
// WHY A SHARED FILE: the Books sheet and the till must show the same figures for the same sheet, so there is ONE engine (the way sales.js is the one ledger code).
// It is pure: it never touches the page, the grid or storage, and it never uses eval or Function. A formula is read by a tokenizer and a parser into a tree, then worked out.
// WHAT IT KNOWS: + - * / ^ % & ( ) = <> < > <= >=, A1 and $A$1 cells, A1:B5 ranges, numbers, "text", TRUE / FALSE, and these functions:
//   SUM AVERAGE (AVG) MIN MAX COUNT COUNTA ROUND ABS IF IFERROR SUMIF COUNTIF VLOOKUP TODAY.
// ERRORS ARE VALUES, and they travel: #DIV/0! (divided by zero), #REF! (a cell that does not exist), #NAME? (a function or name it does not know), #VALUE! (words where a number is needed),
//   #N/A (a lookup found nothing), #CIRC! (a formula that depends on itself), #ERROR! (a formula it cannot read), #NUM! (a number too big or not valid).
// DATES: a date cell holds text 'yyyy-mm-dd' (that is what Books keeps). In sums, comparisons, lookups and arithmetic such text counts as a date NUMBER (the day count used by Excel:
//   2026-12-01 is 46358), so TODAY()-A2 is the days since A2 and A2+30 is 30 days later. TODAY() is the day number of today on this phone.
// Booleans: a comparison gives true or false, shown TRUE / FALSE; in arithmetic they count 1 and 0.
// This file also holds the rules for how a value LOOKS in a cell with a number format (Number, Kwacha, Percent, Date) and how typing into such a cell is tidied: show(), entry().
var Sheet = (function(){
  'use strict';
  var MAXR = 10000, MAXC = 702;   // the biggest sheet: rows 1..10000, columns A..ZZ
  var MAXRANGE = 10000;           // cells in one range
  var ERRS = {
    '#DIV/0!': 'Divided by zero',
    '#REF!':   'A cell that does not exist',
    '#NAME?':  'A function or name the sheet does not know',
    '#VALUE!': 'The wrong kind of value, for example words where a number is needed',
    '#N/A':    'A lookup found no match',
    '#CIRC!':  'The formula depends on its own cell, directly or through other cells',
    '#ERROR!': 'The formula could not be read',
    '#NUM!':   'A number that is too big or not valid'
  };
  function isErr(v){ return typeof v === 'string' && Object.prototype.hasOwnProperty.call(ERRS, v); }
  function fail(code){ return {code: code}; }

  // ---------- columns and dates ----------
  function colIndex(s){ s = String(s).toUpperCase(); var n = 0; for(var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64); return n - 1; }
  function colName(i){ var s = ''; i++; while(i > 0){ var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  var EPOCH = Date.UTC(1899, 11, 30), DAY = 86400000, MAXSER = Math.round((Date.UTC(2999, 11, 31) - EPOCH) / DAY);
  var MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  function isoOk(y, m, d){
    if(!(y >= 1900 && y <= 2999 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false;
    var t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  }
  function pad2(n){ return (n < 10 ? '0' : '') + n; }
  function iso(y, m, d){ return y + '-' + pad2(m) + '-' + pad2(d); }
  function isoSerial(s){   // 'yyyy-mm-dd' -> the day number, or null when it is not a real date
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s)); if(!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3]; if(!isoOk(y, mo, d)) return null;
    return Math.round((Date.UTC(y, mo - 1, d) - EPOCH) / DAY);
  }
  function serialIso(n){   // a day number -> 'yyyy-mm-dd', or '' when it is not a date
    n = Math.floor(Number(n)); if(!isFinite(n) || n < 1 || n > MAXSER) return '';
    var t = new Date(EPOCH + n * DAY); return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  function todaySerial(){ var d = new Date(); return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - EPOCH) / DAY); }   // this phone's own date, not UTC
  function isoShow(s){   // 'yyyy-mm-dd' -> '01 Dec 2026'; anything else ''
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s).trim()); if(!m) return '';
    var y = +m[1], mo = +m[2], d = +m[3];
    return isoOk(y, mo, d) ? pad2(d) + ' ' + MON[mo - 1] + ' ' + y : '';
  }
  function parseDate(s){   // what a person types -> 'yyyy-mm-dd', or null. Day first, as in Zambia: 1/12/2026 is the 1st of December.
    s = String(s == null ? '' : s).trim(); var m;
    if((m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/.exec(s))){ var y1 = +m[1], mo1 = +m[2], d1 = +m[3]; return isoOk(y1, mo1, d1) ? iso(y1, mo1, d1) : null; }
    if((m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2}|\d{4})$/.exec(s))){ var d2 = +m[1], mo2 = +m[2], y2 = m[3].length === 2 ? 2000 + (+m[3]) : +m[3]; return isoOk(y2, mo2, d2) ? iso(y2, mo2, d2) : null; }
    if((m = /^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/.exec(s))){
      var mo3 = 0, nm = m[2].slice(0, 3).toLowerCase();
      for(var k = 0; k < 12; k++) if(MON[k].toLowerCase() === nm) mo3 = k + 1;
      var d3 = +m[1], y3 = +m[3];
      return (mo3 && isoOk(y3, mo3, d3)) ? iso(y3, mo3, d3) : null;
    }
    return null;
  }

  // ---------- plain values ----------
  var NUMRE = /^\s*-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i;
  function plain(s){ if(NUMRE.test(s)){ var n = Number(s); if(isFinite(n)) return n; } return s; }   // what a cell holds -> a number when it is only a number
  function numLike(v){   // a number, or text that is only a number -> the number; anything else null
    if(typeof v === 'number') return isFinite(v) ? v : null;
    if(typeof v === 'string' && NUMRE.test(v)){ var n = Number(v); return isFinite(n) ? n : null; }
    return null;
  }
  function norm(v){ if(typeof v === 'string'){ var d = isoSerial(v.trim()); if(d !== null) return d; } return v; }   // for comparing and matching: a date is a number
  function num(v){   // for arithmetic
    if(typeof v === 'number') return v;
    if(typeof v === 'boolean') return v ? 1 : 0;
    if(v === '' || v == null) return 0;
    if(isErr(v)) throw fail(v);
    var s = String(v), p = plain(s); if(typeof p === 'number') return p;
    var d = isoSerial(s.trim()); if(d !== null) return d;
    throw fail('#VALUE!');
  }
  function txt(v){ if(typeof v === 'number') return String(parseFloat(v.toPrecision(15))); if(typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'; return v == null ? '' : String(v); }
  function truthy(v){
    if(typeof v === 'boolean') return v;
    if(typeof v === 'number') return v !== 0;
    if(v === '' || v == null) return false;
    var u = String(v).toUpperCase(); if(u === 'TRUE') return true; if(u === 'FALSE') return false;
    if(isErr(v)) throw fail(v);
    var p = plain(String(v)); if(typeof p === 'number') return p !== 0;
    throw fail('#VALUE!');
  }
  // Excel's order: blank counts as 0 against a number and as empty text against text; numbers < text < booleans
  function cmp(a, b){
    a = norm(a); b = norm(b);
    if(a === '' && typeof b === 'number') a = 0; else if(b === '' && typeof a === 'number') b = 0;
    else if(a === '' && typeof b === 'boolean') a = false; else if(b === '' && typeof a === 'boolean') b = false;
    var rk = function(x){ return typeof x === 'number' ? 0 : (typeof x === 'string' ? 1 : 2); };
    var ra = rk(a), rb = rk(b); if(ra !== rb) return ra < rb ? -1 : 1;
    if(ra === 0) return a < b ? -1 : (a > b ? 1 : 0);
    if(ra === 1){ var x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : (x > y ? 1 : 0); }
    return a === b ? 0 : (a ? 1 : -1);
  }
  function round(x, d){   // half away from zero, the way Excel rounds; 1.005 to 2 places is 1.01
    if(!isFinite(x) || Math.abs(x) >= 1e15 || d > 15 || d < -15) return x;
    var sg = x < 0 ? -1 : 1, a = Math.abs(x);
    return sg * Number(Math.round(Number(a + 'e' + d)) + 'e' + (-d));
  }

  // ---------- tokens ----------
  function tokenize(s){
    var T = [], i = 0, n = s.length, m;
    while(i < n){
      var ch = s.charAt(i);
      if(ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r'){ i++; continue; }
      var st = i;
      if(ch === '"'){
        var j = i + 1, out = '';
        for(;;){ if(j >= n) throw fail('#ERROR!'); if(s.charAt(j) === '"'){ if(s.charAt(j + 1) === '"'){ out += '"'; j += 2; continue; } break; } out += s.charAt(j++); }
        T.push({t: 'str', v: out, a: st, b: j + 1}); i = j + 1; continue;
      }
      if(ch === '#'){
        m = /^#(?:DIV\/0!|REF!|NAME\?|VALUE!|N\/A|CIRC!|ERROR!|NUM!)/i.exec(s.slice(i)); if(!m) throw fail('#ERROR!');
        T.push({t: 'err', v: m[0].toUpperCase(), a: st, b: st + m[0].length}); i += m[0].length; continue;
      }
      if(/[0-9.]/.test(ch)){
        m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i)); if(!m) throw fail('#ERROR!');
        T.push({t: 'num', v: Number(m[0]), a: st, b: st + m[0].length}); i += m[0].length; continue;
      }
      if(/[$A-Za-z_]/.test(ch)){
        m = /^[$A-Za-z_][$A-Za-z0-9_.]*/.exec(s.slice(i)); var w = m[0], end = i + w.length, k = end;
        while(k < n && (s.charAt(k) === ' ' || s.charAt(k) === '\t')) k++;
        if(s.charAt(k) === '('){ T.push({t: 'fn', v: w, a: st, b: end}); i = end; continue; }
        var rm = /^(\$?)([A-Za-z]{1,2})(\$?)(\d{1,5})$/.exec(w);
        if(rm){ T.push({t: 'ref', ac: !!rm[1], col: rm[2].toUpperCase(), ar: !!rm[3], row: +rm[4], a: st, b: end}); i = end; continue; }
        var u = w.toUpperCase();
        if(u === 'TRUE' || u === 'FALSE'){ T.push({t: 'bool', v: u === 'TRUE', a: st, b: end}); i = end; continue; }
        T.push({t: 'name', v: w, a: st, b: end}); i = end; continue;
      }
      var two = s.substr(i, 2);
      if(two === '<>' || two === '<=' || two === '>='){ T.push({t: 'op', v: two, a: st, b: st + 2}); i += 2; continue; }
      if('+-*/^%&=<>(),:'.indexOf(ch) >= 0){ T.push({t: 'op', v: ch, a: st, b: st + 1}); i++; continue; }
      throw fail('#ERROR!');
    }
    return T;
  }

  // ---------- the parser: tokens -> a tree ----------
  function parse(s){
    var T = tokenize(s), i = 0;
    function isOp(o){ return T[i] && T[i].t === 'op' && T[i].v === o; }
    function cmpE(){
      var a = cat();
      while(T[i] && T[i].t === 'op' && ['=', '<>', '<', '>', '<=', '>='].indexOf(T[i].v) >= 0){ var o = T[i++].v; a = {k: 'bin', o: o, a: a, b: cat()}; }
      return a;
    }
    function cat(){ var a = add(); while(isOp('&')){ i++; a = {k: 'bin', o: '&', a: a, b: add()}; } return a; }
    function add(){ var a = mul(); while(isOp('+') || isOp('-')){ var o = T[i++].v; a = {k: 'bin', o: o, a: a, b: mul()}; } return a; }
    function mul(){ var a = pow(); while(isOp('*') || isOp('/')){ var o = T[i++].v; a = {k: 'bin', o: o, a: a, b: pow()}; } return a; }
    function pow(){ var a = un(); while(isOp('^')){ i++; a = {k: 'bin', o: '^', a: a, b: un()}; } return a; }
    function un(){ if(isOp('-')){ i++; return {k: 'neg', x: un()}; } if(isOp('+')){ i++; return un(); } return post(); }
    function post(){ var a = prim(); while(isOp('%')){ i++; a = {k: 'pct', x: a}; } return a; }
    function ref(t){ return {r: t.row - 1, c: colIndex(t.col)}; }
    function prim(){
      var t = T[i++]; if(!t) throw fail('#ERROR!');
      if(t.t === 'num') return {k: 'num', v: t.v};
      if(t.t === 'str') return {k: 'str', v: t.v};
      if(t.t === 'err') return {k: 'err', v: t.v};
      if(t.t === 'bool') return {k: 'bool', v: t.v};
      if(t.t === 'name') return {k: 'name'};
      if(t.t === 'op' && t.v === '('){ var x = cmpE(); if(!isOp(')')) throw fail('#ERROR!'); i++; return x; }
      if(t.t === 'fn'){
        if(!isOp('(')) throw fail('#ERROR!'); i++;
        var args = [];
        if(!isOp(')')){ for(;;){ args.push(cmpE()); if(isOp(',')){ i++; continue; } break; } }
        if(!isOp(')')) throw fail('#ERROR!'); i++;
        return {k: 'call', name: t.v.toUpperCase(), args: args};
      }
      if(t.t === 'ref'){
        if(isOp(':') && T[i + 1] && T[i + 1].t === 'ref'){ var u = T[i + 1]; i += 2; var a = ref(t), b = ref(u); return {k: 'range', r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c)}; }
        var q = ref(t); return {k: 'ref', r: q.r, c: q.c};
      }
      throw fail('#ERROR!');
    }
    var tree = cmpE(); if(i < T.length) throw fail('#ERROR!');
    return tree;
  }
  var PARSED = new Map();
  function parseCached(s){
    if(PARSED.has(s)){ var hit = PARSED.get(s); if(hit.err) throw hit.err; return hit.tree; }
    var tree; try{ tree = parse(s); }catch(e){ if(PARSED.size > 3000) PARSED.clear(); PARSED.set(s, {err: e && e.code ? e : fail('#ERROR!')}); throw (e && e.code ? e : fail('#ERROR!')); }
    if(PARSED.size > 3000) PARSED.clear();
    PARSED.set(s, {tree: tree}); return tree;
  }

  // ---------- criteria (SUMIF, COUNTIF and the Books filter) ----------
  function criterion(c){   // what is typed as a criterion -> a test for one cell value
    c = norm(c);
    if(typeof c === 'boolean') return function(v){ return v === c; };
    if(typeof c === 'number') return function(v){ var x = norm(v); return typeof x === 'number' && x === c; };
    c = String(c == null ? '' : c);
    var m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(c), op = m[1] || '=', rest = m[2];
    if(rest === ''){
      if(op === '=') return function(v){ return v === '' || v == null; };
      if(op === '<>') return function(v){ return !(v === '' || v == null); };
      return function(){ return false; };
    }
    var pn = plain(rest), rnum = null;
    if(typeof pn === 'number') rnum = pn; else { var d = isoSerial(rest.trim()); if(d !== null) rnum = d; }
    if(rnum !== null){
      return function(v){
        var x = norm(v), isn = typeof x === 'number';
        if(op === '=') return isn && x === rnum;
        if(op === '<>') return !(isn && x === rnum);
        if(!isn) return false;
        return op === '<' ? x < rnum : (op === '>' ? x > rnum : (op === '<=' ? x <= rnum : x >= rnum));
      };
    }
    var low = rest.toLowerCase(), re = null;
    if(/[*?]/.test(low)) re = new RegExp('^' + low.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
    return function(v){
      if(typeof v !== 'string') return op === '<>';
      var s = v.toLowerCase();
      if(op === '=') return re ? re.test(s) : s === low;
      if(op === '<>') return re ? !re.test(s) : s !== low;
      return op === '<' ? s < low : (op === '>' ? s > low : (op === '<=' ? s <= low : s >= low));
    };
  }

  // ---------- the evaluator ----------
  // make(getRaw) -> {value(r,c), raw(r,c)}. getRaw(r,c) gives what a cell holds (a string). One evaluator keeps what it has worked out, so make a new one after any change.
  function make(getRaw, opts){
    opts = opts || {};
    var cache = new Map(), busy = new Set();
    var today = opts.today || todaySerial;
    function raw(r, c){ if(r < 0 || c < 0 || r >= MAXR || c >= MAXC) return ''; var v = getRaw(r, c); return v == null ? '' : v; }
    function value(r, c){
      if(r < 0 || c < 0 || r >= MAXR || c >= MAXC) return '';
      var key = r + ',' + c; if(cache.has(key)) return cache.get(key);
      var rw = raw(r, c), v;
      if(rw === '') v = '';
      else {
        var s = String(rw);
        if(s.charAt(0) !== '=') v = plain(s);
        else {
          if(busy.has(key)) return '#CIRC!';
          busy.add(key);
          try{ v = fin(ev(parseCached(s.slice(1)))); }
          catch(e){ v = (e && e.code) || '#ERROR!'; }
          busy['delete'](key);
        }
      }
      cache.set(key, v); return v;
    }
    function fin(v){ if(typeof v === 'number'){ if(!isFinite(v)) throw fail('#NUM!'); return v === 0 ? 0 : v; } return v === undefined ? '' : v; }
    function rangeOf(n){   // a range node -> its values, row by row
      if(!n || n.k !== 'range') throw fail('#VALUE!');
      if(n.r2 >= MAXR || n.c2 >= MAXC) throw fail('#REF!');
      var rows = n.r2 - n.r1 + 1, cols = n.c2 - n.c1 + 1;
      if(rows * cols > MAXRANGE) throw fail('#REF!');
      var vals = [];
      for(var r = n.r1; r <= n.r2; r++) for(var c = n.c1; c <= n.c2; c++) vals.push(value(r, c));
      return {vals: vals, rows: rows, cols: cols, r1: n.r1, c1: n.c1};
    }
    function items(args){   // every argument as values: ranges give their cells, anything else its value
      var out = [];
      args.forEach(function(a){ if(a.k === 'range') rangeOf(a).vals.forEach(function(v){ out.push({v: v, rng: true}); }); else out.push({v: ev(a), rng: false}); });
      return out;
    }
    function numbers(its){   // for SUM, AVERAGE, MIN, MAX: inside a range only numbers and dates count; a direct argument must be a number
      var out = [];
      its.forEach(function(it){
        if(isErr(it.v)) throw fail(it.v);
        if(it.rng){ var x = norm(it.v); if(typeof x === 'number') out.push(x); }
        else out.push(num(it.v));
      });
      return out;
    }
    function arity(args, lo, hi){ if(args.length < lo || args.length > hi) throw fail('#ERROR!'); }
    function ev(n){
      switch(n.k){
        case 'num': case 'str': case 'bool': return n.v;
        case 'err': throw fail(n.v);
        case 'name': throw fail('#NAME?');
        case 'range': throw fail('#VALUE!');
        case 'ref': { if(n.r >= MAXR || n.c >= MAXC) throw fail('#REF!'); var v = value(n.r, n.c); if(isErr(v)) throw fail(v); return v; }
        case 'neg': return -num(ev(n.x));
        case 'pct': return num(ev(n.x)) / 100;
        case 'bin': {
          var o = n.o, a = ev(n.a), b = ev(n.b);
          if(o === '&') return txt(a) + txt(b);
          if(o === '=' || o === '<>' || o === '<' || o === '>' || o === '<=' || o === '>='){
            var c = cmp(a, b);
            return o === '=' ? c === 0 : (o === '<>' ? c !== 0 : (o === '<' ? c < 0 : (o === '>' ? c > 0 : (o === '<=' ? c <= 0 : c >= 0))));
          }
          var x = num(a), y = num(b);
          if(o === '+') return x + y; if(o === '-') return x - y; if(o === '*') return x * y;
          if(o === '/'){ if(y === 0) throw fail('#DIV/0!'); return x / y; }
          return Math.pow(x, y);
        }
        case 'call': return call(n.name, n.args);
      }
      throw fail('#ERROR!');
    }
    function call(name, args){
      var its, nums, k;
      switch(name){
        case 'SUM': its = items(args); nums = numbers(its); return nums.reduce(function(p, q){ return p + q; }, 0);
        case 'AVERAGE': case 'AVG': nums = numbers(items(args)); if(!nums.length) throw fail('#DIV/0!'); return nums.reduce(function(p, q){ return p + q; }, 0) / nums.length;
        case 'MIN': nums = numbers(items(args)); return nums.length ? Math.min.apply(null, nums) : 0;
        case 'MAX': nums = numbers(items(args)); return nums.length ? Math.max.apply(null, nums) : 0;
        case 'COUNT': {
          var cn = 0;
          items(args).forEach(function(it){
            if(isErr(it.v)) return;
            if(it.rng){ if(typeof norm(it.v) === 'number') cn++; }
            else { try{ num(it.v); cn++; }catch(e){} }
          });
          return cn;
        }
        case 'COUNTA': return items(args).filter(function(it){ return it.v !== '' && it.v != null; }).length;
        case 'ROUND': { arity(args, 1, 2); var x = num(ev(args[0])), d = args[1] ? Math.trunc(num(ev(args[1]))) : 0; return round(x, d); }
        case 'ABS': arity(args, 1, 1); return Math.abs(num(ev(args[0])));
        case 'IF': { arity(args, 2, 3); var cond = truthy(ev(args[0])); return cond ? ev(args[1]) : (args[2] ? ev(args[2]) : false); }
        case 'IFERROR': {
          arity(args, 2, 2);
          try{ var r = ev(args[0]); if(isErr(r)) return ev(args[1]); return r; }
          catch(e){ if(e && e.code) return ev(args[1]); throw e; }
        }
        case 'TODAY': arity(args, 0, 0); return today();
        case 'COUNTIF': case 'SUMIF': {
          if(name === 'COUNTIF') arity(args, 2, 2); else arity(args, 2, 3);
          var R = rangeOf(args[0]), test = criterion(ev(args[1])), S = (name === 'SUMIF' && args[2]) ? rangeOf(args[2]) : null, total = 0;
          for(k = 0; k < R.vals.length; k++){
            if(!test(R.vals[k])) continue;
            if(name === 'COUNTIF'){ total++; continue; }
            var sv = S ? value(S.r1 + Math.floor(k / R.cols), S.c1 + (k % R.cols)) : R.vals[k];
            if(isErr(sv)) throw fail(sv);
            var sn = norm(sv); if(typeof sn === 'number') total += sn;
          }
          return total;
        }
        case 'VLOOKUP': {
          arity(args, 3, 4);
          var L = ev(args[0]), T = rangeOf(args[1]), ci = Math.trunc(num(ev(args[2])));
          if(ci < 1) throw fail('#VALUE!'); if(ci > T.cols) throw fail('#REF!');
          var approx = args[3] ? truthy(ev(args[3])) : false;   // exact match unless TRUE is given: an approximate match on an unsorted list gives a wrong answer without warning
          if(L === '' || L == null) throw fail('#N/A');
          var hit = -1, wild = null, Ln = norm(L);
          if(!approx && typeof Ln === 'string' && /[*?]/.test(Ln)) wild = criterion(Ln);
          for(k = 0; k < T.rows; k++){
            var key = T.vals[k * T.cols];
            if(key === '' || isErr(key)) continue;
            if(approx){ if(cmp(key, L) <= 0) hit = k; else break; }
            else if(wild ? wild(key) : (cmp(key, L) === 0)){ hit = k; break; }
          }
          if(hit < 0) throw fail('#N/A');
          var res = value(T.r1 + hit, T.c1 + ci - 1); if(isErr(res)) throw fail(res);
          return res;
        }
      }
      throw fail('#NAME?');
    }
    return {value: value, raw: raw};
  }

  // ---------- moving a formula (copy, paste, fill, sort) ----------
  // The same formula as if it were copied dr rows down and dc columns right: A1 becomes A2, $A$1 stays, and a reference pushed off the sheet becomes #REF!. Anything that is not a formula is returned as it is.
  function shift(formula, dr, dc){
    var s = String(formula == null ? '' : formula);
    if(s.charAt(0) !== '=') return s;
    var body = s.slice(1), T;
    try{ T = tokenize(body); }catch(e){ return s; }   // a formula that cannot be read is copied exactly as typed
    var out = '', pos = 0;
    T.forEach(function(t){
      if(t.t !== 'ref') return;
      var r = t.row - 1 + (t.ar ? 0 : dr), c = colIndex(t.col) + (t.ac ? 0 : dc);
      out += body.slice(pos, t.a);
      out += (r < 0 || c < 0 || r >= MAXR || c >= MAXC) ? '#REF!' : ((t.ac ? '$' : '') + colName(c) + (t.ar ? '$' : '') + (r + 1));
      pos = t.b;
    });
    return '=' + out + body.slice(pos);
  }

  // ---------- for Excel ----------
  // The formula as an Excel file must hold it (no leading =), or null when this engine cannot read it (such a formula is kept as plain text in a file: Excel would refuse it).
  // Two differences are made explicit so Excel works the formula out the way this engine does: AVG becomes AVERAGE, and a VLOOKUP with three arguments gets FALSE as the fourth (this engine matches exactly; Excel's default is approximate).
  function toExcel(formula){
    var s = String(formula == null ? '' : formula);
    if(s.charAt(0) !== '=') return null;
    var body = s.slice(1), T;
    try{ T = tokenize(body); parse(body); }catch(e){ return null; }
    var edits = [];
    T.forEach(function(t, i){
      if(t.t !== 'fn') return;
      var nm = t.v.toUpperCase();
      if(nm === 'AVG'){ edits.push({a: t.a, b: t.b, s: 'AVERAGE'}); return; }
      if(nm !== 'VLOOKUP') return;
      var j = i + 1; if(!(T[j] && T[j].t === 'op' && T[j].v === '(')) return;
      var depth = 0, commas = 0;
      for(var k = j; k < T.length; k++){
        var u = T[k]; if(u.t !== 'op') continue;
        if(u.v === '(') depth++;
        else if(u.v === ')'){ depth--; if(depth === 0){ if(commas === 2) edits.push({a: u.a, b: u.a, s: ',FALSE'}); break; } }
        else if(u.v === ',' && depth === 1) commas++;
      }
    });
    edits.sort(function(p, q){ return p.a - q.a; });
    var out = '', pos = 0;
    edits.forEach(function(e){ out += body.slice(pos, e.a) + e.s; pos = e.b; });
    return out + body.slice(pos);
  }

  // ---------- how a value looks ----------
  function display(v){
    if(v === null || v === undefined || v === '') return '';
    if(typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if(typeof v === 'number') return parseFloat(v.toPrecision(8)).toString();
    return String(v);
  }
  function fmtNum(n, dp){
    var s = Math.abs(n).toLocaleString('en-US', {minimumFractionDigits: dp, maximumFractionDigits: dp});
    return ((n < 0 && /[1-9]/.test(s)) ? '-' : '') + s;   // no minus sign in front of 0.00
  }
  function show(v, nf){   // the text a cell shows: v is what the cell holds, or a formula's result; nf is 'num', 'kw', 'pct', 'date' or empty
    if(nf === 'date'){
      var d = (typeof v === 'number') ? serialIso(v) : '';
      if(d) return isoShow(d);
      d = isoShow(v); return d || display(v);
    }
    if(nf === 'num' || nf === 'kw' || nf === 'pct'){
      var n = numLike(v); if(n === null) return display(v);
      if(nf === 'num') return fmtNum(n, 2);
      if(nf === 'pct') return fmtNum(n * 100, 2) + '%';
      var t = fmtNum(Math.abs(n), 2);
      return ((n < 0 && /[1-9]/.test(t)) ? '-' : '') + 'K' + t;
    }
    return display(v);
  }
  function entry(text, nf){   // what was typed into a cell with a number format -> the tidier value to keep, or null (keep it as typed)
    var s = String(text == null ? '' : text).trim();
    if(!s || s.charAt(0) === '=') return null;
    if(nf === 'date') return parseDate(s);
    if(nf !== 'num' && nf !== 'kw' && nf !== 'pct') return null;
    var x = s, tidied = false, pct = false;
    if(nf === 'kw'){ var y = x.replace(/^(-?)\s*(?:ZMW|ZK|K)\s*/i, '$1'); if(y !== x){ x = y; tidied = true; } }
    if(/%$/.test(x)){ pct = true; x = x.slice(0, -1).trim(); tidied = true; }
    if(/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(x)){ x = x.replace(/,/g, ''); tidied = true; }   // 1,200.50 -> 1200.50 (a comma anywhere else is left alone: it may be a decimal comma)
    if(!/^-?(\d+\.?\d*|\.\d+)$/.test(x)) return null;
    var n = Number(x); if(!isFinite(n)) return null;
    if(nf === 'pct' && !pct && Math.abs(n) >= 1){ n = n / 100; tidied = true; }   // in a Percent cell 25 means 25%, as in Excel; 0.25 is already a fraction
    else if(pct) n = n / 100;
    if(!tidied) return null;
    return String(parseFloat(n.toPrecision(12)));
  }

  return {
    make: make, shift: shift, toExcel: toExcel, criterion: criterion, cmp: cmp, isErr: isErr, errHint: function(c){ return ERRS[c] || ''; },
    colIndex: colIndex, colName: colName, MAXR: MAXR, MAXC: MAXC,
    isoSerial: isoSerial, serialIso: serialIso, today: todaySerial, isoShow: isoShow, parseDate: parseDate,
    plain: plain, numLike: numLike, norm: norm, display: display, fmtNum: fmtNum, show: show, entry: entry
  };
})();
if(typeof module !== 'undefined' && module.exports) module.exports = Sheet;
