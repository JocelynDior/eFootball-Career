import { useEffect, useMemo, useState } from "react";
import { onValue } from "firebase/database";
import { db, PATHS, ref, push, update, remove } from "../../firebase";
import { ChatBox, useMe } from "./ManagersTab";

// ─────────────────────────────────────────────────────────────────────────
// Messages > Meetings.
// Managers and the admin can request a meeting (title, date/time, who to invite).
// Invited managers accept or decline. The requester, everyone who accepted, and
// the admin share a live group chat for that meeting.
//
// Meeting: career_meetings/{id} = {
//   title, startsAt (ms), createdAt,
//   requestedBy: { id, name },
//   invited:   { uid: { name, team } },
//   responses: { uid: "pending" | "accepted" | "declined" }
// }
// Group chat: career_chats/meeting_{id}/messages (see ManagersTab.jsx)
// ─────────────────────────────────────────────────────────────────────────

const PINK = "#FF1493";

const field = {
  width: "100%", padding: "14px 18px", borderRadius: "14px", border: "1px solid rgba(255,20,147,0.35)",
  background: "rgba(255,255,255,0.07)", color: "#fff", fontFamily: "inherit", fontSize: "1.15rem", outline: "none",
  marginBottom: "14px",
};

const bigBtn = (bg, color = "#fff", border = "none") => ({
  padding: "12px 26px", borderRadius: "14px", border, background: bg, color, fontFamily: "inherit",
  fontWeight: 800, fontSize: "1.1rem", cursor: "pointer",
});

const STATUS_STYLE = {
  accepted: { label: "Accepted", color: "#00ff88", bg: "rgba(0,255,136,0.12)" },
  declined: { label: "Declined", color: "#ff6b6b", bg: "rgba(255,80,80,0.12)" },
  pending: { label: "Waiting", color: "#ffcc33", bg: "rgba(255,204,51,0.12)" },
};

