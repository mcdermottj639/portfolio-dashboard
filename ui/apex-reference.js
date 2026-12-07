/* Private, display-only research levels. The nonextractable device key is
   stored beside the ciphertext. Scripts with same-origin access can still
   use it. This cache does not authenticate the source of an import. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ApexReference = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const header = 'date,symbol,stop,take_profit';
  const maxRows = 100, maxBytes = 16 * 1024;
  const decimal = /^(?:0|[1-9]\d{0,6})(?:\.\d{1,4})?$/;
  const exact = (obj, names) => obj !== null && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === names.length && names.every(k => Object.prototype.hasOwnProperty.call(obj,k));
  function check(ok, message) {
    if (!ok) throw new Error(message || 'Invalid research levels.');
  }
  function validDay(day) {
    check(typeof day === 'string' && /^(?!0000)\d{4}-\d\d-\d\d$/.test(day) &&
      Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10) === day,
    'A valid calendar date is required.');
  }
  // Rebuild the allowlisted document at every boundary, including after
  // decryption. Never put source text or rejected field values in errors.
  function validate(doc) {
    check(exact(doc,['day','rows']));
    const {day,rows} = doc;
    validDay(day);
    check(Array.isArray(rows) && rows.length > 0 && rows.length <= maxRows, 'Include 1 to 100 rows.');
    const seen = new Set();
    return {day,rows:Array.from(rows,row => {
      check(exact(row,['sym','stop','target']));
      const {sym,stop,target} = row;
      check(typeof sym === 'string' && sym.length <= 10 && /^[A-Z][A-Z0-9]*(?:[.-][A-Z0-9]+)?$/.test(sym),
        'Use uppercase stock symbols.');
      check(sym !== 'IREN', 'Leave the owner-managed holding out.');
      check(!seen.has(sym), 'Use each symbol once.');
      seen.add(sym);
      check([stop,target].every(n => Number.isFinite(n) && n > 0 && decimal.test(String(n))) && stop < target,
        'Use positive prices with the stop below the take-profit.');
      return {sym,stop,target};
    })};
  }
  function parse(text, day) {
    validDay(day);
    check(typeof text === 'string' && text.length <= maxBytes && new TextEncoder().encode(text).length <= maxBytes,
      'Use a CSV up to 16 KiB.');
    const lines = text.replace(/^\uFEFF/,'').replace(/\r?\n$/,'').split(/\r?\n/);
    check(lines.shift() === header, 'Use the header ' + header + '.');
    check(lines.length <= maxRows, 'Include 1 to 100 rows.');
    const rows = lines.map(line => {
      const fields = line.split(',');
      check(fields.length === 4, 'Use exactly four fields per row.');
      const [date,sym,stop,target] = fields;
      check(date === day, 'Every row must match the expected date.');
      check(decimal.test(stop) && decimal.test(target), 'Use plain prices with up to four decimal places.');
      return {sym,stop:Number(stop),target:Number(target)};
    });
    return validate({day,rows});
  }

  const unavailable = () => new Error('Device research storage is unavailable.');
  function storage(mode, operation) {
    return new Promise((resolve,reject) => {
      let blocked = false;
      const request = indexedDB.open('pf_apex_reference',1);
      request.onupgradeneeded = () => request.result.createObjectStore('cache');
      request.onerror = () => reject(unavailable());
      request.onblocked = () => { blocked = true; reject(unavailable()); };
      request.onsuccess = () => {
        const db = request.result;
        try {
          if (blocked) return;
          const tx = db.transaction('cache',mode);
          tx.onabort = tx.onerror = () => reject(unavailable());
          const result = operation(tx.objectStore('cache'));
          tx.oncomplete = () => resolve(result.result);
        } catch (_) { reject(unavailable()); }
        finally { db.close(); } // Already started transactions can finish.
      };
    });
  }
  // Keep calls in order within a tab. In particular, a clear during key
  // generation must run after that write. A failed operation must not block retries.
  let pending = Promise.resolve();
  function queue(fn) {
    const task = pending.then(fn);
    pending = task.then(() => {}, () => {});
    return task;
  }
  async function save(doc) {
    const plain = new TextEncoder().encode(JSON.stringify(validate(doc)));
    return queue(async () => {
      const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,plain);
      await storage('readwrite',store => store.put({key,iv,ciphertext},'current'));
    });
  }
  // Decryption runs outside IndexedDB. Recheck the per-save IV and delete
  // in one transaction so another tab's replacement survives that gap.
  async function retireIfUnchanged(iv) {
    await storage('readwrite',store => {
      const request = store.get('current');
      request.onsuccess = () => {
        const current = request.result?.iv;
        if (current instanceof Uint8Array && current.length === iv.length &&
            iv.every((byte,i) => byte === current[i])) store.delete('current');
      };
      return request;
    });
  }
  async function read(day, {retire=false}={}) {
    validDay(day);
    return queue(async () => {
      const record = await storage('readonly',store => store.get('current'));
      if (record === undefined) return null;
      let doc;
      try {
        check(exact(record,['key','iv','ciphertext']));
        const {key,iv,ciphertext} = record;
        check(key.extractable === false && key.algorithm.name === 'AES-GCM' && key.algorithm.length === 256 &&
          iv instanceof Uint8Array && iv.length === 12 && ciphertext instanceof ArrayBuffer && ciphertext.byteLength <= maxBytes);
        const bytes = await crypto.subtle.decrypt({name:'AES-GCM',iv},key,ciphertext);
        doc = validate(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
      } catch (_) { throw new Error('Saved research could not be verified. Import it again.'); }
      if (doc.day < day || (doc.day === day && retire === true)) {
        await retireIfUnchanged(record.iv);
        return null;
      }
      return doc.day === day ? doc : null;
    });
  }
  async function clear() {
    return queue(async () => { await storage('readwrite',store => store.clear()); });
  }
  return Object.freeze({parse,save,read,clear});
});
