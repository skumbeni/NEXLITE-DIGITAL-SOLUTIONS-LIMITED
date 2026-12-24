const Shifts = (function () {
'use strict';
const V = 1;
const TILL_RE = /^[A-HJ-KM-NP-Z2-9]{4}$/;
const TID_RE = /^[0-9a-f]{24}$/;
const SID_RE = /^[A-HJ-KM-NP-Z2-9]{4}-S[0-9]{4,9}$/;
const MAX_MONEY = 1e9;
const PAGE = 300, MAX_PAGES = 40;
const OVERLAP_MS = 60000;
const OPEN = 'open', CLOSE = 'close', AUDIT = 'audit';
const COLL = { open: 'shifts', close: 'shiftCloses', audit: 'tillAudit' };
const AID_RE = /^[A-HJ-KM-NP-Z2-9]{4}-A[0-9a-z]{9,16}$/;
const AUDIT_EVENTS = ['x_report', 'z_report', 'exit_ok', 'pin_fail', 'pin_lock'];
const isNum = x => typeof x === 'number' && isFinite(x);
const r2 = n => Math.round(n * 100) / 100;
const toC = n => Math.round((Number(n) || 0) * 100);
const localDay = t => { const d = t instanceof Date ? t : new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const str = (x, n) => (x == null ? '' : String(x)).slice(0, n);
function err(code, msg, extra) { const e = new Error(msg || code); e.code = code; if (extra) Object.assign(e, extra); return e; }
const arr = x => Array.isArray(x) ? x : (x && typeof x === 'object' ? Object.keys(x).sort((a, b) => a - b).map(k => x[k]) : []);
const idOf = (till, seq) => till + '-S' + String(seq).padStart(4, '0');
function openRecord(b, opts) {
opts = opts || {};
const at = Math.round(Number(b.at));
const dateOf = opts.dateOf || localDay;
const timeOf = opts.timeOf || (t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); });
const id = idOf(String(b.till), Number(b.seq));
return JSON.parse(JSON.stringify({
v: V, type: OPEN, id, shiftId: id, till: String(b.till), tillId: String(b.tillId), seq: Number(b.seq),
at, date: dateOf(at), time: timeOf(at),
cashier: str(b.cashier, 80), cashierRole: str(b.cashierRole, 20), float: r2(Number(b.float))
}));
}
function validateOpen(s) {
if (!s || typeof s !== 'object' || s.type !== OPEN) return 'not a shift record';
if (!SID_RE.test(String(s.id)) || s.id !== s.shiftId) return 'bad shift id';
if (!TILL_RE.test(String(s.till)) || String(s.id).slice(0, 4) !== s.till) return 'bad till code';
if (!TID_RE.test(String(s.tillId))) return 'bad till id';
if (!Number.isInteger(s.seq) || s.seq < 1 || Number(String(s.id).slice(6)) !== s.seq) return 'bad shift number';
if (!isNum(s.at) || s.at <= 0) return 'bad time';
if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.date)) || !/^\d{2}:\d{2}$/.test(String(s.time))) return 'bad date';
if (typeof s.cashier !== 'string' || !s.cashier || s.cashier.length > 80) return 'bad cashier';
if (typeof s.cashierRole !== 'string' || s.cashierRole.length > 20) return 'bad cashier role';
if (!isNum(s.float) || s.float < 0 || s.float > MAX_MONEY || toC(s.float) !== Math.round(s.float * 100)) return 'bad float';
return '';
}
const METHODS = ['cash', 'mtn', 'airtel', 'card'];
function closeRecord(b, opts) {
opts = opts || {};
const at = Math.round(Number(b.at));
const dateOf = opts.dateOf || localDay;
const timeOf = opts.timeOf || (t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); });
const by = {}; METHODS.forEach(m => { by[m] = r2(Number((b.byMethod || {})[m]) || 0); });
return JSON.parse(JSON.stringify({
v: V, type: CLOSE, id: String(b.shiftId), shiftId: String(b.shiftId), till: String(b.till), tillId: String(b.tillId),
at, date: dateOf(at), time: timeOf(at),
closedBy: str(b.closedBy, 80), closedByRole: str(b.closedByRole, 20), forced: !!b.forced,
float: r2(Number(b.float)), cashSales: r2(Number(b.cashSales)), cashOut: r2(Number(b.cashOut) || 0),
expectedCash: r2(Number(b.expectedCash)), countedCash: r2(Number(b.countedCash)), variance: r2(Number(b.variance)),
saleCount: Number(b.saleCount), total: r2(Number(b.total)), credit: r2(Number(b.credit)), byMethod: by,
firstReceipt: str(b.firstReceipt, 16), lastReceipt: str(b.lastReceipt, 16), note: str(b.note, 300)
}));
}
function validateClose(s) {
if (!s || typeof s !== 'object' || s.type !== CLOSE) return 'not a shift record';
if (!SID_RE.test(String(s.id)) || s.id !== s.shiftId) return 'bad shift id';
if (!TILL_RE.test(String(s.till)) || String(s.id).slice(0, 4) !== s.till) return 'bad till code';
if (!TID_RE.test(String(s.tillId))) return 'bad till id';
if (!isNum(s.at) || s.at <= 0) return 'bad time';
if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.date)) || !/^\d{2}:\d{2}$/.test(String(s.time))) return 'bad date';
if (typeof s.closedBy !== 'string' || !s.closedBy || s.closedBy.length > 80) return 'bad closer';
if (typeof s.closedByRole !== 'string' || s.closedByRole.length > 20) return 'bad closer role';
if (typeof s.forced !== 'boolean') return 'bad forced flag';
const money = ['float', 'cashSales', 'cashOut', 'expectedCash', 'countedCash', 'total', 'credit'];
for (const k of money) if (!isNum(s[k]) || s[k] < 0 || s[k] > MAX_MONEY) return 'bad ' + k;
if (!isNum(s.variance) || Math.abs(s.variance) > MAX_MONEY) return 'bad variance';
if (Math.max(0, toC(s.float) + toC(s.cashSales) - toC(s.cashOut)) !== toC(s.expectedCash)) return 'expected cash does not add up';
if (toC(s.countedCash) - toC(s.expectedCash) !== toC(s.variance)) return 'variance does not match the count';
if (!Number.isInteger(s.saleCount) || s.saleCount < 0) return 'bad sale count';
const by = s.byMethod;
if (!by || typeof by !== 'object') return 'bad payment totals';
for (const m of METHODS) if (!isNum(by[m]) || by[m] < 0) return 'bad payment totals';
if (toC(by.cash) !== toC(s.cashSales)) return 'cash total does not match';
if (typeof s.firstReceipt !== 'string' || typeof s.lastReceipt !== 'string' || typeof s.note !== 'string' || s.note.length > 300) return 'bad text field';
return '';
}
const auditId = (till, at, rnd) => till + '-A' + Math.round(at).toString(36).padStart(8, '0') + rnd;
function auditRecord(b, opts) {
opts = opts || {};
const at = Math.round(Number(b.at));
const dateOf = opts.dateOf || localDay;
const timeOf = opts.timeOf || (t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); });
const rnd = String(b.rnd == null ? '' : b.rnd).toLowerCase().replace(/[^0-9a-z]/g, '').slice(0, 4);
const o = {
v: V, type: AUDIT, id: auditId(String(b.till), at, rnd), till: String(b.till), tillId: String(b.tillId),
at, date: dateOf(at), time: timeOf(at), user: str(b.user, 80), role: str(b.role, 20), event: String(b.event)
};
if (b.shiftId) o.shiftId = str(b.shiftId, 24);
if (b.what) o.what = str(b.what, 40);
if (b.approver) o.approver = str(b.approver, 80);
if (b.note) o.note = str(b.note, 200);
return JSON.parse(JSON.stringify(o));
}
function validateAudit(s) {
if (!s || typeof s !== 'object' || s.type !== AUDIT) return 'not an audit record';
if (!AID_RE.test(String(s.id))) return 'bad audit id';
if (!TILL_RE.test(String(s.till)) || String(s.id).slice(0, 4) !== s.till) return 'bad till code';
if (!TID_RE.test(String(s.tillId))) return 'bad till id';
if (!isNum(s.at) || s.at <= 0) return 'bad time';
if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.date)) || !/^\d{2}:\d{2}$/.test(String(s.time))) return 'bad date';
if (typeof s.user !== 'string' || !s.user || s.user.length > 80) return 'bad user';
if (typeof s.role !== 'string' || s.role.length > 20) return 'bad role';
if (AUDIT_EVENTS.indexOf(s.event) < 0) return 'bad event';
if (s.shiftId !== undefined && !SID_RE.test(String(s.shiftId))) return 'bad shift id';
for (const [k, n] of [['what', 40], ['approver', 80], ['note', 200]]) if (s[k] !== undefined && (typeof s[k] !== 'string' || s[k].length > n)) return 'bad ' + k;
return '';
}
function forCloud(rec) { const o = Object.assign({}, rec, { createdAt: { '.sv': 'timestamp' } }); delete o.id; delete o.type; return o; }
function fromCloud(kind, id, o) {
if (!o || typeof o !== 'object') return { rec: null, createdAt: 0 };
const createdAt = isNum(o.createdAt) ? o.createdAt : 0;
const rec = Object.assign({}, o);
delete rec.createdAt;
rec.id = id; rec.type = kind;
if (kind === CLOSE) { ['firstReceipt', 'lastReceipt', 'note'].forEach(k => { if (rec[k] == null) rec[k] = ''; }); }
if (kind === OPEN && rec.cashierRole == null) rec.cashierRole = '';
if (kind === CLOSE && rec.closedByRole == null) rec.closedByRole = '';
if (kind === CLOSE && rec.byMethod) METHODS.forEach(m => { if (rec.byMethod[m] == null) rec.byMethod[m] = 0; });
if (kind === AUDIT && rec.role == null) rec.role = '';
const bad = kind === OPEN ? validateOpen(rec) : kind === CLOSE ? validateClose(rec) : validateAudit(rec);
return { rec: bad ? null : rec, createdAt };
}
function shiftsOf(events) {
const opens = new Map(), closes = new Map();
(events || []).forEach(e => { if (!e) return; if (e.type === OPEN) opens.set(e.shiftId, e); else if (e.type === CLOSE) closes.set(e.shiftId, e); });
const list = [];
opens.forEach((o, id) => list.push({ open: o, close: closes.get(id) || null }));
return list.sort((a, b) => (a.open.at - b.open.at) || a.open.id.localeCompare(b.open.id));
}
function openShiftOf(events, tillId) {
const open = shiftsOf(events).filter(s => !s.close && s.open.tillId === tillId);
return open.length ? open[open.length - 1] : null;
}
const cnt = s => (s && Number(s.n) > 0 ? Math.floor(Number(s.n)) : 1);
const cntAll = list => (list || []).reduce((a, s) => a + cnt(s), 0);
const promoOf = s => (s && Number(s.promoN) > 0 ? Math.floor(Number(s.promoN)) : 1);
function summary(open, sales, extra) {
extra = extra || {};
const mine = (sales || []).filter(s => s && s.shiftId === open.shiftId).sort((a, b) => (a.at - b.at) || a.id.localeCompare(b.id));
const by = {}; METHODS.forEach(m => { by[m] = 0; });
let total = 0, credit = 0;
mine.forEach(s => {
total += toC(s.total); credit += toC(s.balance);
arr(s.payments).forEach(p => { if (by[p.method] != null) by[p.method] += toC(p.amount); });
});
const out = toC(extra.out), fl = toC(open.float);
const expected = fl + by.cash - out;
const o = {};
METHODS.forEach(m => { o[m] = by[m] / 100; });
return {
shiftId: open.shiftId, saleCount: cntAll(mine), total: total / 100, credit: credit / 100, byMethod: o,
float: fl / 100, cashSales: by.cash / 100, cashOut: out / 100, expectedCash: Math.max(0, expected) / 100,
firstReceipt: mine.length ? mine[0].receiptNo : '', lastReceipt: mine.length ? mine[mine.length - 1].receiptNo : ''
};
}
const varianceOf = (sum, counted) => (toC(counted) - toC(sum.expectedCash)) / 100;
function itemsOf(sales) {
const m = new Map();
(sales || []).forEach(s => { if (s) arr(s.lines).forEach(l => {
const k = String(l.itemId) + (Number(l.factor) > 0 && Number(l.factor) !== 1 ? '|' + String(l.unit || '') : '');
const x = m.get(k) || { itemId: String(l.itemId), name: String(l.name || ''), unit: String(l.unit || ''), qty: 0, c: 0 };
x.qty = Math.round((x.qty + (Number(l.qty) || 0)) * 1000) / 1000;
x.c += toC(l.total);
m.set(k, x);
}); });
return Array.from(m.values()).map(x => ({ itemId: x.itemId, name: x.name, unit: x.unit, qty: x.qty, total: x.c / 100 }))
.sort((a, b) => (b.total - a.total) || a.name.localeCompare(b.name));
}
function returnsSummary(list) {
const by = {}; METHODS.forEach(m => { by[m] = 0; });
let voids = 0, refunds = 0, total = 0, credit = 0, money = 0;
(list || []).forEach(r => {
if (!r) return;
if (r.kind === 'void') voids++; else refunds++;
total += toC(r.total); credit += toC(r.creditApplied); money += toC(r.refunded);
arr(r.refunds).forEach(p => { if (by[p.method] != null) by[p.method] += toC(p.amount); });
});
const o = {}; METHODS.forEach(m => { o[m] = by[m] / 100; });
return { count: voids + refunds, voids, refunds, total: total / 100, credit: credit / 100, money: money / 100, byMethod: o };
}
function report(kind, open, sales, o) {
o = o || {};
if (kind !== 'X' && kind !== 'Z') throw err('BAD_KIND', 'A report is X or Z');
if (!open) throw err('NO_SHIFT', 'No shift to report on');
const mine = (sales || []).filter(s => s && s.shiftId === open.shiftId).sort((a, b) => (a.at - b.at) || a.id.localeCompare(b.id));
const items = itemsOf(mine);
const base = { kind, shiftId: open.shiftId, till: open.till, tillId: open.tillId, cashier: open.cashier, openedAt: open.at, openedDate: open.date, openedTime: open.time };
let r;
if (kind === 'Z') {
const c = o.close;
if (!c) throw err('NO_CLOSE', 'This shift is not closed yet');
const by = {}; METHODS.forEach(m => { by[m] = r2(Number((c.byMethod || {})[m]) || 0); });
r = Object.assign(base, {
closedAt: c.at, closedDate: c.date, closedTime: c.time, closedBy: c.closedBy, forced: !!c.forced,
saleCount: c.saleCount, total: c.total, credit: c.credit, byMethod: by,
float: c.float, cashSales: c.cashSales, cashOut: c.cashOut, expectedCash: c.expectedCash,
countedCash: c.countedCash, variance: c.variance, firstReceipt: c.firstReceipt, lastReceipt: c.lastReceipt, note: c.note || ''
});
} else {
const sm = summary(open, sales, { out: o.out });
r = Object.assign(base, {
takenAt: o.now || Date.now(), closedAt: null, closedBy: '', forced: false,
saleCount: sm.saleCount, total: sm.total, credit: sm.credit, byMethod: sm.byMethod,
float: sm.float, cashSales: sm.cashSales, cashOut: sm.cashOut, expectedCash: sm.expectedCash,
countedCash: null, variance: null, firstReceipt: sm.firstReceipt, lastReceipt: sm.lastReceipt, note: ''
});
}
let sumC = 0, qty = 0, change = 0, disc = 0, discN = 0, promo = 0, promoN = 0;
items.forEach(i => { sumC += toC(i.total); qty += i.qty; });
mine.forEach(s => {
change += toC(s.change);
const all = toC(s.discount), p = Math.min(all, toC(s.promoDiscount)), m = all - p;
if (m > 0) { disc += m; discN++; }
if (p > 0) { promo += p; promoN += promoOf(s); }
});
r.items = items;
r.qtyTotal = Math.round(qty * 1000) / 1000;
r.changeGiven = change / 100;
r.discountGiven = disc / 100;
r.discountCount = discN;
r.promoGiven = promo / 100;
r.promoCount = promoN;
r.itemsComplete = cntAll(mine) === r.saleCount && sumC === toC(r.total);
r.rt = returnsSummary((o.returns || []).filter(x => x && x.shiftId === open.shiftId));
r.netTotal = (toC(r.total) - toC(r.rt.total)) / 100;
return r;
}
function dayReport(date, events, sales, returns) {
const list = shiftsOf(events);
const rt = returnsSummary((returns || []).filter(x => x && x.date === date));
const day = (sales || []).filter(s => s && s.date === date);
const by = {}; METHODS.forEach(m => { by[m] = 0; });
let total = 0, credit = 0, change = 0, noShift = 0, disc = 0, discN = 0, promo = 0, promoN = 0;
day.forEach(s => {
total += toC(s.total); credit += toC(s.balance); change += toC(s.change);
const all = toC(s.discount), pr = Math.min(all, toC(s.promoDiscount)), man = all - pr;
if (man > 0) { disc += man; discN++; }
if (pr > 0) { promo += pr; promoN += promoOf(s); }
if (!s.shiftId) noShift += cnt(s);
arr(s.payments).forEach(p => { if (by[p.method] != null) by[p.method] += toC(p.amount); });
});
const row = x => ({
shiftId: x.open.shiftId, till: x.open.till, cashier: x.open.cashier, openedDate: x.open.date, openedTime: x.open.time,
closed: !!x.close, closedDate: x.close ? x.close.date : '', closedTime: x.close ? x.close.time : '',
closedBy: x.close ? x.close.closedBy : '', forced: x.close ? !!x.close.forced : false,
float: x.open.float, expectedCash: x.close ? x.close.expectedCash : null,
countedCash: x.close ? x.close.countedCash : null, variance: x.close ? x.close.variance : null
});
const dayOfShift = x => (x.close ? x.close.date : x.open.date);
const inDay = list.filter(x => dayOfShift(x) === date);
const rows = inDay.map(row);
const openNow = list.filter(x => !x.close);
let varC = 0, countedC = 0;
rows.forEach(r => { if (r.closed) { varC += toC(r.variance); countedC += toC(r.countedCash) - toC(r.float); } });
const o = {}; METHODS.forEach(m => { o[m] = by[m] / 100; });
return {
date, saleCount: cntAll(day), total: total / 100, credit: credit / 100, byMethod: o,
cashSales: by.cash / 100, nonCash: (by.mtn + by.airtel + by.card) / 100, changeGiven: change / 100, noShift,
discountGiven: disc / 100, discountCount: discN,
promoGiven: promo / 100, promoCount: promoN,
returns: rt, cashOut: rt.byMethod.cash, netTotal: (total - toC(rt.total)) / 100,
shifts: rows, openToday: openNow.filter(x => x.open.date === date).map(row), openEarlier: openNow.filter(x => x.open.date < date).map(row),
shiftVariance: varC / 100, counted: countedC / 100, items: itemsOf(day)
};
}
function auditEntries(events, sales, returns, o) {
o = o || {};
const money = typeof o.money === 'function' ? o.money : (n => (Number(n) || 0).toFixed(2));
const out = [];
const add = (id, at, date, time, user, role, action, entity, detail) => {
if (!isNum(at) || at <= 0) return;
out.push({ id, ts: new Date(at).toISOString(), date: String(date || ''), time: String(time || ''), user: user ? String(user) : '\u2014', role: role ? String(role) : '', action, entity, detail, src: 'till' });
};
const opens = new Map();
(events || []).forEach(e => { if (e && e.type === OPEN) opens.set(e.shiftId, e); });
const who = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
(events || []).forEach(e => {
if (!e) return;
if (e.type === OPEN) {
add('T:open:' + e.id, e.at, e.date, e.time, e.cashier, e.cashierRole, 'OPEN', 'Till Shift',
e.shiftId + ' \u00B7 Till ' + e.till + ' \u00B7 Float: ' + money(e.float));
} else if (e.type === CLOSE) {
const op = opens.get(e.shiftId), v = Number(e.variance) || 0;
const vs = toC(v) === 0 ? 'balanced' : v < 0 ? 'SHORT ' + money(-v) : 'OVER ' + money(v);
add('T:close:' + e.id, e.at, e.date, e.time, e.closedBy, e.closedByRole, 'CLOSE', 'Till Shift',
e.shiftId + ' \u00B7 Expected: ' + money(e.expectedCash) + ' \u00B7 Counted: ' + money(e.countedCash) + ' \u00B7 ' + vs
+ (e.forced ? ' \u00B7 FORCED: closed by ' + e.closedBy + (op ? ' for ' + op.cashier + '\u2019s shift' : '') : '')
+ (e.note ? ' \u00B7 Note: ' + e.note : ''));
} else if (e.type === AUDIT) {
const sh = e.shiftId ? ' \u00B7 Shift: ' + e.shiftId : '', nt = e.note ? ' \u00B7 ' + e.note : '';
if (e.event === 'x_report') add('T:audit:' + e.id, e.at, e.date, e.time, e.user, e.role, 'REPORT', 'X Report', 'X report taken' + sh + nt);
else if (e.event === 'z_report') add('T:audit:' + e.id, e.at, e.date, e.time, e.user, e.role, 'REPORT', 'Z Report', (e.what === 'copy' ? 'Z report reprinted (COPY)' : 'Z report shown') + sh + nt);
else if (e.event === 'exit_ok') add('T:audit:' + e.id, e.at, e.date, e.time, e.user, e.role, 'APPROVE', 'Till Exit PIN',
(e.approver || 'A manager') + ' allowed ' + e.user + ' to ' + (e.what || 'leave the till') + sh + nt);
else if (e.event === 'pin_fail') add('T:audit:' + e.id, e.at, e.date, e.time, e.user, e.role, 'DENY', 'Manager PIN', 'Wrong PIN typed to ' + (e.what || 'unlock the pad') + sh + nt);
else if (e.event === 'pin_lock') add('T:audit:' + e.id, e.at, e.date, e.time, e.user, e.role, 'DENY', 'Manager PIN', 'PIN pad locked after too many wrong PINs (to ' + (e.what || 'unlock the pad') + ')' + sh + nt);
}
});
(sales || []).forEach(s => {
if (!s) return;
const all = toC(s.discount), man = all - Math.min(all, toC(s.promoDiscount));
if (!(man > 0)) return;
const base = toC(s.total) + man, gross = base / 100, pct = Math.round(man / base * 10000) / 100;
const by = String(s.discountBy || '');
add('T:disc:' + s.id, s.at, s.date, s.time, s.cashier, s.cashierRole, 'DISCOUNT', 'Till Sale',
(s.receiptNo || s.id) + ' \u00B7 ' + money(man / 100) + ' off ' + money(gross) + ' (' + pct + '%) \u00B7 Allowed by: ' + (by || '\u2014') + (by && !who(by, s.cashier) ? ' (manager PIN)' : '')
+ (s.discountReason ? ' \u00B7 Reason: ' + s.discountReason : ''));
});
(sales || []).forEach(s => {
if (!s || s.priceLevel !== 'wholesale') return;
const lines = Array.isArray(s.lines) ? s.lines.filter(l => l && l.level === 'wholesale') : [];
if (!lines.length) return;
const savedC = lines.reduce((a, l) => a + Math.round(((Number(l.listPrice) || 0) - (Number(l.price) || 0)) * (Number(l.qty) || 0) * 100), 0);
const by = String(s.priceLevelBy || ''), cust = by.indexOf('Customer: ') === 0;
add('T:whl:' + s.id, s.at, s.date, s.time, s.cashier, s.cashierRole, 'WHOLESALE', 'Till Sale',
(s.receiptNo || s.id) + ' \u00B7 Wholesale prices on ' + lines.length + (lines.length === 1 ? ' line' : ' lines') + ' \u00B7 ' + money(savedC / 100) + ' below retail \u00B7 Allowed by: '
+ (cust ? 'wholesale customer ' + by.slice(10) : (by || '\u2014') + (by && !who(by, s.cashier) ? ' (manager PIN)' : '')));
});
(returns || []).forEach(r => {
if (!r) return;
const isVoid = r.kind === 'void';
add('T:ret:' + r.id, r.at, r.date, r.time, r.cashier, r.cashierRole, isVoid ? 'VOID' : 'REFUND', 'Till Sale',
r.id + ' on sale ' + r.saleId + ' \u00B7 ' + money(r.total) + (isVoid ? ' (whole sale)' : ' (' + (r.lineCount || '?') + ' line' + (r.lineCount === 1 ? '' : 's') + ')')
+ ' \u00B7 Reason: ' + (r.reason || '\u2014') + ' \u00B7 Allowed by: ' + (r.approvedBy || '\u2014')
+ (Number(r.refunded) > 0 ? ' \u00B7 Paid back: ' + money(r.refunded) : '') + (Number(r.creditApplied) > 0 ? ' \u00B7 Off customer balance: ' + money(r.creditApplied) : '')
+ (r.note ? ' \u00B7 ' + r.note : ''));
});
return out.sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
}
function memAdapter() {
const ev = new Map(), outbox = new Map(), meta = new Map();
const K = (d, kind, id) => d + '|' + kind + '|' + id;
const clone = x => JSON.parse(JSON.stringify(x));
return {
async add(d, kind, rec) {
if (ev.has(K(d, kind, rec.id))) throw err('EXISTS', 'This shift record is already saved');
ev.set(K(d, kind, rec.id), clone(rec));
outbox.set(K(d, kind, rec.id), { d, kind, id: rec.id, tries: 0, err: '' });
},
async all(d) { const o = []; ev.forEach((r, k) => { if (k.startsWith(d + '|')) o.push(clone(r)); }); return o; },
async addMany(d, recs, queue) {
let n = 0;
recs.forEach(rec => {
const k = K(d, rec.type, rec.id);
if (ev.has(k)) return;
ev.set(k, clone(rec));
if (queue) outbox.set(k, { d, kind: rec.type, id: rec.id, tries: 0, err: '' });
n++;
});
return n;
},
async get(d, kind, id) { const r = ev.get(K(d, kind, id)); return r ? clone(r) : null; },
async outbox(d) { const o = []; outbox.forEach(q => { if (q.d === d) o.push({ kind: q.kind, id: q.id, tries: q.tries, err: q.err }); }); return o; },
async unqueue(d, kind, id) { outbox.delete(K(d, kind, id)); },
async bump(d, kind, id, e) { const q = outbox.get(K(d, kind, id)); if (q) { q.tries++; q.err = String(e || ''); } },
async getMeta(k) { return meta.has(k) ? meta.get(k) : null; },
async setMeta(k, v) { meta.set(k, v); },
};
}
function idbAdapter(idb) {
idb = idb || (typeof indexedDB !== 'undefined' ? indexedDB : null);
let dbp = null;
function open() {
if (dbp) return dbp;
if (!idb) return Promise.reject(err('STORAGE', 'IndexedDB is not available'));
dbp = new Promise((res, rej) => {
let q;
try { q = idb.open('mdm_shifts', 1); } catch (e) { dbp = null; return rej(err('STORAGE', 'Could not open the shift store')); }
q.onupgradeneeded = () => {
const db = q.result;
db.createObjectStore('ev', { keyPath: 'k' }).createIndex('depot', 'depot');
db.createObjectStore('outbox', { keyPath: 'k' }).createIndex('depot', 'depot');
db.createObjectStore('meta', { keyPath: 'k' });
};
q.onsuccess = () => { const db = q.result; db.onversionchange = () => { try { db.close(); } catch (e) {} dbp = null; }; res(db); };
q.onerror = () => { dbp = null; rej(err('STORAGE', 'Could not open the shift store')); };
});
return dbp;
}
const wait = tx => new Promise((res, rej) => {
tx.oncomplete = () => res();
tx.onerror = () => rej(tx.error || err('STORAGE', 'Could not save'));
tx.onabort = () => rej(tx.error || err('STORAGE', 'Could not save'));
});
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error || err('STORAGE', 'Could not read')); });
function tx(db, names, mode) {
try { return db.transaction(names, mode, { durability: 'strict' }); } catch (e) { return db.transaction(names, mode); }
}
const K = (d, kind, id) => d + '|' + kind + '|' + id;
return {
async add(d, kind, rec) {
const db = await open(), t = tx(db, ['ev', 'outbox'], 'readwrite'), k = K(d, kind, rec.id);
let dup = false;
const a = t.objectStore('ev').add({ k, depot: d, kind, id: rec.id, rec });
a.onerror = e => { dup = true; e.preventDefault(); try { t.abort(); } catch (x) {} };
t.objectStore('outbox').put({ k, depot: d, kind, id: rec.id, tries: 0, err: '' });
try { await wait(t); } catch (e) { throw dup ? err('EXISTS', 'This shift record is already saved') : (e && e.code ? e : err('STORAGE', 'Could not save the shift')); }
},
async all(d) {
const db = await open(), rows = await req(tx(db, ['ev'], 'readonly').objectStore('ev').index('depot').getAll(d));
return rows.map(x => x.rec);
},
async get(d, kind, id) {
const db = await open(), r = await req(tx(db, ['ev'], 'readonly').objectStore('ev').get(K(d, kind, id)));
return r ? r.rec : null;
},
async addMany(d, recs, queue) {
if (!recs.length) return 0;
const db = await open(), t = tx(db, queue ? ['ev', 'outbox'] : ['ev'], 'readwrite');
let n = 0;
recs.forEach(rec => {
const k = K(d, rec.type, rec.id);
const a = t.objectStore('ev').add({ k, depot: d, kind: rec.type, id: rec.id, rec });
a.onsuccess = () => { n++; if (queue) t.objectStore('outbox').put({ k, depot: d, kind: rec.type, id: rec.id, tries: 0, err: '' }); };
a.onerror = ev => { const e = a.error; if (e && e.name==='ConstraintError') { ev.preventDefault(); ev.stopPropagation(); } };
});
await wait(t);
return n;
},
async outbox(d) {
const db = await open(), rows = await req(tx(db, ['outbox'], 'readonly').objectStore('outbox').index('depot').getAll(d));
return rows.map(q => ({ kind: q.kind, id: q.id, tries: q.tries || 0, err: q.err || '' }));
},
async unqueue(d, kind, id) { const db = await open(), t = tx(db, ['outbox'], 'readwrite'); t.objectStore('outbox').delete(K(d, kind, id)); await wait(t); },
async bump(d, kind, id, e) {
const db = await open(), t = tx(db, ['outbox'], 'readwrite'), s = t.objectStore('outbox'), k = K(d, kind, id);
const g = s.get(k);
g.onsuccess = () => { const q = g.result; if (q) { q.tries = (q.tries || 0) + 1; q.err = String(e || ''); s.put(q); } };
await wait(t);
},
async getMeta(k) { const db = await open(), r = await req(tx(db, ['meta'], 'readonly').objectStore('meta').get(k)); return r ? r.v : null; },
async setMeta(k, v) { const db = await open(), t = tx(db, ['meta'], 'readwrite'); t.objectStore('meta').put({ k, v }); await wait(t); },
};
}
function create(env) {
const A = env.adapter || idbAdapter();
const depot = () => String(env.depotKey() || '');
const need = () => { const d = depot(); if (!d) throw err('NO_DEPOT', 'No depot yet'); return d; };
async function all() { return (await A.all(need())).sort((a, b) => (a.at - b.at) || String(a.id).localeCompare(String(b.id)) || (a.type < b.type ? -1 : 1)); }
async function pending() { return (await A.outbox(need())).length; }
async function current(tillId) { return openShiftOf(await all(), tillId); }
async function open(till, who, floatAmt, now) {
const d = need();
if (!till || !till.code || !till.tillId || !till.registered) throw err('NOT_REGISTERED', 'This till has not claimed its code yet');
const f = Number(floatAmt);
if (!isNum(f) || f < 0 || f > MAX_MONEY) throw err('BAD_FLOAT', 'Type the float as an amount, 0 or more');
const events = await all();
const mineOpen = openShiftOf(events, till.tillId);
if (mineOpen) throw err('ALREADY_OPEN', 'This till already has an open shift', { shift: mineOpen });
const seq = 1 + events.filter(e => e.type === OPEN && e.till === till.code).reduce((m, e) => Math.max(m, e.seq), 0);
const rec = openRecord({ till: till.code, tillId: till.tillId, seq, at: now || Date.now(), cashier: who.username, cashierRole: who.role, float: f }, env.opts);
const bad = validateOpen(rec);
if (bad) throw err('INVALID', 'The shift is not valid: ' + bad);
try { await A.add(d, OPEN, rec); }
catch (e) {
if (e && e.code === 'EXISTS') { const again = openShiftOf(await all(), till.tillId); if (again) throw err('ALREADY_OPEN', 'This till already has an open shift', { shift: again }); }
throw e;
}
return rec;
}
async function close(shift, sales, count, who, note, extra, now) {
const d = need();
const c = Number(count);
if (!isNum(c) || c < 0 || c > MAX_MONEY) throw err('BAD_COUNT', 'Type the cash you counted, 0 or more');
const events = await all();
const live = shiftsOf(events).find(s => s.open.shiftId === shift.open.shiftId);
if (!live) throw err('NO_SHIFT', 'That shift is not on this phone');
if (live.close) throw err('ALREADY_CLOSED', 'That shift is already closed', { shift: live });
const sum = summary(live.open, sales, extra);
const rec = closeRecord(Object.assign({}, sum, {
at: now || Date.now(), till: live.open.till, tillId: live.open.tillId,
closedBy: who.username, closedByRole: who.role, forced: String(who.username).toLowerCase() !== String(live.open.cashier).toLowerCase(),
countedCash: r2(c), variance: varianceOf(sum, c), note
}), env.opts);
const bad = validateClose(rec);
if (bad) throw err('INVALID', 'The close is not valid: ' + bad);
try { await A.add(d, CLOSE, rec); }
catch (e) { if (e && e.code === 'EXISTS') throw err('ALREADY_CLOSED', 'That shift is already closed'); throw e; }
return rec;
}
async function log(till, who, event, extra, now) {
const d = need();
if (!till || !till.code || !till.tillId || !till.registered) throw err('NOT_REGISTERED', 'This till has not claimed its code yet');
if (!who || !who.username) throw err('NO_USER', 'Nobody is signed in');
const x = extra || {};
for (let attempt = 0; attempt < 3; attempt++) {
const rnd = env.opts && typeof env.opts.rand === 'function' ? env.opts.rand() : Math.random().toString(36).slice(2, 5).padEnd(3, '0');
const rec = auditRecord({ till: till.code, tillId: till.tillId, at: now || Date.now(), user: who.username, role: who.role, event,
shiftId: x.shiftId, what: x.what, approver: x.approver, note: x.note, rnd }, env.opts);
const bad = validateAudit(rec);
if (bad) throw err('INVALID', 'The audit entry is not valid: ' + bad);
try { await A.add(d, AUDIT, rec); return rec; }
catch (e) { if (!(e && e.code === 'EXISTS')) throw e; }
}
throw err('EXISTS', 'Could not find a free audit number');
}
async function push(cloud) {
const rank = k => (k === OPEN ? 0 : k === CLOSE ? 1 : 2);
const d = need(), queue = (await A.outbox(d)).sort((a, b) => rank(a.kind) - rank(b.kind));
let sent = 0, lastErr = '';
for (const q of queue) {
const rec = await A.get(d, q.kind, q.id);
if (!rec) { await A.unqueue(d, q.kind, q.id); continue; }
const path = 'depots/' + d + '/' + COLL[q.kind] + '/' + q.id;
try { await cloud.putIfAbsent(path, forCloud(rec)); await A.unqueue(d, q.kind, q.id); sent++; continue; }
catch (e) {
const c = (e && e.code) || 'error';
if (c === 'NETWORK' || c === 'NO_AUTH') { lastErr = c; break; }
let there = null;
try { there = await cloud.get(path); } catch (e2) { lastErr = (e2 && e2.code) || 'error'; if (lastErr === 'NETWORK' || lastErr === 'NO_AUTH') break; await A.bump(d, q.kind, q.id, lastErr); continue; }
if (there && typeof there === 'object' && there.tillId === rec.tillId && there.at === rec.at) { await A.unqueue(d, q.kind, q.id); sent++; }
else { lastErr = c; await A.bump(d, q.kind, q.id, c); }
}
}
return { sent, left: (await A.outbox(d)).length, error: lastErr };
}
async function pullKind(cloud, kind) {
const d = need(), ck = 'cursor:' + kind + ':' + d;
let cursor = Number(await A.getMeta(ck)) || 0, start = cursor ? Math.max(0, cursor - OVERLAP_MS) : 0, added = 0, bad = 0;
for (let page = 0; page < MAX_PAGES; page++) {
const res = await cloud.query('depots/' + d + '/' + COLL[kind], 'orderBy=' + encodeURIComponent('"createdAt"') + '&startAt=' + start + '&limitToFirst=' + PAGE);
const ids = res && typeof res === 'object' ? Object.keys(res) : [];
if (!ids.length) break;
const good = []; let maxC = start;
ids.forEach(id => {
const x = fromCloud(kind, id, res[id]);
if (x.rec) good.push(x.rec); else bad++;
if (x.createdAt > maxC) maxC = x.createdAt;
});
added += await A.addMany(d, good, false);
if (maxC > cursor) cursor = maxC;
if (ids.length < PAGE || maxC <= start) break;
start = maxC;
}
await A.setMeta(ck, cursor);
return { added, bad };
}
async function pull(cloud) {
const a = await pullKind(cloud, OPEN), b = await pullKind(cloud, CLOSE), c = await pullKind(cloud, AUDIT);
return { added: a.added + b.added + c.added, bad: a.bad + b.bad + c.bad };
}
return { all, pending, current, open, close, log, push, pull };
}
return { V, SID_RE, AID_RE, METHODS, AUDIT_EVENTS, openRecord, closeRecord, auditRecord, validateOpen, validateClose, validateAudit, forCloud, fromCloud, shiftsOf, openShiftOf, summary, varianceOf, itemsOf, report, dayReport, returnsSummary, auditEntries, create, memAdapter, idbAdapter };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Shifts;