function whenLabel(ts) {
  return new Date(ts).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/* ─── Request form ────────────────────────────────────────────────────── */
function RequestForm({ me, managers, onDone, onCancel }) {
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [picked, setPicked] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setError("");
    const startsAt = new Date(when).getTime();
    const ids = Object.keys(picked).filter((id) => picked[id]);
    if (!title.trim()) return setError("Give the meeting a title.");
    if (!when || Number.isNaN(startsAt)) return setError("Pick a date and time.");
    if (ids.length === 0) return setError("Invite at least one manager.");

    setSaving(true);
    try {
      const invited = {};
      const responses = {};
      ids.forEach((id) => {
        const m = managers.find((x) => x.id === id);
        invited[id] = { name: m?.name || "Manager", team: m?.team || "" };
        responses[id] = "pending";
      });
      await push(ref(db, "career_meetings"), {
        title: title.trim().slice(0, 120), startsAt, createdAt: Date.now(),
        requestedBy: { id: me.id, name: me.name }, invited, responses,
      });
      onDone();
    } catch (e) {
      console.error("Meeting request failed:", e);
      setError("Could not send the request. Please try again.");
      setSaving(false);
    }
  }

  return (
    <div style={{ background: "rgba(255,20,147,0.07)", border: "1px solid rgba(255,20,147,0.3)", borderRadius: "22px", padding: "24px", marginBottom: "24px" }}>
      <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.8rem", letterSpacing: "2px", color: PINK, marginBottom: "16px" }}>Request a meeting</div>

      <input style={field} placeholder="Title (e.g. Transfer talk)" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      <input style={field} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />

      <div style={{ fontWeight: 800, fontSize: "1.1rem", marginBottom: "10px" }}>Invite</div>
      <div style={{ maxHeight: "300px", overflowY: "auto", marginBottom: "14px" }}>
        {managers.length === 0 && <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1.05rem" }}>No managers with a team to invite yet.</div>}
        {managers.map((m) => (
          <label key={m.id} style={{ display: "flex", alignItems: "center", gap: "14px", padding: "12px 14px", marginBottom: "8px", borderRadius: "14px", cursor: "pointer", background: picked[m.id] ? "rgba(255,20,147,0.2)" : "rgba(255,255,255,0.05)", border: `1px solid ${picked[m.id] ? PINK : "rgba(255,255,255,0.12)"}` }}>
            <input type="checkbox" checked={!!picked[m.id]} onChange={(e) => setPicked((p) => ({ ...p, [m.id]: e.target.checked }))} style={{ width: "22px", height: "22px", accentColor: PINK }} />
            <span style={{ fontWeight: 700, fontSize: "1.15rem" }}>{m.name}</span>
            <span style={{ color: "rgba(255,255,255,0.55)", fontSize: "1rem" }}>{m.team}</span>
          </label>
        ))}
      </div>

      {error && <div style={{ color: "#ff8080", fontWeight: 700, fontSize: "1.05rem", marginBottom: "12px" }}>{error}</div>}

      <div style={{ display: "flex", gap: "12px" }}>
        <button onClick={submit} disabled={saving} style={{ ...bigBtn(PINK), opacity: saving ? 0.6 : 1 }}>{saving ? "Sending..." : "Send request"}</button>
        <button onClick={onCancel} style={bigBtn("transparent", "#fff", "1px solid rgba(255,255,255,0.3)")}>Cancel</button>
      </div>
    </div>
  );
}

/* ─── One meeting ─────────────────────────────────────────────────────── */
function MeetingCard({ meeting, me, onOpenChat }) {
  const invited = meeting.invited || {};
  const responses = meeting.responses || {};
  const isRequester = meeting.requestedBy?.id === me.id;
  const myResponse = responses[me.id];
  const acceptedCount = Object.values(responses).filter((r) => r === "accepted").length;
  const inChat = me.isAdmin || isRequester || myResponse === "accepted";
  const past = meeting.startsAt < Date.now() - 3 * 3600 * 1000;

  async function respond(answer) {
    try {
      await update(ref(db), { [`career_meetings/${meeting.id}/responses/${me.id}`]: answer });
    } catch (e) {
      console.error(e);
      alert("Could not save your answer. Please try again.");
    }
  }

  async function cancel() {
    if (!window.confirm("Cancel this meeting? The group chat will stay but nobody can reach it from here.")) return;
    try { await remove(ref(db, `career_meetings/${meeting.id}`)); } catch (e) { console.error(e); }
  }

  return (
    <div style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,20,147,0.25)", borderRadius: "22px", padding: "22px 24px", marginBottom: "16px", opacity: past ? 0.6 : 1 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
        <div style={{ fontWeight: 800, fontSize: "1.4rem", overflowWrap: "anywhere" }}>{meeting.title}</div>
        <div style={{ color: PINK, fontWeight: 800, fontSize: "1.1rem" }}>{whenLabel(meeting.startsAt)}</div>
      </div>
      <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1rem", margin: "4px 0 14px" }}>Requested by {meeting.requestedBy?.name || "someone"}</div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "16px" }}>
        {Object.entries(invited).map(([uid, who]) => {
          const s = STATUS_STYLE[responses[uid]] || STATUS_STYLE.pending;
          return (
            <span key={uid} style={{ background: s.bg, color: s.color, border: `1px solid ${s.color}55`, borderRadius: "30px", padding: "6px 14px", fontWeight: 700, fontSize: "1rem" }}>
              {who.name}{who.team ? ` (${who.team})` : ""}: {s.label}
            </span>
          );
        })}
      </div>

      <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
        {myResponse === "pending" && (
          <>
            <button onClick={() => respond("accepted")} style={bigBtn("#00c46a")}>Accept</button>
            <button onClick={() => respond("declined")} style={bigBtn("transparent", "#ff8080", "2px solid #ff8080")}>Decline</button>
          </>
        )}
        {myResponse === "declined" && <button onClick={() => respond("accepted")} style={bigBtn("transparent", "#fff", "1px solid rgba(255,255,255,0.3)")}>Change to Accept</button>}
        {inChat && acceptedCount > 0 && <button onClick={() => onOpenChat(meeting)} style={bigBtn(PINK)}>Open group chat</button>}
        {inChat && acceptedCount === 0 && <span style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.05rem", alignSelf: "center" }}>The group chat opens when someone accepts.</span>}
        {(isRequester || me.isAdmin) && <button onClick={cancel} style={bigBtn("transparent", "#ff8080", "1px solid rgba(255,128,128,0.5)")}>Cancel meeting</button>}
      </div>
    </div>
  );
}

/* ─── Meetings tab ────────────────────────────────────────────────────── */
export default function MeetingsTab() {
  const me = useMe();
  const [accounts, setAccounts] = useState({});
  const [meetings, setMeetings] = useState({});
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [chat, setChat] = useState(null);

  useEffect(() => {
    const u1 = onValue(ref(db, PATHS.accounts), (snap) => setAccounts(snap.val() || {}));
    const u2 = onValue(ref(db, "career_meetings"), (snap) => { setMeetings(snap.val() || {}); setLoading(false); });
    return () => { u1(); u2(); };
  }, []);

  const managers = useMemo(() => (
    Object.entries(accounts)
      .filter(([uid, acc]) => acc?.role === "manager" && acc.team && uid !== me?.id)
      .map(([uid, acc]) => ({ id: uid, name: acc.username || "Manager", team: acc.team }))
      .sort((a, b) => a.team.localeCompare(b.team))
  ), [accounts, me?.id]);

  // My meetings: I asked for it, I was invited, or I am the admin. Upcoming first, past ones last.
  const mine = useMemo(() => {
    if (!me) return [];
    const now = Date.now() - 3 * 3600 * 1000;
    const list = Object.entries(meetings)
      .map(([id, m]) => ({ id, ...m }))
      .filter((m) => me.isAdmin || m.requestedBy?.id === me.id || (m.invited && m.invited[me.id]));
    const upcoming = list.filter((m) => m.startsAt >= now).sort((a, b) => a.startsAt - b.startsAt);
    const past = list.filter((m) => m.startsAt < now).sort((a, b) => b.startsAt - a.startsAt);
    return [...upcoming, ...past];
  }, [meetings, me]);

  if (!me) {
    return <div style={{ textAlign: "center", color: "rgba(255,255,255,0.55)", padding: "60px 10px", fontSize: "1.2rem" }}>Log in to request or join meetings.</div>;
  }

  if (chat) {
    const names = [chat.requestedBy?.name, ...Object.entries(chat.invited || {})
      .filter(([uid]) => (chat.responses || {})[uid] === "accepted").map(([, who]) => who.name), "Admin"]
      .filter(Boolean);
    return (
      <ChatBox
        threadId={`meeting_${chat.id}`}
        me={me}
        group
        title={chat.title}
        subtitle={`${whenLabel(chat.startsAt)} · ${[...new Set(names)].join(", ")}`}
        onBack={() => setChat(null)}
      />
    );
  }

  return (
    <div>
      {!creating && (
        <button onClick={() => setCreating(true)} style={{ ...bigBtn(PINK), width: "100%", padding: "18px", fontSize: "1.3rem", marginBottom: "24px" }}>
          + Request a meeting
        </button>
      )}
      {creating && <RequestForm me={me} managers={managers} onDone={() => setCreating(false)} onCancel={() => setCreating(false)} />}

      {loading && <div style={{ textAlign: "center", color: "rgba(255,255,255,0.5)", padding: "40px", fontSize: "1.1rem" }}>Loading meetings...</div>}
      {!loading && mine.length === 0 && !creating && (
        <div style={{ textAlign: "center", color: "rgba(255,255,255,0.5)", padding: "40px", fontSize: "1.1rem" }}>No meetings yet.</div>
      )}
      {mine.map((m) => <MeetingCard key={m.id} meeting={m} me={me} onOpenChat={setChat} />)}
    </div>
  );
}
