import { useState, useEffect, useMemo } from "react";
import { db } from "../firebase";
import { ref, onValue } from "firebase/database";
import { useAdmin } from "../context/AdminContext";

// Who is buying on the transfer market: the manager, or an investor buying for a club it owns.
export function useBuyer() {
  const { manager, investor } = useAdmin();
  const [cards, setCards] = useState({});
  useEffect(() => {
    if (!investor?.uid) return;
    return onValue(ref(db, "career_investors"), snap => setCards(snap.val() || {}));
  }, [investor?.uid]);

  return useMemo(() => {
    if (!investor) return manager;
    const owners = Object.entries(cards)
      .map(([id, c]) => ({ id, name: c.name, clubs: Object.values(c.assets || {}).filter(a => a.isClub).map(a => a.name) }))
      .filter(o => o.clubs.length);
    const owner = owners.find(o => o.id === investor.activeInvestor) || owners[0] || null;
    const team = owner ? (owner.clubs.includes(investor.activeTeam) ? investor.activeTeam : owner.clubs[0]) : null;
    return { uid: investor.uid, username: investor.username, role: "investor", investorId: owner?.id || null, investorName: owner?.name || null, team, owners };
  }, [manager, investor, cards]);
}
