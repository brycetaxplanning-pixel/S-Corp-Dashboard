// On-device storage for the payroll page, the same way the owner's other pages save:
// records in localStorage, proof files in IndexedDB. Exposes the small db/assets API app.js uses.
import { SEED } from './seed.js?v=1798256810';

const KEY = 'payroll.data.v1';
const listeners = [];
let data = {};
let n = Date.now();

function load() {
  try { data = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { data = null; }
  if (!data || typeof data !== 'object' || !Object.keys(data).some((k) => k.startsWith('clients/'))) { data = { ...(data && typeof data === 'object' ? data : {}), ...JSON.parse(JSON.stringify(SEED)) }; save(); }
}
// One-time data fixes, applied once per device.
const PATCHES = [
  ['2026-12-25-christina-adhoc', (d) => { const c = d['clients/christina-houston']; if (c && !c.payFrequency) c.payFrequency = 'adhoc'; }],
  ['2026-12-26-schedules', (d) => {
    const f = {'christina-houston': 'adhoc', 'allie-epstein': 'biweekly', 'jake-connelly': 'monthly', 'yanelle-suarez-davis': 'monthly', 'eytan-namiech': 'semimonthly', 'kenni-walker': 'semimonthly', 'cameron-wells': 'semimonthly'};
    for (const [slug, freq] of Object.entries(f)) { const c = d[`clients/${slug}`]; if (c) c.payFrequency = freq; }
    for (const [k, c] of Object.entries(d)) if (k.startsWith('clients/')) c.depositSchedule = 'monthly';
  }],
];
function patch() {
  let done = [];
  try { done = JSON.parse(localStorage.getItem('payroll.patches') || '[]'); } catch { done = []; }
  let changed = false;
  for (const [id, fn] of PATCHES) if (!done.includes(id)) { fn(data); done.push(id); changed = true; }
  if (changed) { save(); localStorage.setItem('payroll.patches', JSON.stringify(done)); }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(data)); }
  catch (e) { throw new Error('Could not save on this phone (storage full or blocked). Download a backup from the Backup section.'); }
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const merge = (a, b) => {
  const o = { ...a };
  for (const [k, v] of Object.entries(b)) {
    o[k] = v && typeof v === 'object' && !Array.isArray(v) && a?.[k] && typeof a[k] === 'object' && !Array.isArray(a[k]) ? merge(a[k], v) : v;
  }
  return o;
};
function snap(col) {
  const docs = Object.entries(data).filter(([p]) => p.startsWith(col + '/')).map(([p, d]) => ({ id: p.slice(col.length + 1), data: () => clone(d) }));
  return { docs, metadata: { fromCache: false } };
}
const notify = (col) => queueMicrotask(() => listeners.filter((l) => l.col === col).forEach((l) => l.fn(snap(col))));
function ref(path) {
  const col = path.split('/')[0];
  return {
    set: async (d) => { data[path] = clone(d); save(); notify(col); },
    update: async (d) => { if (!(path in data)) throw new Error('That record no longer exists.'); data[path] = merge(data[path], clone(d)); save(); notify(col); },
    delete: async () => { delete data[path]; save(); notify(col); },
  };
}
export const db = {
  doc: ref,
  collection: (col) => ({
    add: async (d) => { const r = ref(`${col}/${(++n).toString(36)}`); await r.set(d); return r; },
    onSnapshot: (fn) => { listeners.push({ col, fn }); queueMicrotask(() => fn(snap(col))); return () => {}; },
  }),
};

// ---- proof files (IndexedDB) ----
let idb;
function openIdb() {
  if (idb) return idb;
  idb = new Promise((res, rej) => {
    const r = indexedDB.open('payroll-files', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return idb;
}
async function tx(mode, fn) {
  const d = await openIdb();
  return new Promise((res, rej) => {
    const t = d.transaction('files', mode);
    const req = fn(t.objectStore('files'));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
}
export const assets = {
  async upload(blob) {
    const id = 'f' + (++n).toString(36);
    await tx('readwrite', (s) => s.put(blob, id));
    return { id, contentType: blob.type };
  },
  async open(id) {
    const blob = await tx('readonly', (s) => s.get(id));
    if (!blob) throw new Error('That file is not on this phone. It may have been saved on another device.');
    return URL.createObjectURL(blob);
  },
};

// ---- backup / restore ----
const toB64 = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
export async function backup() {
  const files = {};
  const keys = await tx('readonly', (s) => s.getAllKeys()) || [];
  for (const k of keys) { const b = await tx('readonly', (s) => s.get(k)); if (b) files[k] = await toB64(b); }
  return new Blob([JSON.stringify({ app: 'payroll', version: 1, savedAt: new Date().toISOString(), data, files })], { type: 'application/json' });
}
export async function restore(text) {
  const j = JSON.parse(text);
  if (j.app !== 'payroll' || !j.data) throw new Error('That is not a payroll backup file.');
  if (j.kind === 'merge') {
    // Bank data import: adds to what's on this phone. A transaction already here (and any category you set) is kept.
    let added = 0;
    for (const [k, v] of Object.entries(j.data)) {
      if (k.startsWith('transactions/')) { if (!(k in data)) { data[k] = v; added++; } }
      else data[k] = data[k] && typeof data[k] === 'object' ? { ...data[k], ...v } : v;
    }
    save();
    for (const col of new Set(listeners.map((l) => l.col))) notify(col);
    return { merged: true, added };
  }
  for (const [k, url] of Object.entries(j.files || {})) {
    const blob = await (await fetch(url)).blob();
    await tx('readwrite', (s) => s.put(blob, k));
  }
  data = j.data; save();
  for (const col of new Set(listeners.map((l) => l.col))) notify(col);
}

if (!location.hash.startsWith('#r=')) { load(); patch(); }
