import { useState, useEffect, useMemo } from "react";
import { db } from "../firebase";
import { ref, onValue } from "firebase/database";
import { useAdmin } from "../context/AdminContext";

// Who is buying on the transfer market: the manager, or an investor acting as one of the clubs they own.
export function useBuyer() {
  const { manager, investor } = useAdmin();
  const [cards, setCards] = useState({});
  useEffect(() => {
    if (!investor?.uid) return;
    return onValue(ref(db, "career_investors"), snap => setCards(snap.val() || {}));
  }, [investor?.uid]);

  return useMemo(() => {
    if (!investor) return manager;
    // Every club owned, across all investor profiles, in one list.
    const clubs = [...new Set(Object.values(cards).flatMap(c => Object.values(c.assets || {}).filter(a => a.isClub).map(a => a.name)))].sort();
    const team = clubs.includes(investor.activeTeam) ? investor.activeTeam : clubs[0] || null;
    return { uid: investor.uid, username: investor.username, role: "investor", team, clubs };
  }, [manager, investor, cards]);
}
