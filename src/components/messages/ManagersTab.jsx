import { useEffect, useMemo, useRef, useState } from "react";
import { onValue, query, limitToLast } from "firebase/database";
import { db, PATHS, ref, push } from "../../firebase";
import { useAdmin } from "../../context/AdminContext";

// ─────────────────────────────────────────────────────────────────────────
// Messages > Managers: every account with role "manager" AND an assigned team
// (no team = not shown), with a team badge. Tap one to open a live 1-to-1 chat.
// The admin can message any manager; a manager sees an "Admin" row on top so
// they can answer.
//
// Thread id = the two ids sorted and joined with "__"  (the admin's id is "admin").
// Messages: career_chats/{threadId}/messages/{pushId} = { from, fromName, text, createdAt }
//
// ChatBox and useMe are exported because the Meetings tab reuses them.
// ─────────────────────────────────────────────────────────────────────────

const PINK = "#FF1493";

// Who is using the site: the admin (admin view) or the logged-in manager.
export function useMe() {
  const { isAdmin, manager } = useAdmin();
  if (isAdmin) return { id: "admin", name: "Admin", isAdmin: true };
  if (manager?.uid) return { id: manager.uid, name: manager.username || "Manager", isAdmin: false, team: manager.team || null };
  return null;
}

export function threadIdFor(a, b) {
  return [a, b].sort().join("__");
}

function timeLabel(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const today = new Date();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === today.toDateString() ? time : `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`;
}

