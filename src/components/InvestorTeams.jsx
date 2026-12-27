import { db, PATHS } from "../firebase";
import { ref, update } from "firebase/database";

const field = { width: "100%", padding: "14px", marginTop: "6px", marginBottom: "12px", background: "#14142e", border: "1px solid rgba(255,20,147,0.35)", borderRadius: "12px", color: "#fff", fontSize: "1.2rem" };

export default function InvestorTeams({ buyer }) {
  const base = ref(db, `${PATHS.accounts}/${buyer.uid}`);
  const owner = buyer.owners.find(o => o.id === buyer.investorId);
  return (
    <div style={{ marginBottom: "20px", padding: "20px", borderRadius: "16px", border: "1px solid #ffd166", color: "#fff" }}>
      {!owner ? <div>To buy players, first add a football club to an investor's assets on the Investors page.</div> : (
        <>
          <label>Buying as
            <select style={field} value={owner.id} onChange={e => update(base, { activeInvestor: e.target.value })}>
              {buyer.owners.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
          <label>For club
            <select style={field} value={buyer.team} onChange={e => update(base, { activeTeam: e.target.value })}>
              {owner.clubs.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </>
      )}
    </div>
  );
}
