'use strict';

function makeCache(defaultTtlSeconds = 300) {
  const ttl = Math.max(0, Number(defaultTtlSeconds)) * 1000;
  const map = new Map();
  return {
    get(key) {
      const e = map.get(key);
      if (!e) return undefined;
      if (e.expiresAt && e.expiresAt < Date.now()) { map.delete(key); return undefined; }
      return e.value;
    },
    set(key, value) { map.set(key, { value, expiresAt: ttl ? Date.now() + ttl : 0 }); },
    clear() { map.clear(); }
  };
}

module.exports = { makeCache };


