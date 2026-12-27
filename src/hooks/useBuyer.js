import { useMemo } from "react";
import { useAdmin } from "../context/AdminContext";

// Who is buying on the transfer market: the manager, or an investor acting for one of his teams.
export function useBuyer() {
  const { manager, investor } = useAdmin();
  return useMemo(() => {
    if (!investor) return manager;
    const teams = Object.values(investor.teams || {});
    const team = teams.includes(investor.activeTeam) ? investor.activeTeam : teams[0] || null;
    return { uid: investor.uid, username: investor.username, role: "investor", team };
  }, [manager, investor]);
}
