import { useState, useEffect, useMemo } from "react";
import { db, PATHS } from "../firebase";
import { ref, query, orderByChild, startAt, equalTo } from "firebase/database";
import { onCached } from "../utils/cache";

export const RECENT_DAYS = 5;
const PATH = `${PATHS.transfers}/negotiations`;
const toList = (data) => Object.entries(data || {}).map(([id, v]) => ({ id, ...v }));

// Offers from the last 5 days, plus any still waiting for an answer. With `all`, every saved offer.
export function useNegotiations(all) {
  const [since] = useState(() => Date.now() - RECENT_DAYS * 86400000);
  const [recent, setRecent] = useState(null);
  const [pending, setPending] = useState(null);
  const [everything, setEverything] = useState(null);

  useEffect(() => {
    const a = onCached(query(ref(db, PATH), orderByChild("createdAt"), startAt(since)), s => setRecent(toList(s.val())), "negotiations:recent");
    const b = onCached(query(ref(db, PATH), orderByChild("status"), equalTo("pending")), s => setPending(toList(s.val())), "negotiations:pending");
    return () => { a(); b(); };
  }, [since]);

  useEffect(() => {
    if (!all) return;
    return onCached(ref(db, PATH), s => setEverything(toList(s.val())));
  }, [all]);

  return useMemo(() => {
    if (all && everything) return { list: everything, loaded: true, complete: true };
    const byId = new Map();
    for (const o of recent || []) if ((o.createdAt || 0) >= since || o.status === "pending") byId.set(o.id, o);
    for (const o of pending || []) byId.set(o.id, o);
    return { list: [...byId.values()], loaded: recent !== null && pending !== null, complete: false };
  }, [all, everything, recent, pending, since]);
}
