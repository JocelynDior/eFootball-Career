import { useEffect, useMemo, useState } from "react";
import { db } from "../firebase";
import { ref } from "firebase/database";
import { normName } from "../utils/uefaLinks";
import { onCached } from "../utils/cache";

// The flat-table teams PLUS every team inside a group
// (career_<league>/seasons/season_<n>/groups/<g>/teams/<t>), without duplicates.
// The UEFA result modals use this so the opponent list is complete in both
// league-table mode and group-stage mode.
export default function useUefaTeams(league, season, flatTeams = []) {
  const [groupTeams, setGroupTeams] = useState([]);
  useEffect(() => {
    if (!league || season === undefined || season === null) return;
    const unsub = onCached(ref(db, `career_${league}/seasons/season_${season}/groups`), snap => {
      const list = [];
      for (const [gKey, g] of Object.entries(snap.val() || {})) {
        for (const [tKey, t] of Object.entries(g?.teams || {})) {
          if (t?.name) list.push({ key: `${gKey}/${tKey}`, ...t, group: g.name || gKey });
        }
      }
      setGroupTeams(list);
    }, () => setGroupTeams([]));
    return () => unsub();
  }, [league, season]);

  return useMemo(() => {
    const seen = new Set(), out = [];
    for (const t of [...flatTeams, ...groupTeams]) {
      const n = normName(t?.name);
      if (!n || seen.has(n)) continue;
      seen.add(n);
      out.push(t);
    }
    return out;
  }, [flatTeams, groupTeams]);
}
