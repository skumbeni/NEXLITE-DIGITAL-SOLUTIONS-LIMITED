const Sales = (function () {
'use strict';
const V = 1;
const ID_RE = /^[A-HJ-KM-NP-Z2-9]{4}-[0-9]{6,9}$/;
const TILL_RE = /^[A-HJ-KM-NP-Z2-9]{4}$/;
const TID_RE = /^[0-9a-f]{24}$/;
const SID_RE = /^[A-HJ-KM-NP-Z2-9]{4}-S[0-9]{4,9}$/;
const STATUS = ['paid', 'partial', 'credit'];
const METHODS = ['cash', 'mtn', 'airtel', 'card'];
const MAX_LINES = 200, MAX_PAYMENTS = 20;
const PAGE = 300, MAX_PAGES = 40;
const OVERLAP_MS = 60000;
const PROMO_BY = 'Promotion';
const WHOLESALE = 'wholesale';
const PROMO_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const FACTOR_MAX = 100000;
const BATCH_NAME = 'TILL SALES';
const isNum = x => typeof x === 'number' && isFinite(x);
const localDay = t => { const d = t instanceof Date ? t : new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const r2 = n => Math.round(n * 100) / 100;
const r3 = n => Math.round(n * 1000) / 1000;
const toC = n => Math.round((Number(n) || 0) * 100);
const str = (x, n) => (x == null ? '' : String(x)).slice(0, n);
function err(code, msg) { const e = new Error(msg || code); e.code = code; return e; }
const arr = x => Array.isArray(x) ? x : (x && typeof x === 'object' ? Object.keys(x).sort((a, b) => a - b).map(k => x[k]) : []);
const fOf = l => (l && isNum(l.factor) && l.factor > 0) ? l.factor : 1;
const baseQty = l => { const f = fOf(l), q = Number(l && l.qty) || 0; return f === 1 ? q : r3(q * f); };
function unitList(item, basePrice, wholeBase) {
item = item || {};
const bp = Number(basePrice) || 0, wb = Number(wholeBase) > 0 ? Number(wholeBase) : 0, alts = [], seen = new Set();
const wpOf = (retail, raw) => { const w = isNum(raw) && raw > 0 ? r2(raw) : 0; return w > 0 && w < retail ? w : 0; };
let baseName = str(item.unit, 40).trim();
seen.add(baseName.toUpperCase());
arr(item.units).forEach(u => {
if (!u) return;
const name = str(u.name, 40).trim(), f = Number(u.factor);
if (!name || seen.has(name.toUpperCase()) || !isNum(f) || !(f > 0) || f === 1 || f > FACTOR_MAX || Math.abs(f * 1000 - Math.round(f * 1000)) > 1e-6) return;
seen.add(name.toUpperCase());
const own = isNum(Number(u.price)) && Number(u.price) > 0, price = own ? r2(Number(u.price)) : r2(bp * f);
const ownW = isNum(Number(u.wprice)) && Number(u.wprice) > 0;
alts.push({ name, factor: f, barcode: str(u.barcode, 48), price, wprice: wpOf(price, ownW ? Number(u.wprice) : wb * f), isBase: false, own });
});
if (!baseName && alts.length) baseName = 'EACH';
return [{ name: baseName, factor: 1, barcode: str(item.barcode, 48), price: r2(bp), wprice: wpOf(r2(bp), wb), isBase: true, own: true }].concat(alts);
}
function toRecord(b, opts) {
opts = opts || {};
const at = Math.round(Number(b.at));
const dateOf = opts.dateOf || localDay;
const timeOf = opts.timeOf || (t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); });
const rec = {
v: V, id: String(b.receiptNo), receiptNo: String(b.receiptNo), tillId: String(b.tillId), till: String(b.till), seq: Number(b.seq),
at, date: dateOf(at), time: timeOf(at),
cashier: str(b.cashier, 80), cashierRole: str(b.cashierRole, 20),
shiftId: str(b.shiftId, 24),
lines: arr(b.lines).map(l => {
const o = {
itemId: str(l.itemId, 80), kind: l.kind === 'commodity' ? 'commodity' : 'item', name: str(l.name, 200), unit: str(l.unit, 40),
qty: Number(l.qty), price: Number(l.price), total: Number(l.total)
};
const d = Number(l.discount);
if (isNum(d) && d > 0) o.discount = d;
const fc = Number(l.factor);
if (o.kind === 'item' && isNum(fc) && fc > 0 && fc !== 1) { o.factor = fc; o.base = str(l.base, 40); }
const pd = Number(l.promoDiscount);
if (isNum(pd) && pd > 0 && l.promoId) { o.promoDiscount = pd; o.promoId = str(l.promoId, 40); o.promoName = str(l.promoName, 60); }
const lp = Number(l.listPrice);
if (l.level === WHOLESALE && isNum(lp) && lp > o.price) { o.level = WHOLESALE; o.listPrice = lp; }
return o;
}),
lineCount: Number(b.lineCount), qtyTotal: Number(b.qtyTotal), total: Number(b.total),
payments: arr(b.payments).map(p => {
const o = { method: String(p.method), label: str(p.label, 40), amount: Number(p.amount), ref: str(p.ref, 100) };
if (isNum(Number(p.tendered)) && p.tendered != null) o.tendered = Number(p.tendered);
return o;
}),
amountPaid: Number(b.amountPaid), change: Number(b.change), balance: Number(b.balance),
creditStatus: String(b.creditStatus), customerId: str(b.customerId, 80), customerName: str(b.customerName, 200)
};
if (!rec.shiftId) delete rec.shiftId;
const dsum = rec.lines.reduce((a, l) => a + toC(l.discount), 0);
const psum = rec.lines.reduce((a, l) => a + toC(l.promoDiscount), 0);
if (dsum > 0) {
rec.discount = dsum / 100;
const onlyOffers = psum === dsum;
rec.discountBy = str(b.discountBy, 80) || (onlyOffers ? PROMO_BY : '');
rec.discountReason = str(b.discountReason, 60) || (onlyOffers ? Array.from(new Set(rec.lines.filter(l => l.promoName).map(l => l.promoName))).join(', ').slice(0, 60) : '');
}
if (psum > 0) rec.promoDiscount = psum / 100;
if (b.priceLevel === WHOLESALE && rec.lines.some(l => l.level)) { rec.priceLevel = WHOLESALE; rec.priceLevelBy = str(b.priceLevelBy, 80); }
return JSON.parse(JSON.stringify(rec));
}
function validate(s) {
if (!s || typeof s !== 'object') return 'not a record';
if (!ID_RE.test(String(s.id)) || s.id !== s.receiptNo) return 'bad receipt number';
if (!TILL_RE.test(String(s.till)) || String(s.receiptNo).slice(0, 4) !== s.till) return 'bad till code';
if (!TID_RE.test(String(s.tillId))) return 'bad till id';
if (!Number.isInteger(s.seq) || s.seq < 1 || Number(String(s.receiptNo).slice(5)) !== s.seq) return 'bad sequence';
if (!isNum(s.at) || s.at <= 0) return 'bad time';
if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.date)) || !/^\d{2}:\d{2}$/.test(String(s.time))) return 'bad date';
if (typeof s.cashier !== 'string' || s.cashier.length > 80) return 'bad cashier';
if (s.shiftId !== undefined && (!SID_RE.test(String(s.shiftId)) || String(s.shiftId).slice(0, 4) !== s.till)) return 'bad shift id';
const lines = s.lines;
if (!Array.isArray(lines) || !lines.length || lines.length > MAX_LINES) return 'bad lines';
let sum = 0, qty = 0, dsum = 0, psum = 0;
for (const l of lines) {
if (!l || typeof l.itemId !== 'string' || !l.itemId || l.itemId.length > 80) return 'bad item id';
if (l.kind !== 'item' && l.kind !== 'commodity') return 'bad item kind';
if ((l.kind === 'commodity') !== /^com:./.test(l.itemId)) return 'item kind does not match its id';
if (typeof l.name !== 'string' || !l.name || l.name.length > 200) return 'bad item name';
if (l.factor !== undefined || l.base !== undefined) {
if (l.kind !== 'item') return 'only stock items are sold in several units';
if (!isNum(l.factor) || !(l.factor > 0) || l.factor > FACTOR_MAX || Math.abs(l.factor * 1000 - Math.round(l.factor * 1000)) > 1e-6) return 'bad unit size';
if (typeof l.base !== 'string' || !l.base || l.base.length > 40) return 'bad base unit';
}
if (!isNum(l.qty) || !(l.qty > 0) || !isNum(l.price) || l.price < 0 || !isNum(l.total) || l.total < 0) return 'bad line amounts';
if (l.level !== undefined || l.listPrice !== undefined) {
if (l.level !== WHOLESALE) return 'bad price level';
if (!isNum(l.listPrice) || !(l.listPrice > l.price) || !twoDp(l.listPrice)) return 'a wholesale line needs the retail price, and it must be higher than the price charged';
}
const dsc = l.discount === undefined ? 0 : l.discount;
if (!isNum(dsc) || dsc < 0 || Math.abs(dsc * 100 - Math.round(dsc * 100)) > 1e-6) return 'bad line discount';
const gross = r2(l.price * l.qty);
if (dsc > gross + 0.005) return 'a line discount is more than the line';
if (Math.abs(l.total - r2(gross - dsc)) > 0.005) return dsc ? 'line total does not match price × qty less the discount' : 'line total does not match price × qty';
if (l.promoDiscount !== undefined) {
const pd = l.promoDiscount;
if (!isNum(pd) || !(pd > 0) || Math.abs(pd * 100 - Math.round(pd * 100)) > 1e-6) return 'bad line promotion';
if (pd > dsc + 0.005) return 'a line promotion is more than the line discount';
if (typeof l.promoId !== 'string' || !PROMO_ID_RE.test(l.promoId)) return 'bad promotion id';
if (typeof l.promoName !== 'string' || !l.promoName || l.promoName.length > 60) return 'bad promotion name';
psum += toC(pd);
} else if (l.promoId !== undefined || l.promoName !== undefined) return 'a promotion needs its amount';
sum += toC(l.total); qty += l.qty; dsum += toC(dsc);
}
if (!isNum(s.total) || toC(s.total) !== sum) return 'total does not match the lines';
const hd = s.discount === undefined ? 0 : s.discount;
if (!isNum(hd) || hd < 0 || toC(hd) !== dsum) return 'discount does not match the lines';
const hp = s.promoDiscount === undefined ? 0 : s.promoDiscount;
if (!isNum(hp) || hp < 0 || toC(hp) !== psum) return 'promotion total does not match the lines';
if (hd > 0) {
if (typeof s.discountBy !== 'string' || !s.discountBy || s.discountBy.length > 80) return 'a discount needs the person who allowed it';
if (typeof s.discountReason !== 'string' || s.discountReason.length > 60) return 'bad discount reason';
}
if (s.priceLevel !== undefined || s.priceLevelBy !== undefined) {
if (s.priceLevel !== WHOLESALE) return 'bad price level';
if (typeof s.priceLevelBy !== 'string' || !s.priceLevelBy || s.priceLevelBy.length > 80) return 'wholesale prices need the person who allowed them';
if (!lines.some(l => l.level === WHOLESALE)) return 'a wholesale basket needs a wholesale line';
}
if (s.lineCount !== lines.length) return 'bad line count';
if (!isNum(s.qtyTotal) || Math.abs(s.qtyTotal - r3(qty)) > 0.0015) return 'bad quantity total';
const pays = s.payments === undefined ? [] : s.payments;
if (!Array.isArray(pays) || pays.length > MAX_PAYMENTS) return 'bad payments';
let paid = 0;
for (const p of pays) {
if (!p || METHODS.indexOf(p.method) < 0 || !isNum(p.amount) || p.amount < 0) return 'bad payment';
paid += toC(p.amount);
}
if (!isNum(s.amountPaid) || !isNum(s.balance) || !isNum(s.change) || s.amountPaid < 0 || s.balance < 0 || s.change < 0) return 'bad money';
if (toC(s.amountPaid) !== paid) return 'payments do not add up to the amount paid';
if (toC(s.amountPaid) + toC(s.balance) !== toC(s.total)) return 'paid + balance does not match the total';
if (STATUS.indexOf(s.creditStatus) < 0) return 'bad payment status';
const want = s.balance <= 0 ? 'paid' : (s.amountPaid > 0 ? 'partial' : 'credit');
if (s.creditStatus !== want) return 'payment status does not match the money';
if (typeof s.customerId !== 'string' || typeof s.customerName !== 'string') return 'bad customer';
if (s.balance > 0 && !s.customerId) return 'an unpaid balance needs a customer';
return '';
}
function forCloud(rec) { const o = Object.assign({}, rec, { createdAt: { '.sv': 'timestamp' } }); delete o.id; return o; }
function fromCloud(id, o) {
if (!o || typeof o !== 'object') return { rec: null, createdAt: 0 };
const createdAt = isNum(o.createdAt) ? o.createdAt : 0;
const rec = Object.assign({}, o);
delete rec.createdAt;
rec.id = id;
rec.lines = arr(rec.lines);
if (rec.payments !== undefined) rec.payments = arr(rec.payments);
if (rec.payments === undefined || !rec.payments.length) rec.payments = [];
['customerId', 'customerName', 'cashierRole'].forEach(k => { if (rec[k] == null) rec[k] = ''; });
if (rec.discount !== undefined && rec.discountReason == null) rec.discountReason = '';
rec.lines.forEach(l => { if (l && l.unit == null) l.unit = ''; });
rec.payments.forEach(p => { if (p && p.ref == null) p.ref = ''; });
return { rec: validate(rec) ? null : rec, createdAt };
}
function netPrice(l) {
const q = Number(l.qty), d = Number(l.discount);
return d > 0 && q > 0 ? (Number(l.total) || 0) / q : Number(l.price) || 0;
}
const DISC_MAX_PCT = 90;
function discountPolicy(depotInfo) {
const di = depotInfo || {};
const pct = (v, d, hi) => { const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN); return isFinite(n) && n >= 0 && n <= hi ? n : d; };
const cap = Math.round(pct(di.discountCapPct, 5, DISC_MAX_PCT) * 100);
const max = Math.round(pct(di.discountMaxPct, 20, DISC_MAX_PCT) * 100);
return { on: di.discountOn === true, capBP: cap, maxBP: Math.max(cap, max) };
}
const pctText = bp => String(Math.round(bp) / 100);
function discountSplit(grossC, kind, value) {
const out = grossC.map(() => 0), G = grossC.reduce((a, g) => a + g, 0), v = Number(value);
if (!out.length || !(v > 0) || !(G > 0)) return { lines: out, total: 0 };
if (kind === 'pct') {
const bp = Math.round(Math.min(v, 100) * 100);
grossC.forEach((g, i) => { const x = g * bp; out[i] = (x - (x % 10000)) / 10000; });
} else {
const D = Math.min(Math.round(v * 100), G), Gb = BigInt(G), Db = BigInt(D);
const q = grossC.map(g => (BigInt(g) * Db) / Gb), rem = grossC.map((g, i) => BigInt(g) * Db - q[i] * Gb);
let spare = D - q.reduce((a, x) => a + Number(x), 0);
grossC.forEach((g, i) => { out[i] = Number(q[i]); });
grossC.map((g, i) => i).sort((a, b) => (rem[a] === rem[b] ? a - b : (rem[a] > rem[b] ? -1 : 1))).forEach(i => { if (spare > 0 && out[i] < grossC[i]) { out[i]++; spare--; } });
}
return { lines: out, total: out.reduce((a, x) => a + x, 0) };
}
function discountJudge(p) {
const pol = p.policy;
if (!pol || !pol.on) return { err: 'Discounts are switched off.', code: 'OFF' };
if (!(p.discC > 0)) return { ok: true, bp: 0 };
if (!(p.grossC > 0) || p.discC > p.grossC) return { err: 'The discount is more than the basket.', code: 'TOO_BIG' };
const bp = Math.ceil(p.discC * 10000 / p.grossC);
if (bp > pol.maxBP) return { err: 'That is more than the most this depot allows (' + pctText(pol.maxBP) + '%).', code: 'OVER_MAX', bp };
if (bp <= (p.holder ? pol.maxBP : pol.capBP)) return { ok: true, bp };
if ((p.apBP || 0) >= bp) return { ok: true, bp, approved: true };
return { need: 'pin', bp };
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const PROMO_TYPES = ['pct', 'price', 'multi', 'bogo'];
const MAX_PROMOS = 200, MAX_PROMO_ITEMS = 100, MAX_PROMO_CATS = 50;
const twoDp = n => isNum(n) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
function realDay(t) {
if (typeof t !== 'string' || !DAY_RE.test(t)) return false;
const y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7)), d = Number(t.slice(8, 10)), x = new Date(Date.UTC(y, m - 1, d));
return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
}
function promoCheck(p) {
if (!p || typeof p !== 'object') return 'not a promotion';
if (typeof p.id !== 'string' || !PROMO_ID_RE.test(p.id)) return 'bad promotion id';
if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 60) return 'Give the promotion a name (up to 60 letters).';
if (PROMO_TYPES.indexOf(p.type) < 0) return 'Choose what kind of offer it is.';
const items = p.items === undefined ? [] : p.items, cats = p.cats === undefined ? [] : p.cats;
if (!Array.isArray(items) || !Array.isArray(cats)) return 'bad item list';
if (!items.length && !cats.length) return 'Choose at least one item or category.';
if (items.length > MAX_PROMO_ITEMS || cats.length > MAX_PROMO_CATS) return 'Too many items or categories in one promotion.';
if (!items.every(x => typeof x === 'string' && x && x.length <= 80)) return 'bad item in the list';
if (!cats.every(x => typeof x === 'string' && x.trim() && x.length <= 60)) return 'bad category in the list';
if (p.type === 'pct' && !(isNum(p.pct) && p.pct > 0 && p.pct <= 100 && twoDp(p.pct))) return 'The percentage must be more than 0 and at most 100.';
if (p.type === 'price' && !(isNum(p.price) && p.price >= 0 && p.price <= 1e7 && twoDp(p.price))) return 'Type the special price per unit.';
if (p.type === 'multi') {
if (!(Number.isInteger(p.buy) && p.buy >= 2 && p.buy <= 1000)) return 'Type how many units make the bundle (2 or more).';
if (!(isNum(p.bundlePrice) && p.bundlePrice >= 0 && p.bundlePrice <= 1e7 && twoDp(p.bundlePrice))) return 'Type the price of the bundle.';
}
if (p.type === 'bogo') {
if (!(Number.isInteger(p.buy) && p.buy >= 1 && p.buy <= 1000)) return 'Type how many units the customer buys (1 or more).';
if (!(Number.isInteger(p.free) && p.free >= 1 && p.free <= 1000)) return 'Type how many units are free (1 or more).';
}
if (p.minQty !== undefined && !(isNum(p.minQty) && p.minQty >= 0 && p.minQty <= 1e6)) return 'The minimum quantity must be 0 or more.';
const from = p.from === undefined ? '' : p.from, to = p.to === undefined ? '' : p.to;
if ((from !== '' && !realDay(from)) || (to !== '' && !realDay(to))) return 'Type the dates as day, month and year.';
if (from && to && from > to) return 'The end date is before the start date.';
const days = p.days === undefined ? [] : p.days;
if (!Array.isArray(days) || !days.every(d => Number.isInteger(d) && d >= 0 && d <= 6)) return 'bad weekdays';
return '';
}
function promoList(raw) {
const seen = new Set(), out = [];
arr(raw).forEach(p0 => {
if (!p0 || typeof p0 !== 'object') return;
const p = Object.assign({}, p0);
['items', 'cats', 'days'].forEach(k => { if (p[k] !== undefined) p[k] = arr(p[k]); });
if (out.length >= MAX_PROMOS || promoCheck(p) || seen.has(p.id)) return;
seen.add(p.id);
out.push({
id: p.id, name: p.name.trim(), type: p.type, on: p.on === true,
items: arr(p.items).slice(), cats: arr(p.cats).map(c => c.trim()),
pct: p.type === 'pct' ? p.pct : 0, price: p.type === 'price' ? p.price : 0,
buy: p.type === 'multi' || p.type === 'bogo' ? p.buy : 0, bundlePrice: p.type === 'multi' ? p.bundlePrice : 0, free: p.type === 'bogo' ? p.free : 0,
minQty: (p.type === 'pct' || p.type === 'price') && isNum(p.minQty) ? p.minQty : 0,
from: p.from || '', to: p.to || '', days: arr(p.days).slice().sort((a, b) => a - b).filter((d, i, a) => a.indexOf(d) === i)
});
});
return out;
}
function promoDay(ms) {
const d = new Date(ms), pad = n => String(n).padStart(2, '0');
return { date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()), dow: d.getDay() };
}
const promoActive = (p, day) => !!(p && p.on && (!p.from || day.date >= p.from) && (!p.to || day.date <= p.to) && (!p.days.length || p.days.indexOf(day.dow) >= 0));
const promoMatches = (p, l) => p.items.indexOf(l.itemId) >= 0 || (!!l.category && p.cats.some(c => c.toLowerCase() === String(l.category).trim().toLowerCase()));
const nTxt = n => String(Math.round(n * 1000) / 1000);
function promoText(p, opts) {
const money = (opts && opts.money) || (n => r2(n).toFixed(2));
const min = p.minQty > 0 ? ' when you buy ' + nTxt(p.minQty) + ' or more' : '';
if (p.type === 'pct') return pctText(Math.round(p.pct * 100)) + '% off' + min;
if (p.type === 'price') return 'Special price ' + money(p.price) + min;
if (p.type === 'multi') return p.buy + ' for ' + money(p.bundlePrice);
return 'Buy ' + p.buy + ' get ' + p.free + ' free';
}
function promoLine(p, line, opts) {
const q = Number(line.qty), price = Number(line.price), EPS = 1e-9;
if (!(q > 0) || !(price >= 0)) return { discC: 0, hint: '' };
const grossC = toC(r2(price * q));
let d = 0, hint = '';
if (p.type === 'pct' || p.type === 'price') {
if (q + EPS < p.minQty) hint = 'Buy ' + nTxt(p.minQty) + ' or more: ' + promoText(Object.assign({}, p, { minQty: 0 }), opts);
else if (p.type === 'pct') { const x = grossC * Math.round(p.pct * 100); d = (x - (x % 10000)) / 10000; }
else d = grossC - Math.round(p.price * q * 100);
} else if (p.type === 'multi') {
const regularC = Math.round(price * p.buy * 100), bundleC = toC(p.bundlePrice);
if (bundleC < regularC) {
const g = Math.floor(q / p.buy + EPS), rem = q - g * p.buy;
if (g >= 1) d = Math.round(price * p.buy * g * 100) - g * bundleC;
if (rem > EPS) hint = 'Add ' + nTxt(Math.ceil(p.buy - rem - EPS)) + ' more: ' + promoText(p, opts);
}
} else {
const grp = p.buy + p.free, g = Math.floor(q / grp + EPS), rem = q - g * grp;
d = Math.round(price * g * p.free * 100);
if (rem + EPS >= p.buy && rem < grp - EPS) hint = 'Add ' + nTxt(Math.ceil(grp - rem - EPS)) + ' more to get ' + p.free + (g >= 1 ? ' more' : '') + ' free';
}
d = Math.max(0, Math.min(d, grossC));
return { discC: d, hint };
}
function promoApply(lines, promos, ctx) {
ctx = ctx || {};
const day = ctx.day || promoDay(ctx.now != null ? ctx.now : Date.now());
const live = arr(promos).filter(p => promoActive(p, day));
const out = arr(lines).map(l => {
l = l || {};
let best = null, hint = '';
live.forEach(p => {
if (!promoMatches(p, l)) return;
const r = promoLine(p, l, ctx);
if (r.discC > 0) { if (!best || r.discC > best.discC) best = { p, discC: r.discC, hint: r.hint }; }
else if (r.hint && !hint) hint = r.hint;
});
return best ? { discC: best.discC, promo: { id: best.p.id, name: best.p.name, type: best.p.type }, hint: best.hint } : { discC: 0, promo: null, hint };
});
return { lines: out, totalC: out.reduce((a, x) => a + x.discC, 0) };
}
function discountParts(s) {
const all = toC(s && s.discount), promo = Math.min(all, toC(s && s.promoDiscount));
return { allC: all, promoC: promo, manualC: all - promo };
}
function levelPolicy(depotInfo) {
const di = depotInfo || {};
return { on: di.wholesaleOn === true, anyone: di.wholesaleBy === 'any' };
}
function levelApply(lines, o) {
o = o || {};
const on = o.on !== false, basket = on && o.level === WHOLESALE, money = typeof o.money === 'function' ? o.money : (n => r2(n).toFixed(2));
const L = arr(lines).map(l => l || {});
const fx = l => (isNum(l.f) && l.f > 0) ? l.f : 1;
const bq = l => { const q = Number(l.qty) || 0, f = fx(l); return f === 1 ? q : r3(q * f); };
const tot = new Map();
L.forEach(l => tot.set(l.itemId, r3((tot.get(l.itemId) || 0) + bq(l))));
const retail = promoApply(L.map(l => ({ itemId: l.itemId, category: l.category, qty: bq(l), price: (Number(l.rp) || 0) / fx(l) })), o.promos, o);
const out = L.map((l, i) => {
const rp = Number(l.rp) || 0, wp = Number(l.wp) || 0, wm = Number(l.wm) || 0, q = Number(l.qty) || 0, have = tot.get(l.itemId) || 0;
let r = retail.lines[i];
if (on && wp > 0 && wp < rp) {
if (basket || (wm > 0 && have + 1e-9 >= wm)) {
const wC = toC(r2(wp * q)), rC = toC(r2(rp * q)) - r.discC;
if (wC <= rC) return { price: wp, listPrice: rp, level: WHOLESALE, discC: 0, promo: null, hint: '' };
} else if (wm > 0 && fx(l) === 1 && !r.hint) {
r = { discC: r.discC, promo: r.promo, hint: 'Buy ' + nTxt(wm) + ' or more: wholesale price ' + money(wp) };
}
}
return { price: rp, listPrice: rp, level: '', discC: r.discC, promo: r.promo, hint: r.hint };
});
return { lines: out, totalC: out.reduce((a, x) => a + x.discC, 0) };
}
function linePaid(s) {
const T = toC(s.total), P = toC(s.amountPaid), n = s.lines.length;
if (s.creditStatus === 'paid') return s.lines.map(l => l.total);
if (s.creditStatus === 'credit' || T <= 0) return s.lines.map(() => 0);
let given = 0;
return s.lines.map((l, i) => {
const c = i === n - 1 ? P - given : Math.floor(P * toC(l.total) / T);
given += c; return c / 100;
});
}
function methodsOf(s) {
const set = [];
arr(s.payments).forEach(p => { const m = String(p.label || p.method).toUpperCase(); if (set.indexOf(m) < 0) set.push(m); });
return set.join(' + ');
}
function unitRow(l) {
const f = fOf(l);
if (f === 1) return { itemName: l.name, itemId: l.itemId, sellingPrice: netPrice(l), unit: l.unit };
return { itemName: l.name, itemId: l.itemId, sellingPrice: netPrice(l) / f, unit: l.base, soldQty: Number(l.qty), soldUnit: l.unit, soldFactor: f };
}
function issuedRows(sales, returns) {
const gen = [], com = {};
const list = (sales || []).slice().sort((a, b) => (a.date + a.time + a.id).localeCompare(b.date + b.time + b.id));
list.forEach(s => {
const paid = linePaid(s);
s.lines.forEach((l, i) => {
const base = {
id: s.id + '#' + i, _sale: true, saleId: s.id, receiptNo: s.receiptNo, tillId: s.tillId,
date: s.date, time: s.time, issued: baseQty(l), notes: '',
creditStatus: l.total > 0 ? s.creditStatus : 'paid',
partialPaid: s.creditStatus === 'partial' ? paid[i] : 0,
customerId: s.customerId || '', customerName: s.customerName || '',
enteredBy: s.cashier, enteredByRole: s.cashierRole || '', enteredAt: s.at, approvalStatus: 'approved',
payMethods: methodsOf(s)
};
if (l.kind === 'commodity') {
const cid = l.itemId.slice(4);
(com[cid] || (com[cid] = [])).push(Object.assign(base, { batchName: BATCH_NAME, transporter: '', salePrice: netPrice(l) }));
} else {
gen.push(Object.assign(base, unitRow(l)));
}
});
});
const rets = (returns || []).filter(r => r && r.id && arr(r.lines).length).slice().sort((a, b) => (a.date + a.time + a.id).localeCompare(b.date + b.time + b.id));
rets.forEach(r => {
const lines = arr(r.lines), T = lines.reduce((a, l) => a + toC(l.total), 0), M = toC(r.refunded), C = toC(r.creditApplied);
const st = M <= 0 ? 'credit' : (C <= 0 ? 'paid' : 'partial');
const how = arr(r.refunds).map(p => String(p.label || p.method).toUpperCase()).filter((m, i, a) => a.indexOf(m) === i).join(' + ');
let given = 0;
lines.forEach((l, i) => {
let pc = 0;
if (st === 'partial') { pc = i === lines.length - 1 ? M - given : Math.floor(M * toC(l.total) / (T || 1)); given += pc; }
const base = {
id: r.id + '#' + i, _sale: true, _return: true, returnId: r.id, returnKind: r.kind, saleId: r.saleId, receiptNo: r.id, tillId: r.tillId,
date: r.date, time: r.time, issued: -baseQty(l), notes: (r.kind === 'void' ? 'VOID of ' : 'REFUND of ') + r.saleId + ' \u00B7 ' + (r.reason || ''),
creditStatus: toC(l.total) > 0 ? st : 'paid', partialPaid: st === 'partial' ? -pc / 100 : 0,
customerId: r.customerId || '', customerName: r.customerName || '',
enteredBy: r.cashier, enteredByRole: r.cashierRole || '', enteredAt: r.at, approvalStatus: 'approved', payMethods: how
};
if (l.kind === 'commodity') {
const cid = l.itemId.slice(4);
(com[cid] || (com[cid] = [])).push(Object.assign(base, { batchName: BATCH_NAME, transporter: '', salePrice: netPrice(l) }));
} else {
gen.push(Object.assign(base, unitRow(l)));
}
});
});
return { gen, com };
}
function soldById(sales) {
const m = new Map();
(sales || []).forEach(s => s.lines.forEach(l => m.set(l.itemId, r3((m.get(l.itemId) || 0) + baseQty(l)))));
return m;
}
function stockBook(src, o) {
o = o || {};
src = src || {};
const idOf = o.idOfName || (n => 'name:' + String(n || '').trim().toUpperCase());
const ok = o.isApproved || (r => !r.approvalStatus || r.approvalStatus === 'approved');
const keyOf = o.keyOf || (r => r.itemId || idOf(r.itemName));
const upTo = o.until != null ? String(o.until) : null, upDay = o.untilDate != null ? String(o.untilDate) : null;
const within = (date, time) => (upTo == null || (String(date || '') + ' ' + (time || '00:00')) <= upTo) && (upDay == null || String(date || '') <= upDay);
const m = new Map();
const add = (k, f, n) => {
if (!k || (o.only != null && k !== o.only) || !isNum(n)) return;
let s = m.get(k); if (!s) { s = { rec: 0, issued: 0, sold: 0, ret: 0 }; m.set(k, s); }
s[f] += n;
};
(src.received || []).forEach(r => { if (r && ok(r) && r.condition !== 'rejected' && within(r.date, r.time)) add(keyOf(r), 'rec', Number(r.received) || 0); });
(src.issued || []).forEach(r => { if (r && !r._sale && ok(r) && within(r.date, r.time)) add(keyOf(r), 'issued', Number(r.issued) || 0); });
(src.sales || []).forEach(s => { if (s && within(s.date, s.time)) arr(s.lines).forEach(l => add(l.itemId, 'sold', baseQty(l))); });
(src.returns || []).forEach(x => { if (x && within(x.date, x.time)) add(x.itemId || idOf(x.itemName), 'ret', Number(x.qty) || 0); });
const fin = s => ({ rec: r3(s.rec), issued: r3(s.issued), sold: r3(s.sold), ret: r3(s.ret), out: r3(s.issued + s.sold), bal: r3(s.rec - s.issued - s.sold + s.ret) });
const none = { rec: 0, issued: 0, sold: 0, ret: 0 };
return {
get: k => fin(m.get(k) || none),
byName: n => fin(m.get(idOf(n)) || none),
keys: () => Array.from(m.keys())
};
}
function batchBook(src, o) {
o = o || {};
src = src || {};
const key = 'com:' + String(o.cid || '');
const ok = o.isApproved || (r => !r.approvalStatus || r.approvalStatus === 'approved');
const upTo = o.until != null ? String(o.until) : null, upDay = o.untilDate != null ? String(o.untilDate) : null;
const within = (date, time) => (upTo == null || (String(date || '') + ' ' + (time || '00:00')) <= upTo) && (upDay == null || String(date || '') <= upDay);
const at = (date, time) => String(date || '') + ' ' + (time || '00:00');
const nameOf = r => (r.batchName == null ? '' : String(r.batchName));
const EPS = 1e-9;
const ev = [];
(src.received || []).forEach(r => { if (r && !r._sale && ok(r) && r.condition !== 'rejected' && within(r.date, r.time)) ev.push({ k: 0, at: at(r.date, r.time), id: String(r.id || ''), b: nameOf(r), q: Number(r.received) || 0 }); });
(src.issued || []).forEach(r => { if (r && !r._sale && ok(r) && within(r.date, r.time)) ev.push({ k: 1, at: at(r.date, r.time), id: String(r.id || ''), b: nameOf(r), q: Number(r.issued) || 0 }); });
(src.sales || []).forEach(s => {
if (!s || !within(s.date, s.time)) return;
arr(s.lines).forEach((l, i) => { if (l && l.itemId === key) ev.push({ k: 2, at: at(s.date, s.time), id: s.id + '#' + i, q: Number(l.qty) || 0, price: netPrice(l) }); });
});
(src.returns || []).forEach(r => {
if (!r || !within(r.date, r.time)) return;
arr(r.lines).forEach((l, i) => { if (l && l.itemId === key) ev.push({ k: 3, at: at(r.date, r.time), id: r.id + '#' + i, q: l.restock === false ? 0 : Number(l.qty) || 0, sl: r.saleId + '#' + l.lineNo }); });
});
ev.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : (a.k - b.k) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
const st = new Map(), order = [], lines = new Map(), prices = new Map(), back = new Map(), tl = new Map();
let total = 0;
const slot = b => { let s = st.get(b); if (!s) { s = { rec: 0, issued: 0, sold: 0, ret: 0, value: 0 }; st.set(b, s); } return s; };
const bal = s => s.rec - s.issued - s.sold + s.ret;
ev.forEach(e => {
if (e.k === 0) {
const s = slot(e.b); if (order.indexOf(e.b) < 0) order.push(e.b);
s.rec += e.q; total += e.q; tl.set(e.id, bal(s));
} else if (e.k === 1) {
const s = slot(e.b); s.issued += e.q; total -= e.q; tl.set(e.id, bal(s));
} else if (e.k === 3) {
let need = e.q;
const parts = lines.get(e.sl) || [], price = prices.get(e.sl) || 0;
const give = (b, q) => { const s = slot(b); s.ret += q; s.value -= q * price; total += q; need -= q; };
for (const p of parts) {
if (need <= EPS) break;
const bk = e.sl + '|' + p.batch, free = p.qty - (back.get(bk) || 0);
if (free > EPS) { const t = Math.min(free, need); give(p.batch, t); back.set(bk, (back.get(bk) || 0) + t); }
}
if (need > EPS) give(parts.length ? parts[parts.length - 1].batch : (order.length ? order[order.length - 1] : BATCH_NAME), need);
tl.set(e.id, total);
} else {
let need = e.q, last = null;
const parts = [];
const take = (b, q) => {
const s = slot(b); s.sold += q; s.value += q * e.price; total -= q; need -= q; last = b;
const p = parts.find(x => x.batch === b); if (p) p.qty += q; else parts.push({ batch: b, qty: q });
};
for (const b of order) { if (need <= EPS) break; const have = bal(slot(b)); if (have > EPS) take(b, Math.min(have, need)); }
if (need > EPS) take(last != null ? last : (order.length ? order[order.length - 1] : BATCH_NAME), need);
lines.set(e.id, parts.map(p => ({ batch: p.batch, qty: r3(p.qty) })));
prices.set(e.id, e.price);
tl.set(e.id, total);
}
});
const fin = s => ({ rec: r3(s.rec), issued: r3(s.issued), sold: r3(s.sold), ret: r3(s.ret), out: r3(s.issued + s.sold), bal: r3(s.rec - s.issued - s.sold + s.ret), soldValue: r2(s.value) });
const none = { rec: 0, issued: 0, sold: 0, ret: 0, value: 0 };
let tlObj = null;
return {
get: b => fin(st.get(b == null ? '' : String(b)) || none),
names: () => { const n = order.slice(); st.forEach((s, b) => { if (n.indexOf(b) < 0) n.push(b); }); return n; },
total: () => r3(total),
timeline: () => { if (!tlObj) { tlObj = {}; tl.forEach((v, id) => { tlObj[id] = r3(v); }); } return tlObj; },
allocation: id => (lines.get(id) || []).map(p => ({ batch: p.batch, qty: p.qty }))
};
}
const EXPIRY_WARN = 30;
const dayNo = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || '')); return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5) : null; };
const daysUntil = (exp, today) => { const a = dayNo(exp), b = dayNo(today); return a == null || b == null ? null : a - b; };
function expiryBook(src, o) {
o = o || {};
src = src || {};
const idOf = o.idOfName || (n => 'name:' + String(n || '').trim().toUpperCase());
const ok = o.isApproved || (r => !r.approvalStatus || r.approvalStatus === 'approved');
const keyOf = o.keyOf || (r => r.itemId || idOf(r.itemName));
const upTo = o.until != null ? String(o.until) : null, upDay = o.untilDate != null ? String(o.untilDate) : null;
const within = (date, time) => (upTo == null || (String(date || '') + ' ' + (time || '00:00')) <= upTo) && (upDay == null || String(date || '') <= upDay);
const at = (date, time) => String(date || '') + ' ' + (time || '00:00');
const expOf = r => { const d = String(r && r.expiryDate || '').trim(); return dayNo(d) == null ? '' : d; };
const noOf = r => String(r && r.batchNo == null ? '' : r.batchNo).trim().toUpperCase().slice(0, 40);
const bkey = (no, exp) => no + '|' + exp;
const EPS = 1e-9;
const ev = new Map(), dated = new Set();
const push = (k, e) => { if (!k || (o.only != null && k !== o.only)) return; let a = ev.get(k); if (!a) ev.set(k, a = []); a.push(e); };
(src.received || []).forEach(r => {
if (!r || r._sale || !ok(r) || r.condition === 'rejected' || !within(r.date, r.time)) return;
const k = keyOf(r), no = noOf(r), exp = expOf(r);
if (no || exp) dated.add(k);
push(k, { k: 0, at: at(r.date, r.time), id: String(r.id || ''), no, exp, q: Number(r.received) || 0 });
});
(src.issued || []).forEach(r => {
if (!r || r._sale || !ok(r) || !within(r.date, r.time)) return;
const k = keyOf(r), no = noOf(r), exp = expOf(r);
push(k, { k: 1, at: at(r.date, r.time), id: String(r.id || ''), no, exp, tagged: !!(no || exp), q: Number(r.issued) || 0 });
});
(src.sales || []).forEach(s => {
if (!s || !within(s.date, s.time)) return;
arr(s.lines).forEach((l, i) => { if (l) push(l.itemId, { k: 2, at: at(s.date, s.time), id: s.id + '#' + i, day: String(s.date || ''), q: baseQty(l) }); });
});
(src.returns || []).forEach(r => {
if (!r || !within(r.date, r.time)) return;
arr(r.lines).forEach(l => { if (l && l.restock !== false) push(l.itemId, { k: 3, at: at(r.date, r.time), id: r.id + '#' + l.lineNo, sl: r.saleId + '#' + l.lineNo, q: baseQty(l) }); });
});
const done = new Map();
function replay(key) {
let got = done.get(key);
if (got) return got;
const list = (ev.get(key) || []).slice();
list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : (a.k - b.k) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
const st = new Map(), order = [], lines = new Map(), back = new Map();
const slot = (no, exp) => { const b = bkey(no, exp); let s = st.get(b); if (!s) { s = { no, exp, rec: 0, issued: 0, sold: 0, ret: 0, i: order.length }; st.set(b, s); order.push(s); } return s; };
const bal = s => s.rec - s.issued - s.sold + s.ret;
const rank = s => s.exp || '9999-12-31';
const fefo = () => order.slice().sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : a.i - b.i));
const drain = (seq, need, f) => { for (const s of seq) { if (need <= EPS) break; const have = bal(s); if (have > EPS) { const t = Math.min(have, need); f(s, t); need -= t; } } return need; };
list.forEach(e => {
if (e.k === 0) { slot(e.no, e.exp).rec += e.q; return; }
if (e.k === 1) {
if (e.tagged) { slot(e.no, e.exp).issued += e.q; return; }
const need = drain(fefo(), e.q, (s, t) => { s.issued += t; });
if (need > EPS) (order.length ? order[order.length - 1] : slot('', '')).issued += need;
return;
}
if (e.k === 3) {
let need = e.q;
const parts = lines.get(e.sl) || [];
for (const p of parts) {
if (need <= EPS) break;
const bk = e.sl + '|' + bkey(p.s.no, p.s.exp), free = p.qty - (back.get(bk) || 0);
if (free > EPS) { const t = Math.min(free, need); p.s.ret += t; back.set(bk, (back.get(bk) || 0) + t); need -= t; }
}
if (need > EPS) (parts.length ? parts[parts.length - 1].s : (order.length ? order[order.length - 1] : slot('', ''))).ret += need;
return;
}
let need = e.q, last = null;
const parts = [];
const take = (s, t) => { s.sold += t; last = s; const p = parts.find(x => x.s === s); if (p) p.qty += t; else parts.push({ s, qty: t }); };
const live = fefo().filter(s => bal(s) > EPS);
need = drain(live.filter(s => !s.exp || s.exp > e.day), need, take);
need = drain(live.filter(s => s.exp && s.exp <= e.day), need, take);
if (need > EPS) take(last || (order.length ? order[order.length - 1] : slot('', '')), need);
lines.set(e.id, parts);
});
got = { order, st, lines, bal, fefo };
done.set(key, got);
return got;
}
const fin = s => ({ batch: s.no, exp: s.exp, rec: r3(s.rec), issued: r3(s.issued), sold: r3(s.sold), ret: r3(s.ret), bal: r3(s.rec - s.issued - s.sold + s.ret) });
const batches = k => replay(k).fefo().map(fin);
return {
keys: () => Array.from(ev.keys()),
has: k => dated.has(k),
batches,
facts: (k, today, warn) => {
const w = warn == null ? EXPIRY_WARN : Number(warn);
const hold = batches(k).filter(b => b.bal > EPS).map(b => {
const days = b.exp ? daysUntil(b.exp, today) : null;
return { batch: b.batch, exp: b.exp, bal: b.bal, days, expired: days != null && days <= 0 };
});
const sum = f => r3(hold.filter(f).reduce((a, b) => a + b.bal, 0));
const nx = hold.find(b => b.exp && !b.expired);
return {
total: sum(() => true), expired: sum(b => b.expired), soon: sum(b => b.exp && !b.expired && b.days <= w),
next: nx ? { batch: nx.batch, exp: nx.exp, qty: nx.bal } : null, nextDays: nx ? nx.days : null, batches: hold
};
},
allocation: (k, id) => (replay(k).lines.get(id) || []).map(p => ({ batch: p.s.no, exp: p.s.exp, qty: r3(p.qty) }))
};
}
function marginBook(src, o) {
o = o || {};
src = src || {};
const idOf = o.idOfName || (n => 'name:' + String(n || '').trim().toUpperCase());
const ok = o.isApproved || (r => !r.approvalStatus || r.approvalStatus === 'approved');
const keyOf = o.keyOf || (r => r.itemId || idOf(r.itemName));
const from = o.from ? String(o.from) : null, to = o.to ? String(o.to) : null;
const inRange = o.within ? (d => !!o.within(String(d || ''))) : (d => { d = String(d || ''); return (!from || d >= from) && (!to || d <= to); });
const at = (date, time) => String(date || '') + ' ' + (time || '00:00');
const hist = new Map();
(src.received || []).forEach(r => {
if (!r || r._sale || !ok(r) || r.condition === 'rejected') return;
const q = Number(r.received), p = Number(r.purchasePrice);
if (!isNum(q) || !(q > 0) || !isNum(p) || !(p > 0)) return;
const k = keyOf(r); if (!k) return;
let a = hist.get(k); if (!a) hist.set(k, a = []);
a.push({ at: at(r.date, r.time), q, v: q * p });
});
hist.forEach(a => {
a.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
let cq = 0, cv = 0;
a.forEach(e => { cq += e.q; cv += e.v; e.cq = cq; e.cv = cv; });
});
const costAt = (k, when) => {
const a = hist.get(k);
if (a) {
let lo = 0, hi = a.length - 1, best = -1;
while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m].at <= when) { best = m; lo = m + 1; } else hi = m - 1; }
if (best >= 0) return { unit: a[best].cv / a[best].cq, how: 'avg' };
}
const cur = o.currentCost ? Number(o.currentCost(k)) : 0;
return isNum(cur) && cur > 0 ? { unit: cur, how: 'current' } : null;
};
const ev = [];
const lineCost = new Map();
const skipped = { commodityRevenue: 0 }, counts = { sales: 0, returns: 0, issued: 0 };
const push = (k, name, unit, d, qty, revC, cost, cogsC) => ev.push({ k, name, unit, d, qty, revC, cost, cogsC });
(src.sales || []).forEach(s => {
if (!s) return;
const day = String(s.date || ''), when = at(s.date, s.time), live = inRange(day);
if (live) counts.sales++;
arr(s.lines).forEach((l, i) => {
if (!l) return;
if (l.kind === 'commodity') { if (live) skipped.commodityRevenue += toC(l.total); return; }
const k = l.itemId; if (!k) return;
const q = baseQty(l), c = costAt(k, when);
lineCost.set(s.id + '#' + i, c);
if (live) push(k, l.name, fOf(l) === 1 ? l.unit : (l.base || l.unit), day, q, toC(l.total), c, c ? Math.round(q * c.unit * 100) : 0);
});
});
(src.issued || []).forEach(r => {
if (!r || r._sale || !ok(r) || !(Number(r.sellingPrice) > 0) || !(Number(r.issued) > 0) || !inRange(r.date)) return;
const k = keyOf(r); if (!k) return;
counts.issued++;
const q = Number(r.issued), c = costAt(k, at(r.date, r.time));
push(k, r.itemName, '', String(r.date || ''), q, toC(q * Number(r.sellingPrice)), c, c ? Math.round(q * c.unit * 100) : 0);
});
(src.returns || []).forEach(r => {
if (!r || !inRange(r.date)) return;
counts.returns++;
arr(r.lines).forEach(l => {
if (!l) return;
if (l.kind === 'commodity') { skipped.commodityRevenue -= toC(l.total); return; }
const k = l.itemId; if (!k) return;
const q = baseQty(l), had = lineCost.has(r.saleId + '#' + l.lineNo), c = had ? lineCost.get(r.saleId + '#' + l.lineNo) : costAt(k, at(r.date, r.time));
push(k, l.name, fOf(l) === 1 ? l.unit : (l.base || l.unit), String(r.date || ''), -q, -toC(l.total), c, c && l.restock !== false ? -Math.round(q * c.unit * 100) : 0);
});
});
const blank = () => ({ qty: 0, revC: 0, costedC: 0, notC: 0, estC: 0, cogsC: 0, lines: 0 });
const add = (t, e) => {
t.qty += e.qty; t.revC += e.revC; t.lines++;
if (e.cost) { t.costedC += e.revC; t.cogsC += e.cogsC; if (e.cost.how === 'current') t.estC += e.revC; } else t.notC += e.revC;
};
const fin = (t, base) => {
const profitC = t.costedC - t.cogsC;
return Object.assign(base, {
qty: r3(t.qty), revenue: t.revC / 100, costedRevenue: t.costedC / 100, notCostedRevenue: t.notC / 100, estimatedRevenue: t.estC / 100,
cost: t.cogsC / 100, profit: profitC / 100,
marginPct: t.costedC !== 0 ? r2(profitC / t.costedC * 100) : null, markupPct: t.cogsC > 0 ? r2(profitC / t.cogsC * 100) : null,
loss: profitC < 0, lines: t.lines
});
};
const items = new Map(), cats = new Map(), all = blank();
ev.forEach(e => {
let it = items.get(e.k);
if (!it) items.set(e.k, it = { t: blank(), name: e.name, unit: e.unit });
if (!it.unit && e.unit) it.unit = e.unit;
add(it.t, e); add(all, e);
});
const rows = [];
items.forEach((it, k) => {
if (!it.t.qty && !it.t.revC && !it.t.cogsC) return;
const cat = o.categoryOf ? String(o.categoryOf(k) || '') : '';
const row = fin(it.t, { key: k, name: (o.nameOf && o.nameOf(k)) || it.name || k, category: cat, unit: it.unit || '' });
rows.push(row);
let c = cats.get(cat); if (!c) cats.set(cat, c = { t: blank(), items: 0 });
c.items++;
['qty', 'revC', 'costedC', 'notC', 'estC', 'cogsC', 'lines'].forEach(f => { c.t[f] += it.t[f]; });
});
const byProfit = (a, b) => (b.profit - a.profit) || (b.revenue - a.revenue) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
rows.sort(byProfit);
const categories = Array.from(cats.entries()).map(([cat, c]) => fin(c.t, { key: cat, name: cat, items: c.items })).sort(byProfit);
skipped.commodityRevenue = skipped.commodityRevenue / 100;
const totals = fin(all, {});
totals.coverage = totals.revenue !== 0 ? r2(totals.costedRevenue / totals.revenue * 100) : null;
totals.items = rows.length;
return { rows, categories, totals, skipped, counts };
}
const REORDER_DEFAULTS = { lead: 3, cover: 14, look: 30 };
const REORDER_RANGE = { lead: [0, 90], cover: [1, 180], look: [7, 365] };
function reorderPolicy(depotInfo) {
const di = depotInfo || {};
const pick = (v, k) => {
const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
return isFinite(n) && Math.floor(n) === n && n >= REORDER_RANGE[k][0] && n <= REORDER_RANGE[k][1] ? n : REORDER_DEFAULTS[k];
};
return { lead: pick(di.reorderLeadDays, 'lead'), cover: pick(di.reorderCoverDays, 'cover'), look: pick(di.reorderLookDays, 'look') };
}
function reorderBook(src, o) {
o = o || {};
src = src || {};
if (typeof o.onHand !== 'function') throw err('INVALID', 'reorderBook needs onHand(key): the stock figure comes from stockBook, never from a second formula');
const idOf = o.idOfName || (n => 'name:' + String(n || '').trim().toUpperCase());
const ok = o.isApproved || (r => !r.approvalStatus || r.approvalStatus === 'approved');
const keyOf = o.keyOf || (r => r.itemId || idOf(r.itemName));
const pol = reorderPolicy({ reorderLeadDays: o.lead, reorderCoverDays: o.cover, reorderLookDays: o.look });
const tn = dayNo(o.today || localDay(Date.now()));
if (tn == null) throw err('INVALID', 'today must be YYYY-MM-DD');
const lo = tn - pol.look, hi = tn - 1;
const first = new Map(), dem = new Map();
const seen = (k, d) => { const n = dayNo(d); if (!k || n == null) return; const f = first.get(k); if (f === undefined || n < f) first.set(k, n); };
const take = (k, d, q) => { const n = dayNo(d); if (!k || n == null || n < lo || n > hi) return; dem.set(k, (dem.get(k) || 0) + q); };
(src.received || []).forEach(r => { if (r && !r._sale && ok(r) && r.condition !== 'rejected' && Number(r.received) > 0) seen(keyOf(r), r.date); });
(src.sales || []).forEach(s => {
if (!s) return;
arr(s.lines).forEach(l => { if (!l || l.kind === 'commodity' || !l.itemId) return; seen(l.itemId, s.date); take(l.itemId, s.date, baseQty(l)); });
});
(src.issued || []).forEach(r => {
if (!r || r._sale || !ok(r) || !(Number(r.sellingPrice) > 0) || !(Number(r.issued) > 0)) return;
const k = keyOf(r); seen(k, r.date); take(k, r.date, Number(r.issued));
});
(src.returns || []).forEach(r => {
if (!r) return;
arr(r.lines).forEach(l => { if (!l || l.kind === 'commodity' || !l.itemId) return; take(l.itemId, r.date, -baseQty(l)); });
});
const E = 1e-9, rows = [], sumC = { v: 0 };
arr(src.items).forEach(it => {
if (!it || !it.id) return;
const key = String(it.id), min = Math.max(0, Number(it.minStock) || 0), rsv = Math.max(0, Number(it.reserved) || 0);
const onHand = Number(o.onHand(key)) || 0, exp = typeof o.unsellable === 'function' ? Math.max(0, Number(o.unsellable(key)) || 0) : 0;
const avail = r3(onHand - rsv - exp);
const f = first.get(key), hist = f === undefined ? 0 : Math.max(0, tn - f);
const days = Math.min(hist, pol.look), used = Math.max(0, dem.get(key) || 0);
const rate = days > 0 ? used / days : 0;
const rop = min + rate * pol.lead, up = min + rate * (pol.lead + pol.cover);
let status;
if (!(rate > 0) && !(min > 0)) status = 'none';
else if (avail <= 0) status = 'out';
else if (min > 0 && avail <= min) status = 'low';
else if (rate > 0 && avail <= rop + E) status = 'soon';
else status = 'ok';
const flag = status === 'out' || status === 'low' || status === 'soon';
const qty = flag ? Math.max(0, Math.ceil(r3(up - avail))) : 0;
const cost = Number(it.cost) > 0 ? Number(it.cost) : 0, valueC = cost && qty > 0 ? Math.round(qty * cost * 100) : 0;
if (flag && valueC) sumC.v += valueC;
rows.push({
key, name: String(it.name || ''), category: String(it.category || ''), unit: String(it.unit || ''),
onHand: r3(onHand), reserved: r3(rsv), expired: r3(exp), available: avail, min: r3(min),
demand: r3(used), days, rate: r3(rate), thin: days > 0 && days < 7, cover: rate > 0 ? r2(Math.max(0, avail) / rate) : null,
reorderPoint: r3(rop), orderUpTo: r3(up), status, flag, qty, cost, value: valueC / 100
});
});
const RANK = { out: 0, low: 1, soon: 2, ok: 3, none: 4 };
rows.sort((a, b) => (RANK[a.status] - RANK[b.status]) || ((a.cover == null) - (b.cover == null)) || ((a.cover || 0) - (b.cover || 0)) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
const totals = { items: rows.length, order: 0, out: 0, low: 0, soon: 0, ok: 0, none: 0, value: sumC.v / 100, uncosted: 0 };
rows.forEach(r => { totals[r.status]++; if (r.flag) { totals.order++; if (r.qty > 0 && !r.cost) totals.uncosted++; } });
return { rows, totals, policy: pol };
}
const HOT_DAYS = { def: 120, min: 30, max: 730 };
function ledgerPolicy(depotInfo) {
const n = Math.floor(Number((depotInfo || {}).ledgerHotDays));
return { hotDays: !isNum(n) ? HOT_DAYS.def : Math.max(HOT_DAYS.min, Math.min(HOT_DAYS.max, n)) };
}
function dayAdd(date, n) {
const t = Date.parse(String(date) + 'T00:00:00Z');
return isNaN(t) ? String(date) : new Date(t + n * 86400000).toISOString().slice(0, 10);
}
const coldCut = (today, hotDays) => dayAdd(today, -ledgerPolicy({ ledgerHotDays: hotDays }).hotDays);
function keepFull(s, refs) {
if (!s || !Array.isArray(s.lines) || !s.id || !/^\d{4}-\d{2}-\d{2}$/.test(String(s.date || ''))) return true;
if (refs && refs.has(s.id)) return true;
if (s.customerId || s.customerName) return true;
if (s.creditStatus !== 'paid' || toC(s.balance) > 0) return true;
const all = toC(s.discount), pr = Math.min(all, toC(s.promoDiscount));
if (all - pr > 0) return true;
if (s.priceLevel === WHOLESALE) return true;
return false;
}
const accKey = s => [s.date, s.till || '', s.shiftId || '', s.cashier || ''].join('|');
function accNew(s) {
return { date: String(s.date), till: String(s.till || ''), tillId: String(s.tillId || ''), shiftId: String(s.shiftId || ''), cashier: String(s.cashier || ''), cashierRole: String(s.cashierRole || ''),
n: 0, at: 0, time: '', qtyTotal: 0, totalC: 0, paidC: 0, changeC: 0, discC: 0, promoC: 0, promoN: 0, items: {}, pays: {} };
}
function accAdd(a, s) {
a.n++;
if ((Number(s.at) || 0) >= a.at) { a.at = Number(s.at) || 0; a.time = String(s.time || ''); }
a.qtyTotal = r3(a.qtyTotal + (Number(s.qtyTotal) || 0));
a.totalC += toC(s.total); a.paidC += toC(s.amountPaid); a.changeC += toC(s.change);
a.discC += toC(s.discount); a.promoC += Math.min(toC(s.discount), toC(s.promoDiscount));
if (toC(s.promoDiscount) > 0) a.promoN++;
arr(s.lines).forEach(l => {
const f = fOf(l), k = String(l.itemId) + (f !== 1 ? '|' + f + '|' + String(l.unit || '') : '');
const x = a.items[k] || (a.items[k] = { itemId: String(l.itemId), kind: l.kind === 'commodity' ? 'commodity' : 'item', name: String(l.name || ''), unit: String(l.unit || ''), qty: 0, totalC: 0, discC: 0, factor: f !== 1 ? f : 0, base: f !== 1 ? String(l.base || '') : '' });
x.qty = r3(x.qty + (Number(l.qty) || 0)); x.totalC += toC(l.total); x.discC += toC(l.discount);
});
arr(s.payments).forEach(p => {
const m = String(p.method), x = a.pays[m] || (a.pays[m] = { method: m, label: String(p.label || ''), c: 0 });
x.c += toC(p.amount);
});
}
function accDigest(a) {
const lines = Object.keys(a.items).sort().map(k => {
const x = a.items[k];
const l = { itemId: x.itemId, kind: x.kind, name: x.name, unit: x.unit, qty: x.qty, price: x.qty > 0 ? (x.totalC + x.discC) / 100 / x.qty : 0, total: x.totalC / 100 };
if (x.discC > 0) l.discount = x.discC / 100;
if (x.factor) { l.factor = x.factor; l.base = x.base; }
return l;
});
const d = {
v: V, _digest: true, n: a.n, id: 'DAY:' + a.date + ':' + a.till + ':' + (a.shiftId || '-') + ':' + a.cashier, receiptNo: 'DAY ' + a.date,
tillId: a.tillId, till: a.till, seq: 0, at: a.at, date: a.date, time: a.time, cashier: a.cashier, cashierRole: a.cashierRole,
lines, lineCount: lines.length, qtyTotal: a.qtyTotal, total: a.totalC / 100,
payments: Object.keys(a.pays).sort().map(m => ({ method: a.pays[m].method, label: a.pays[m].label, amount: a.pays[m].c / 100 })),
amountPaid: a.paidC / 100, change: a.changeC / 100, balance: 0, creditStatus: 'paid', customerId: '', customerName: ''
};
if (a.shiftId) d.shiftId = a.shiftId;
if (a.discC > 0) d.discount = a.discC / 100;
if (a.promoC > 0) { d.promoDiscount = a.promoC / 100; d.promoN = a.promoN; }
return d;
}
const saleCount = list => (list || []).reduce((a, s) => a + (s && Number(s.n) > 0 ? Math.floor(Number(s.n)) : 1), 0);
const byAt = (a, b) => ((Number(a.at) || 0) - (Number(b.at) || 0)) || String(a.id).localeCompare(String(b.id));
function foldCold(sales, o) {
o = o || {};
const cut = String(o.cutDate || ''), refs = new Set(arr(o.returns).map(r => r && r.saleId).filter(Boolean));
const out = [], groups = new Map();
let folded = 0, kept = 0;
arr(sales).forEach(s => {
if (!s || !(String(s.date || '') < cut)) { out.push(s); return; }
if (keepFull(s, refs)) { out.push(s); kept++; return; }
const k = accKey(s); let a = groups.get(k); if (!a) { a = accNew(s); groups.set(k, a); }
accAdd(a, s); folded++;
});
groups.forEach(a => out.push(accDigest(a)));
return { list: out.sort(byAt), folded, groups: groups.size, kept };
}
function memAdapter() {
const sales = new Map(), outbox = new Map(), meta = new Map();
const K = (d, id) => d + '|' + id;
return {
async add(d, rec) {
if (sales.has(K(d, rec.id))) throw err('EXISTS', 'This receipt number is already recorded');
sales.set(K(d, rec.id), JSON.parse(JSON.stringify(rec)));
outbox.set(K(d, rec.id), { d, id: rec.id, tries: 0, err: '' });
},
async get(d, id) { const r = sales.get(K(d, id)); return r ? JSON.parse(JSON.stringify(r)) : null; },
async all(d) { const o = []; sales.forEach((r, k) => { if (k.startsWith(d + '|')) o.push(JSON.parse(JSON.stringify(r))); }); return o; },
async addMany(d, recs, queue) {
let n = 0;
recs.forEach(rec => {
if (sales.has(K(d, rec.id))) return;
sales.set(K(d, rec.id), JSON.parse(JSON.stringify(rec)));
if (queue) outbox.set(K(d, rec.id), { d, id: rec.id, tries: 0, err: '' });
n++;
});
return n;
},
async outbox(d) { const o = []; outbox.forEach(q => { if (q.d === d) o.push({ id: q.id, tries: q.tries, err: q.err }); }); return o; },
async unqueue(d, id) { outbox.delete(K(d, id)); },
async bump(d, id, e) { const q = outbox.get(K(d, id)); if (q) { q.tries++; q.err = String(e || ''); } },
async getMeta(k) { return meta.has(k) ? JSON.parse(JSON.stringify(meta.get(k))) : null; },
async setMeta(k, v) { meta.set(k, JSON.parse(JSON.stringify(v))); },
async range(d, from, to) {
const o = [];
sales.forEach((r, k) => { if (k.startsWith(d + '|') && (!from || r.date >= from) && (to == null || r.date < to)) o.push(JSON.parse(JSON.stringify(r))); });
return o;
},
async each(d, from, to, fn) { (await this.range(d, from, to)).forEach(fn); },
async countBefore(d, date) { let n = 0; sales.forEach((r, k) => { if (k.startsWith(d + '|') && r.date < date) n++; }); return n; },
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
try { q = idb.open('mdm_sales', 2); } catch (e) { dbp = null; return rej(err('STORAGE', 'Could not open the sales store')); }
q.onupgradeneeded = () => {
const db = q.result;
if (!db.objectStoreNames.contains('sales')) db.createObjectStore('sales', { keyPath: 'k' }).createIndex('depot', 'depot');
if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'k' }).createIndex('depot', 'depot');
if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
const st = q.transaction.objectStore('sales');
if (!st.indexNames.contains('depotDate')) st.createIndex('depotDate', ['depot', 'rec.date']);
};
q.onsuccess = () => { const db = q.result; db.onversionchange = () => { try { db.close(); } catch (e) {} dbp = null; }; res(db); };
q.onerror = () => { dbp = null; rej(err('STORAGE', 'Could not open the sales store')); };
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
return {
async add(d, rec) {
const db = await open(), t = tx(db, ['sales', 'outbox'], 'readwrite'), k = d + '|' + rec.id;
let dup = false;
const a = t.objectStore('sales').add({ k, depot: d, id: rec.id, rec });
a.onerror = ev => { dup = true; ev.preventDefault(); try { t.abort(); } catch (e) {} };
t.objectStore('outbox').put({ k, depot: d, id: rec.id, tries: 0, err: '' });
try { await wait(t); } catch (e) { throw dup ? err('EXISTS', 'This receipt number is already recorded') : (e && e.code ? e : err('STORAGE', 'Could not save the sale')); }
},
async get(d, id) {
const db = await open(), r = await req(tx(db, ['sales'], 'readonly').objectStore('sales').get(d + '|' + id));
return r ? r.rec : null;
},
async all(d) {
const db = await open(), rows = await req(tx(db, ['sales'], 'readonly').objectStore('sales').index('depot').getAll(d));
return rows.map(x => x.rec);
},
async addMany(d, recs, queue) {
if (!recs.length) return 0;
const db = await open(), t = tx(db, queue ? ['sales', 'outbox'] : ['sales'], 'readwrite');
let n = 0;
recs.forEach(rec => {
const k = d + '|' + rec.id;
const a = t.objectStore('sales').add({ k, depot: d, id: rec.id, rec });
a.onsuccess = () => { n++; if (queue) t.objectStore('outbox').put({ k, depot: d, id: rec.id, tries: 0, err: '' }); };
a.onerror = ev => { const e = a.error; if (e && e.name==='ConstraintError') { ev.preventDefault(); ev.stopPropagation(); } };
});
await wait(t);
return n;
},
async outbox(d) {
const db = await open(), rows = await req(tx(db, ['outbox'], 'readonly').objectStore('outbox').index('depot').getAll(d));
return rows.map(q => ({ id: q.id, tries: q.tries || 0, err: q.err || '' }));
},
async unqueue(d, id) { const db = await open(), t = tx(db, ['outbox'], 'readwrite'); t.objectStore('outbox').delete(d + '|' + id); await wait(t); },
async bump(d, id, e) {
const db = await open(), t = tx(db, ['outbox'], 'readwrite'), s = t.objectStore('outbox'), k = d + '|' + id;
const g = s.get(k);
g.onsuccess = () => { const q = g.result; if (q) { q.tries = (q.tries || 0) + 1; q.err = String(e || ''); s.put(q); } };
await wait(t);
},
async getMeta(k) { const db = await open(), r = await req(tx(db, ['meta'], 'readonly').objectStore('meta').get(k)); return r ? r.v : null; },
async setMeta(k, v) { const db = await open(), t = tx(db, ['meta'], 'readwrite'); t.objectStore('meta').put({ k, v }); await wait(t); },
async range(d, from, to) {
const db = await open(), ix = tx(db, ['sales'], 'readonly').objectStore('sales').index('depotDate');
const rows = await req(ix.getAll(IDBKeyRange.bound([d, from || ''], [d, to == null ? '\uffff' : to], false, to != null)));
return rows.map(x => x.rec);
},
async each(d, from, to, fn) {
const db = await open(), ix = tx(db, ['sales'], 'readonly').objectStore('sales').index('depotDate');
await new Promise((res, rej) => {
const q = ix.openCursor(IDBKeyRange.bound([d, from || ''], [d, to == null ? '\uffff' : to], false, to != null));
q.onsuccess = () => { const c = q.result; if (!c) return res(); try { fn(c.value.rec); } catch (e) { return rej(e); } c.continue(); };
q.onerror = () => rej(q.error || err('STORAGE', 'Could not read'));
});
},
async countBefore(d, date) {
const db = await open(), ix = tx(db, ['sales'], 'readonly').objectStore('sales').index('depotDate');
return req(ix.count(IDBKeyRange.bound([d, ''], [d, date], false, true)));
},
};
}
function create(env) {
const A = env.adapter || idbAdapter();
const depot = () => String(env.depotKey() || '');
const need = () => { const d = depot(); if (!d) throw err('NO_DEPOT', 'No depot yet'); return d; };
const GEN = d => 'coldGen:' + d, CCK = d => 'cold:' + d, CUP = d => 'coldUpTo:' + d;
const freshCache = () => ({ v: 2, upTo: '', days: {}, groups: {}, kept: {}, refs: [], dirty: [] });
const newGen = () => Date.now() + '.' + Math.random().toString(36).slice(2, 8);
let mem = null, memD = '', memGen = null, verifiedD = '';
let chain = Promise.resolve();
const exclusive = fn => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
async function readCache(d) {
const g = await A.getMeta(GEN(d));
if (mem && memD === d && g === memGen) return mem;
const c = g == null ? null : await A.getMeta(CCK(d));
mem = c && c.v === 2 ? c : freshCache(); memD = d; memGen = c && c.v === 2 ? g : null; verifiedD = '';
return mem;
}
async function saveCache(d, c) {
const g = newGen();
await A.setMeta(CCK(d), c); await A.setMeta(CUP(d), c.upTo); await A.setMeta(GEN(d), g);
mem = c; memD = d; memGen = g;
}
function foldInto(c, accs, rec, refs) {
c.days[rec.date] = (c.days[rec.date] || 0) + 1;
if (keepFull(rec, refs)) { c.kept[rec.id] = rec; return; }
const k = accKey(rec), a = accs.get(k) || (accs.set(k, accNew(rec)), accs.get(k));
accAdd(a, rec);
}
const finish = (c, accs) => { accs.forEach((a, k) => { c.groups[k] = accDigest(a); }); };
async function rebuildDay(d, c, date, refs) {
Object.keys(c.groups).forEach(k => { if (c.groups[k].date === date) delete c.groups[k]; });
Object.keys(c.kept).forEach(id => { if (c.kept[id].date === date) delete c.kept[id]; });
delete c.days[date];
const accs = new Map();
await A.each(d, date, dayAdd(date, 1), r => foldInto(c, accs, r, refs));
finish(c, accs);
}
const sumDays = c => Object.keys(c.days).reduce((a, k) => a + c.days[k], 0);
async function touch(d, dates) {
const floor = dayAdd(localDay(Date.now()), -HOT_DAYS.min);
const old = Array.from(new Set(dates.filter(x => x && x < floor)));
if (!old.length) return;
return exclusive(async () => {
try {
const up = await A.getMeta(CUP(d));
const late = up ? old.filter(x => x < up) : [];
if (!late.length) return;
const c = await readCache(d);
late.forEach(x => { if (c.dirty.indexOf(x) < 0) c.dirty.push(x); });
await saveCache(d, c);
} catch (e) { console.warn('[sales] could not mark late records', e); }
});
}
const load = async o => { const d = need(); return exclusive(() => loadNow(d, o)); };
async function loadNow(d, o) {
o = o || {};
const hotDays = ledgerPolicy({ ledgerHotDays: o.hotDays }).hotDays;
const today = o.today || localDay(Date.now()), cut = dayAdd(today, -hotDays);
let c = await readCache(d), changed = false;
if (c.upTo > cut) { c = freshCache(); changed = true; }
if (c.upTo && verifiedD !== d) {
if ((await A.countBefore(d, c.upTo)) !== sumDays(c)) { c = freshCache(); changed = true; }
verifiedD = d;
}
const seen = new Set(c.refs), dirty = new Set(c.dirty);
const want = new Set(arr(o.returns).map(r => r && r.saleId).filter(Boolean));
for (const id of want) {
if (seen.has(id)) continue;
const rec = await A.get(d, id);
if (!rec) continue;
c.refs.push(id); seen.add(id); changed = true;
if (c.upTo && rec.date < c.upTo && !c.kept[id]) dirty.add(rec.date);
}
if (dirty.size) {
c.dirty = [];
for (const day of Array.from(dirty).sort()) if (day < c.upTo) await rebuildDay(d, c, day, seen);
changed = true;
}
if (cut > c.upTo) { const accs = new Map(); await A.each(d, c.upTo || '', cut, r => foldInto(c, accs, r, seen)); finish(c, accs); c.upTo = cut; changed = true; }
if (changed) { await saveCache(d, c); verifiedD = d; }
const hot = await A.range(d, cut, null);
const dg = Object.keys(c.groups).map(k => c.groups[k]), kept = Object.keys(c.kept).map(id => c.kept[id]);
const list = hot.concat(kept, dg).sort(byAt);
return { list, count: saleCount(list), cut, hotDays, folded: sumDays(c) - kept.length, groups: dg.length, kept: kept.length };
}
async function get(id) { return A.get(need(), String(id)); }
async function append(basket) {
const d = need(), rec = toRecord(basket, env.opts);
const bad = validate(rec);
if (bad) throw err('INVALID', 'The sale is not valid: ' + bad);
await A.add(d, rec);
touch(d, [rec.date]);
return rec;
}
async function all() { return (await A.all(need())).sort((a, b) => (a.at - b.at) || a.id.localeCompare(b.id)); }
async function pending() { return (await A.outbox(need())).length; }
async function push(cloud) {
const d = need(), queue = await A.outbox(d);
let sent = 0, lastErr = '';
for (const q of queue) {
const rec = await A.get(d, q.id);
if (!rec) { await A.unqueue(d, q.id); continue; }
const path = 'depots/' + d + '/sales/' + q.id;
try { await cloud.putIfAbsent(path, forCloud(rec)); await A.unqueue(d, q.id); sent++; continue; }
catch (e) {
const c = (e && e.code) || 'error';
if (c === 'NETWORK' || c === 'NO_AUTH') { lastErr = c; break; }
let there = null;
try { there = await cloud.get(path); } catch (e2) { lastErr = (e2 && e2.code) || 'error'; if (lastErr === 'NETWORK' || lastErr === 'NO_AUTH') break; await A.bump(d, q.id, lastErr); continue; }
if (there && typeof there === 'object' && there.tillId === rec.tillId) { await A.unqueue(d, q.id); sent++; }
else { lastErr = c; await A.bump(d, q.id, c); }
}
}
return { sent, left: (await A.outbox(d)).length, error: lastErr };
}
async function pull(cloud) {
const d = need(), ck = 'cursor:' + d;
let cursor = Number(await A.getMeta(ck)) || 0, start = cursor ? Math.max(0, cursor - OVERLAP_MS) : 0, added = 0, bad = 0;
for (let page = 0; page < MAX_PAGES; page++) {
const res = await cloud.query('depots/' + d + '/sales', 'orderBy=' + encodeURIComponent('"createdAt"') + '&startAt=' + start + '&limitToFirst=' + PAGE);
const ids = res && typeof res === 'object' ? Object.keys(res) : [];
if (!ids.length) break;
const good = []; let maxC = start;
ids.forEach(id => {
const x = fromCloud(id, res[id]);
if (x.rec) good.push(x.rec); else bad++;
if (x.createdAt > maxC) maxC = x.createdAt;
});
added += await A.addMany(d, good, false);
await touch(d, good.map(r => r.date));
if (maxC > cursor) cursor = maxC;
if (ids.length < PAGE || maxC <= start) break;
start = maxC;
}
await A.setMeta(ck, cursor);
return { added, bad };
}
async function importMany(list) {
const d = need(), good = [];
arr(list).forEach(r => { if (r && !validate(r)) good.push(JSON.parse(JSON.stringify(r))); });
const added = await A.addMany(d, good, true);
await touch(d, good.map(r => r.date));
return { added, skipped: arr(list).length - good.length };
}
return { append, all, load, get, pending, push, pull, importMany };
}
return { V, ID_RE, BATCH_NAME, DISC_MAX_PCT, PROMO_BY, toRecord, validate, forCloud, fromCloud, issuedRows, soldById, stockBook, batchBook, expiryBook, marginBook, reorderBook, reorderPolicy, REORDER_DEFAULTS, REORDER_RANGE, EXPIRY_WARN, daysUntil, fOf, baseQty, unitList, FACTOR_MAX, linePaid, methodsOf, netPrice, discountPolicy, discountSplit, discountJudge, pctText, promoCheck, promoList, promoDay, promoActive, promoMatches, promoText, promoLine, promoApply, discountParts, WHOLESALE, levelPolicy, levelApply, ledgerPolicy, HOT_DAYS, keepFull, foldCold, saleCount, coldCut, dayAdd, create, memAdapter, idbAdapter };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Sales;
function vatRows(lines,items,di,at){
const tpin=String(di&&di.tpin||'').trim();if(!tpin)return [];
const rate=Number(di.vatRate)>0?Number(di.vatRate):(new Date(at||Date.now()).getFullYear()>=2027?16.5:16);
let gross=0;(lines||[]).forEach(l=>{const it=(items||[]).find(i=>i.id===l.itemId||i.name===l.name);
if(!it||(it.vat!=='Z'&&it.vat!=='E'))gross+=(Number(l.price)||0)*(Number(l.qty)||0)-(Number(l.discount)||Number(l.promoDiscount)||0);});
return ['TPIN: '+tpin,'VAT '+rate+'% included: K '+(Math.round(gross*rate/(100+rate)*100)/100).toFixed(2),'This is not a ZRA tax invoice'];
}