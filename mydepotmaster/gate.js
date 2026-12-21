const Gate = (function () {
'use strict';
const TRIAL_MS = 30 * 24 * 60 * 60 * 1000;
const SUB_GRACE_MS = 3 * 24 * 60 * 60 * 1000;
const TIER_FEATURES = {
free: [
'inventory_receive',
'inventory_issue',
'inventory_stock_count',
'commodity_receive',
'commodity_issue',
'commodity_stock_count',
'transport_log',
'staff_clock_in',
'staff_roster',
'contacts_view',
'books_view',
'dashboard_view',
'settings_basic',
'pos_till',
'daily_sales',
],
starter: [
'contacts_edit',
],
growth: [
'cloud_sync',
'export_csv',
'export_pdf_summary',
'books_edit',
'supplier_performance',
'budget_vs_actual',
'global_search',
'contacts_full',
],
pro: [
'payslip_generate',
'staff_id_card',
'staff_warnings',
'staff_leave',
'staff_multi_user',
'audit_log',
'export_json_backup',
'profit_loss',
'cash_flow',
'dashboard_customize',
'biometric_login',
'setup_checklist',
'custom_branding',
'ai_copilot',
'payroll_run',
'stock_check',
],
};
const TIER_ORDER = ['free', 'starter', 'growth', 'pro', 'lifetime'];
const LEGACY_TIERS = { multisite: 'pro' };
function normTier(t) {
t = typeof t === 'string' ? t.toLowerCase() : t;
return Object.prototype.hasOwnProperty.call(LEGACY_TIERS, t) ? LEGACY_TIERS[t] : t;
}
const TRIAL_TIER = 'pro';
function _tierFeatureSet(tier) {
tier = normTier(tier);
const idx = TIER_ORDER.indexOf(tier);
if (idx === -1) return new Set(TIER_FEATURES.free);
const features = new Set();
for (let i = 0; i <= idx; i++) {
(TIER_FEATURES[TIER_ORDER[i]] || []).forEach(f => features.add(f));
}
return features;
}
function computeEffectiveStatus(raw, trialStart, activeUntil) {
if (raw === 'suspended') return 'suspended';
if (raw === 'pending_approval') return 'pending_approval';
const now = Date.now();
if (raw === 'trial') {
const ts = trialStart || now;
if (now <= ts + TRIAL_MS) return 'trial';
if (now <= ts + TRIAL_MS + SUB_GRACE_MS) return 'trial_grace';
return 'trial_expired';
}
if (raw === 'active') {
if (!activeUntil || now <= activeUntil) return 'active';
if (now <= activeUntil + SUB_GRACE_MS) return 'expired_grace';
return 'expired';
}
return raw || 'trial';
}
const READ_ONLY_STATUSES = ['pending_approval', 'suspended', 'trial_grace', 'expired_grace'];
function statusOf(lic) {
return lic.effectiveStatus || lic.status || 'active';
}
function isSelfSuspended(data) {
return !!((data.depotInfo || {}).selfSuspended);
}
function tierOf(lic, data) {
const eff = statusOf(lic);
if (eff === 'trial') return TRIAL_TIER;
if (eff === 'active' || eff === 'expired_grace') return normTier(lic.tier || data.tier || 'pro');
return 'free';
}
function hasFeature(name, lic, data) {
return _tierFeatureSet(tierOf(lic, data)).has(name);
}
function isReadOnly(lic, data) {
return isSelfSuspended(data) || READ_ONLY_STATUSES.includes(statusOf(lic));
}
function reconcile(lic, now) {
const e = statusOf(lic);
let eff = e;
if (e === 'trial' && lic.trialStart && now >= lic.trialStart + TRIAL_MS) eff = 'trial_expired';
else if (e === 'active' && lic.activeUntil && now > lic.activeUntil + SUB_GRACE_MS) eff = 'expired';
return eff === e ? lic : Object.assign({}, lic, { effectiveStatus: eff });
}
const KEYS = Object.freeze({
license: 'mdm_license_cache',
stay: 'mdm_stay_signed_in',
posSession: 'mdm_pos_session',
till: 'mdm_till_v2',
});
const POS_SESSION_MS = 12 * 60 * 60 * 1000;
const RC_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const RC_CODE_RE = /^[A-HJ-KM-NP-Z2-9]{4}$/;
const RC_ID_RE = /^[0-9a-f]{24}$/;
function _err(code, msg) { const e = new Error(msg || code); e.code = code; return e; }
function _defaultRand(n) {
const a = new Uint8Array(n);
if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(a);
else for (let i = 0; i < n; i++) a[i] = Math.floor(Math.random() * 256);
return a;
}
function newTillCode(rand) {
rand = rand || _defaultRand;
let out = '';
while (out.length < 4) {
const bytes = rand(8);
for (let i = 0; i < bytes.length && out.length < 4; i++) {
if (bytes[i] < 248) out += RC_ALPHABET[bytes[i] % 31];
}
}
return out;
}
function newTillId(rand) {
return Array.from((rand || _defaultRand)(12)).map(b => (b & 255).toString(16).padStart(2, '0')).join('');
}
function _fnv(str) {
let h = 2166136261;
for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
return h.toString(36);
}
const _pad = n => String(n).padStart(6, '0');
function receiptNumbering(env) {
const storage = env.storage || (typeof localStorage !== 'undefined' ? localStorage : null);
const locks = env.locks !== undefined ? env.locks : (typeof navigator !== 'undefined' ? navigator.locks : null);
const now = env.now || Date.now;
const rand = env.rand || _defaultRand;
const sleep = env.sleep || (ms => new Promise(r => setTimeout(r, ms)));
const depot = () => String(env.depotKey() || 'local');
const SK = () => KEYS.till + ':' + depot();
const LK = () => KEYS.till + '_lock:' + depot();
const seal = s => { s.chk = _fnv([s.v, s.tillId, s.code, s.n, s.reg ? 1 : 0].join('|')); return s; };
const fresh = () => seal({ v: 2, tillId: newTillId(rand), code: newTillCode(rand), n: 0, reg: false });
function parse() {
let raw;
try { raw = storage.getItem(SK()); } catch (e) { throw _err('STORAGE', 'Storage is not available'); }
if (!raw) return null;
try {
const s = JSON.parse(raw);
if (s && s.v === 2 && RC_ID_RE.test(s.tillId) && RC_CODE_RE.test(s.code) && Number.isInteger(s.n) && s.n >= 0 &&
typeof s.reg === 'boolean' && s.chk === _fnv([s.v, s.tillId, s.code, s.n, s.reg ? 1 : 0].join('|'))) return s;
} catch (e) {}
return null;
}
function write(s) {
try { storage.setItem(SK(), JSON.stringify(s)); } catch (e) { throw _err('STORAGE', 'Could not save the receipt counter'); }
const back = parse();
if (!back || back.tillId !== s.tillId || back.code !== s.code || back.n !== s.n || back.reg !== s.reg) throw _err('STORAGE', 'Could not save the receipt counter');
}
function load() {
const s = parse();
if (s) return s;
const f = fresh(); write(f); return f;
}
async function storageLock(fn) {
const id = newTillId(rand), key = LK(), start = now();
for (;;) {
let cur = null; try { cur = JSON.parse(storage.getItem(key) || 'null'); } catch (e) {}
if (!cur || cur.exp < now()) {
try { storage.setItem(key, JSON.stringify({ id, exp: now() + 5000 })); } catch (e) { throw _err('STORAGE', 'Storage is not available'); }
await sleep(25);
let chk = null; try { chk = JSON.parse(storage.getItem(key) || 'null'); } catch (e) {}
if (chk && chk.id === id) {
try { return await fn(); }
finally { try { const c = JSON.parse(storage.getItem(key) || 'null'); if (c && c.id === id) storage.removeItem(key); } catch (e) {} }
}
}
if (now() - start > 8000) throw _err('LOCK', 'Another tab is holding the receipt counter');
await sleep(20 + Math.floor(rand(1)[0] % 30));
}
}
function withLock(fn) {
if (locks && locks.request) return locks.request('mdm_receipt_' + depot(), { mode: 'exclusive' }, () => fn());
return storageLock(fn);
}
const info = s => ({ code: s.code, tillId: s.tillId, registered: s.reg, last: s.n });
let busy = null;
function ensureRegistered() {
if (!busy) busy = _register().finally(() => { busy = null; });
return busy;
}
async function _register() {
for (let attempt = 0; attempt < 12; attempt++) {
const s = await withLock(async () => load());
if (s.reg) return info(s);
const path = 'depots/' + depot() + '/tills/' + s.code;
let ours = false;
const existing = await env.cloud.get(path);
if (existing && typeof existing === 'object') ours = existing.tillId === s.tillId;
else {
try { await env.cloud.putIfAbsent(path, { tillId: s.tillId, createdAt: { '.sv': 'timestamp' }, by: String((env.who && env.who()) || '').slice(0, 80) }); ours = true; }
catch (e) {
const again = await env.cloud.get(path);
if (again && typeof again === 'object') ours = again.tillId === s.tillId;
else throw e;
}
}
const done = await withLock(async () => {
const c = load();
if (c.tillId !== s.tillId) return null;
if (ours) { if (!c.reg) { const t = seal({ v: 2, tillId: c.tillId, code: c.code, n: c.n, reg: true }); write(t); return info(t); } return info(c); }
if (!c.reg && c.n === 0) write(seal({ v: 2, tillId: c.tillId, code: newTillCode(rand), n: 0, reg: false }));
return null;
});
if (done) return done;
}
throw _err('NO_CODE', 'Could not claim a till code');
}
function next() {
return withLock(async () => {
const s = load();
if (!s.reg) throw _err('NOT_REGISTERED', 'This till has not claimed its code yet');
const t = seal({ v: 2, tillId: s.tillId, code: s.code, n: s.n + 1, reg: true });
write(t);
return { receiptNo: t.code + '-' + _pad(t.n), tillId: t.tillId, code: t.code, seq: t.n };
});
}
function peek() { try { const s = parse(); return s ? info(s) : null; } catch (e) { return null; } }
return { ensureRegistered, next, peek };
}
function restCloud(o) {
const base = String(o.dbUrl).replace(/\/+$/, '');
const doFetch = o.fetch || ((u, i) => fetch(u, i));
async function call(path, init, qs) {
let res;
for (let attempt = 0; attempt < 2; attempt++) {
const tok = await o.idToken(attempt > 0);
if (!tok) throw _err('NO_AUTH', 'No cloud session');
const ac = o.appCheck ? await o.appCheck() : null;
const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
const timer = ctl ? setTimeout(() => ctl.abort(), o.timeoutMs || 12000) : null;
try {
res = await doFetch(base + '/' + path + '.json?auth=' + encodeURIComponent(tok) + (qs ? '&' + qs : ''),
Object.assign({}, init, { headers: Object.assign({}, init.headers, ac ? { 'X-Firebase-AppCheck': ac } : {}), signal: ctl ? ctl.signal : undefined }));
} catch (e) { throw _err('NETWORK', 'Network error'); }
finally { if (timer) clearTimeout(timer); }
if (res.status === 401 && attempt === 0) continue;
break;
}
return res;
}
return {
async get(path) {
const res = await call(path, { method: 'GET', headers: {} });
if (!res.ok) throw _err('HTTP_' + res.status, 'HTTP ' + res.status);
return res.json();
},
async query(path, qs) {
const res = await call(path, { method: 'GET', headers: {} }, qs);
if (!res.ok) throw _err('HTTP_' + res.status, 'HTTP ' + res.status);
return res.json();
},
async put(path, data) {
const res = await call(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
if (!res.ok) throw _err('HTTP_' + res.status, 'HTTP ' + res.status);
return res.json();
},
async putIfAbsent(path, data) {
const res = await call(path, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' }, body: JSON.stringify(data) });
if (res.status === 412) throw _err('EXISTS', 'Already exists');
if (!res.ok) throw _err('HTTP_' + res.status, 'HTTP ' + res.status);
return res.json();
},
};
}
const PIN_ROLES = Object.freeze(['admin', 'manager', 'data_entry']);
const PIN_ITER = 100000;
const PIN_MAX_TRIES = 5;
const PIN_LOCK_MS = 60 * 1000;
const PIN_LOCK_KEY = 'mdm_pin_lock';
function pinValid(p) { return typeof p === 'string' && /^\d{4,6}$/.test(p); }
function _hex(u8) { return Array.from(u8).map(b => b.toString(16).padStart(2, '0')).join(''); }
function _unhex(s) {
if (typeof s !== 'string' || s.length % 2 || /[^0-9a-f]/i.test(s)) throw _err('BAD_RECORD', 'Bad PIN record');
const out = new Uint8Array(s.length / 2);
for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
return out;
}
async function _pinDerive(pin, saltHex, iterations) {
if (typeof crypto === 'undefined' || !crypto.subtle || !crypto.subtle.deriveBits) {
throw _err('NO_CRYPTO', 'This phone cannot store or check a PIN (secure crypto is unavailable). Update the browser and use HTTPS.');
}
const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: _unhex(saltHex), iterations, hash: 'SHA-256' }, key, 256);
return _hex(new Uint8Array(bits));
}
function _sameHex(a, b) {
if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
let d = 0;
for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
return d === 0;
}
async function pinRecord(pin, now) {
if (!pinValid(pin)) throw _err('BAD_PIN', 'PIN must be 4 to 6 digits, numbers only.');
const s = _hex(_defaultRand(16));
const h = await _pinDerive(pin, s, PIN_ITER);
return { v: 1, s, i: PIN_ITER, h, at: typeof now === 'number' ? now : Date.now() };
}
async function pinCheck(pin, rec) {
if (!pinValid(pin) || !rec || typeof rec.h !== 'string' || typeof rec.s !== 'string') return false;
const it = Number(rec.i);
if (!(it >= 1000 && it <= 5000000)) return false;
let h; try { h = await _pinDerive(pin, rec.s, it); } catch (e) { if (e && e.code === 'NO_CRYPTO') throw e; return false; }
return _sameHex(h, rec.h);
}
function pinHolders(data) {
const users = data && Array.isArray(data.users) ? data.users : [];
return users.filter(u => u && PIN_ROLES.includes(String(u.role)) && u.pin && typeof u.pin.h === 'string' && u.pin.h);
}
async function pinFindApprover(pin, data) {
if (!pinValid(pin)) return null;
let found = null;
for (const u of pinHolders(data)) {
if (await pinCheck(pin, u.pin) && !found) found = { username: String(u.username || ''), role: String(u.role) };
}
return found;
}
function pinRequired(data, shiftOpen) {
return !!shiftOpen && !!(data && data.depotInfo && data.depotInfo.tillExitPin) && pinHolders(data).length > 0;
}
function _lockRead(storage) {
try { const o = JSON.parse(storage.getItem(PIN_LOCK_KEY) || 'null'); if (o && typeof o === 'object') return { n: Number(o.n) || 0, until: Number(o.until) || 0 }; } catch (e) {}
return { n: 0, until: 0 };
}
function _lockWrite(storage, o) { try { storage.setItem(PIN_LOCK_KEY, JSON.stringify(o)); } catch (e) {} }
function pinLockState(storage, now) {
const o = _lockRead(storage), left = Math.max(0, o.until - now);
return { locked: left > 0, left, triesLeft: Math.max(0, PIN_MAX_TRIES - o.n) };
}
function pinFailed(storage, now) {
const o = _lockRead(storage);
if (o.until > now) return { locked: true, left: o.until - now, triesLeft: 0 };
const n = o.n + 1;
if (n >= PIN_MAX_TRIES) { _lockWrite(storage, { n: 0, until: now + PIN_LOCK_MS }); return { locked: true, left: PIN_LOCK_MS, triesLeft: 0 }; }
_lockWrite(storage, { n, until: 0 });
return { locked: false, left: 0, triesLeft: PIN_MAX_TRIES - n };
}
function pinClear(storage) { try { storage.removeItem(PIN_LOCK_KEY); } catch (e) {} }
const CLOCK_KEY = 'mdm_clock';
const CLOCK_BLOCK_MS = 6 * 3600 * 1000;
const CLOCK_FRESH_MS = 10 * 60 * 1000;
const CLOCK_EVERY_MS = 5 * 60 * 1000;
const CLOCK_MAX_RTT = 30 * 1000;
const CLOCK_FLOOR = Date.UTC(2026, 10, 1);
function _clockRead(storage) {
try { const o = JSON.parse(storage.getItem(CLOCK_KEY) || 'null'); if (o && Number.isFinite(o.skew) && Number.isFinite(o.at)) return { skew: o.skew, at: o.at }; } catch (e) {}
return null;
}
function clockNote(storage, serverMs, sentAt, gotAt) {
if (!Number.isFinite(serverMs) || serverMs <= 0 || !Number.isFinite(sentAt) || !Number.isFinite(gotAt)) return null;
if (gotAt < sentAt || gotAt - sentAt > CLOCK_MAX_RTT) return null;
const s = { skew: Math.round(serverMs - (sentAt + gotAt) / 2), at: gotAt };
try { storage.setItem(CLOCK_KEY, JSON.stringify(s)); } catch (e) {}
return s;
}
function clockDue(storage, now) {
const s = _clockRead(storage);
return !s || now < s.at || now - s.at >= CLOCK_EVERY_MS;
}
function _span(ms) {
const m = Math.round(Math.abs(ms) / 60000);
if (m >= 2880) return Math.round(m / 1440) + ' days';
if (m >= 120) return Math.round(m / 60) + ' hours';
return m + ' minutes';
}
function clockProblem(storage, now) {
if (!(now >= CLOCK_FLOOR)) return 'This phone\u2019s date and time are wrong (it says ' + new Date(now).toISOString().slice(0, 10) + ').';
const s = _clockRead(storage);
if (s && now - s.at >= 0 && now - s.at <= CLOCK_FRESH_MS && Math.abs(s.skew) >= CLOCK_BLOCK_MS)
return 'This phone\u2019s clock is about ' + _span(s.skew) + (s.skew < 0 ? ' ahead of' : ' behind') + ' the real time.';
return '';
}
return {
clockNote, clockDue, clockProblem, CLOCK_KEY, CLOCK_BLOCK_MS, CLOCK_FRESH_MS, CLOCK_EVERY_MS, CLOCK_FLOOR,
TRIAL_MS, SUB_GRACE_MS, TIER_ORDER, TIER_FEATURES, TRIAL_TIER, READ_ONLY_STATUSES, KEYS, POS_SESSION_MS,
computeEffectiveStatus, tierFeatureSet: _tierFeatureSet, normTier, LEGACY_TIERS,
statusOf, isSelfSuspended, tierOf, hasFeature, isReadOnly, reconcile,
receiptNumbering, restCloud, newTillCode, newTillId, RC_ALPHABET,
PIN_ROLES, pinValid, pinRecord, pinCheck, pinHolders, pinFindApprover, pinRequired, pinLockState, pinFailed, pinClear,
};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Gate;