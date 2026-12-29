import { onValue } from "firebase/database";

// Shows what was loaded last time straight away, then keeps it fresh from the database.
// Use it like onValue (the callback gets something with val()). Never use it for accounts or keys.
const PREFIX = "cache:";
const MAX_STORED = 1_000_000; // bigger values are only remembered until the app is closed
const memory = new Map();

function read(key) {
  if (memory.has(key)) return memory.get(key);
  try { return localStorage.getItem(PREFIX + key); } catch { return null; }
}

function write(key, text) {
  memory.set(key, text);
  try {
    if (text.length <= MAX_STORED) localStorage.setItem(PREFIX + key, text);
    else localStorage.removeItem(PREFIX + key);
  } catch { /* storage full or blocked: the memory copy still works */ }
}

export function onCached(source, callback, key = source.toString()) {
  const saved = read(key);
  if (saved !== null) {
    try { const value = JSON.parse(saved); callback({ val: () => value }); } catch { /* unreadable: wait for the database */ }
  }
  return onValue(source, (snap) => {
    write(key, JSON.stringify(snap.val()));
    callback(snap);
  });
}
