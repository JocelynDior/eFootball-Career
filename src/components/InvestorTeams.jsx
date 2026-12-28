import { db, PATHS } from "../firebase";
import { ref, update } from "firebase/database";

const field = { width: "100%", padding: "14px", marginTop: "6px", background: "#14142e", border: "1px solid rgba(255,20,147,0.35)", borderRadius: "12px", color: "#fff", fontSize: "1.2rem" };

export default function InvestorTeams({ buyer }) {
  return (
    <div style={{ marginBottom: "20px", color: "#fff" }}>
      {!buyer.team ? <div>To buy players, first add a football club to an investor's assets on the Investors page.</div> : (
        <label>Your club
          <select style={field} value={buyer.team} onChange={e => update(ref(db, `${PATHS.accounts}/${buyer.uid}`), { activeTeam: e.target.value })}>
            {buyer.clubs.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}