/* ─── Live chat (1-to-1 or group) ─────────────────────────────────────── */
export function ChatBox({ threadId, me, title, subtitle, onBack, group = false }) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef(null);

  useEffect(() => {
    setMessages([]);
    const q = query(ref(db, `career_chats/${threadId}/messages`), limitToLast(200));
    const unsub = onValue(q, (snap) => {
      const list = [];
      snap.forEach((child) => { list.push({ id: child.key, ...child.val() }); });
      list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      setMessages(list);
    });
    return () => unsub();
  }, [threadId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  async function send() {
    const body = text.trim();
    if (!body || sending || !me) return;
    setSending(true);
    try {
      await push(ref(db, `career_chats/${threadId}/messages`), {
        from: me.id, fromName: me.name, text: body.slice(0, 2000), createdAt: Date.now(),
      });
      setText("");
    } catch (e) {
      console.error("Send failed:", e);
      alert("Could not send the message. Please try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "min(70vh, 820px)", minHeight: "460px", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,20,147,0.25)", borderRadius: "22px", overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "14px", padding: "16px 20px", background: "rgba(255,20,147,0.12)", borderBottom: "1px solid rgba(255,20,147,0.25)" }}>
        {onBack && (
          <button onClick={onBack} style={{ background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.2)", color: "#fff", borderRadius: "12px", padding: "8px 16px", cursor: "pointer", fontFamily: "inherit", fontSize: "1.1rem", fontWeight: 700 }}>
            ← Back
          </button>
        )}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: "1.3rem", overflowWrap: "anywhere" }}>{title}</div>
          {subtitle && <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1rem" }}>{subtitle}</div>}
        </div>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "18px 20px" }}>
        {messages.length === 0 && (
          <div style={{ textAlign: "center", color: "rgba(255,255,255,0.45)", padding: "40px 10px", fontSize: "1.1rem" }}>
            No messages yet. Say hello!
          </div>
        )}
        {messages.map((m) => {
          const mine = m.from === me?.id;
          return (
            <div key={m.id} style={{ display: "flex", justifyContent: mine ? "flex-end" : "flex-start", marginBottom: "10px" }}>
              <div style={{
                maxWidth: "78%", padding: "10px 16px", borderRadius: "18px",
                background: mine ? PINK : "rgba(255,255,255,0.1)", color: "#fff",
                borderBottomRightRadius: mine ? "6px" : "18px", borderBottomLeftRadius: mine ? "18px" : "6px",
              }}>
                {!mine && (group || m.fromName) && (
                  <div style={{ fontWeight: 800, fontSize: "0.95rem", color: "#ff9fd1", marginBottom: "2px" }}>{m.fromName || "Manager"}</div>
                )}
                <div style={{ fontSize: "1.15rem", lineHeight: 1.35, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{m.text}</div>
                <div style={{ fontSize: "0.8rem", opacity: 0.7, textAlign: "right", marginTop: "2px" }}>{timeLabel(m.createdAt)}</div>
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      <div style={{ display: "flex", gap: "12px", padding: "14px 16px", borderTop: "1px solid rgba(255,20,147,0.25)", background: "rgba(0,0,30,0.6)" }}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder="Write a message..."
          rows={1}
          maxLength={2000}
          style={{ flex: 1, resize: "none", padding: "14px 18px", borderRadius: "16px", border: "1px solid rgba(255,20,147,0.35)", background: "rgba(255,255,255,0.07)", color: "#fff", fontFamily: "inherit", fontSize: "1.15rem", outline: "none", minHeight: "56px", maxHeight: "140px" }}
        />
        <button
          onClick={send}
          disabled={sending || !text.trim()}
          style={{ padding: "0 28px", borderRadius: "16px", border: "none", background: PINK, color: "#fff", fontFamily: "inherit", fontWeight: 800, fontSize: "1.15rem", cursor: "pointer", opacity: sending || !text.trim() ? 0.5 : 1 }}
        >
          Send
        </button>
      </div>
    </div>
  );
}

/* ─── Team badge ──────────────────────────────────────────────────────── */
function TeamBadge({ team, icon }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "8px", background: "rgba(255,20,147,0.15)", border: "1px solid rgba(255,20,147,0.4)", borderRadius: "30px", padding: "6px 14px 6px 8px" }}>
      {icon
        ? <img src={icon} alt="" style={{ width: "30px", height: "30px", objectFit: "contain", borderRadius: "50%" }} />
        : <div style={{ width: "30px", height: "30px", borderRadius: "50%", background: PINK, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: "0.9rem" }}>{team?.[0] || "?"}</div>}
      <span style={{ fontWeight: 700, fontSize: "1rem" }}>{team}</span>
    </div>
  );
}

/* ─── Managers tab ────────────────────────────────────────────────────── */
export default function ManagersTab() {
  const me = useMe();
  const { teamIconsCache } = useAdmin();
  const [accounts, setAccounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null); // { id, name, team }

  useEffect(() => {
    const unsub = onValue(ref(db, PATHS.accounts), (snap) => {
      setAccounts(snap.val() || {});
      setLoading(false);
    });
    return () => unsub();
  }, []);

  const managers = useMemo(() => (
    Object.entries(accounts)
      .filter(([uid, acc]) => acc?.role === "manager" && acc.team && uid !== me?.id)
      .map(([uid, acc]) => ({ id: uid, name: acc.username || "Manager", team: acc.team }))
      .sort((a, b) => a.team.localeCompare(b.team))
  ), [accounts, me?.id]);

  if (!me) {
    return <div style={{ textAlign: "center", color: "rgba(255,255,255,0.55)", padding: "60px 10px", fontSize: "1.2rem" }}>Log in to message managers.</div>;
  }

  if (open) {
    return (
      <ChatBox
        threadId={threadIdFor(me.id, open.id)}
        me={me}
        title={open.name}
        subtitle={open.team || undefined}
        onBack={() => setOpen(null)}
      />
    );
  }

  const rowStyle = {
    display: "flex", alignItems: "center", justifyContent: "space-between", gap: "14px", width: "100%",
    padding: "18px 22px", marginBottom: "12px", borderRadius: "20px", cursor: "pointer", textAlign: "left",
    background: "rgba(255,20,147,0.07)", border: "1px solid rgba(255,20,147,0.25)", color: "#fff", fontFamily: "inherit",
  };

  return (
    <div>
      {!me.isAdmin && (
        <button style={rowStyle} onClick={() => setOpen({ id: "admin", name: "Admin", team: null })}>
          <div style={{ fontWeight: 800, fontSize: "1.3rem" }}>🛡️ Admin</div>
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "1rem" }}>Message the admin</div>
        </button>
      )}

      {loading && <div style={{ textAlign: "center", color: "rgba(255,255,255,0.5)", padding: "40px", fontSize: "1.1rem" }}>Loading managers...</div>}

      {!loading && managers.length === 0 && (
        <div style={{ textAlign: "center", color: "rgba(255,255,255,0.5)", padding: "40px", fontSize: "1.1rem" }}>
          No other managers with a team yet.
        </div>
      )}

      {managers.map((m) => (
        <button key={m.id} style={rowStyle} onClick={() => setOpen(m)}>
          <div style={{ fontWeight: 800, fontSize: "1.3rem", overflowWrap: "anywhere" }}>{m.name}</div>
          <TeamBadge team={m.team} icon={teamIconsCache?.[m.team]} />
        </button>
      ))}
    </div>
  );
}
