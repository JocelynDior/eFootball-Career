import { useEffect, useState } from "react";
import { useNotifications, money } from "../context/NotificationContext";
import { pushSupported } from "../utils/pushClient";

// Look: hot-pink background (#FF1493) with deep-purple text and icons (#1E0536,
// contrast 5.1:1 on the pink). Only the in-app panel can be styled this way:
// the system pop-up of a push notification is drawn by the phone.
const PINK = "#FF1493";
const PURPLE = "#1E0536";

const IS_IOS = typeof navigator !== "undefined" && /iPad|iPhone|iPod/.test(navigator.userAgent);

function BellIcon({ size = 40 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={PURPLE} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 8a6 6 0 10-12 0c0 7-3 8-3 8h18s-3-1-3-8" />
      <path d="M13.7 20a2 2 0 01-3.4 0" />
    </svg>
  );
}

function TypeIcon({ type }) {
  const common = { width: 34, height: 34, viewBox: "0 0 24 24", fill: "none", stroke: PURPLE, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
  if (type === "result") {
    return (<svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7l4 3-1.5 5h-5L8 10z" /></svg>);
  }
  if (type === "fine_prompt") {
    return (<svg {...common}><path d="M12 3l10 18H2z" /><path d="M12 10v5" /><path d="M12 18h.01" /></svg>);
  }
  if (type === "contract_reminder") {
    return (<svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>);
  }
  return (<svg {...common}><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 12h.01M18 12h.01" /></svg>);
}

function timeAgo(ts) {
  if (!ts) return "";
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

const btn = {
  fontFamily: "inherit", fontWeight: 800, fontSize: "1.1rem", borderRadius: "14px",
  padding: "12px 30px", cursor: "pointer", minWidth: "110px",
};

function AnswerLine({ item }) {
  if (item.status === "yes") {
    if (item.type === "fine_prompt") {
      const n = item.result?.fined ? Object.keys(item.result.fined).length : 0;
      return <>Answered: Yes. {n} club{n === 1 ? "" : "s"} fined.</>;
    }
    return <>Answered: Yes. {item.message || "Contracts renewed."}</>;
  }
  if (item.status === "no") return <>Answered: No. Nothing was changed.</>;
  if (item.status === "declined") return <>{item.message || "Declined Due To Insufficient Funds"}</>;
  return null;
}

function Row({ item, busy, isAdmin, onRead, onFine, onReminder }) {
  const isPrompt = item.type === "fine_prompt" || item.type === "contract_reminder";
  const pending = isPrompt && item.status === "pending";
  const teams = item.type === "fine_prompt" ? (Array.isArray(item.teams) ? item.teams : Object.values(item.teams || {})) : [];
  const players = item.type === "contract_reminder" ? (Array.isArray(item.players) ? item.players : Object.values(item.players || {})) : [];
  const canAnswer = pending && (item.type === "fine_prompt" ? isAdmin : !isAdmin);

  return (
    <div
      onClick={() => { if (!item.read && !isPrompt) onRead(item.id); }}
      style={{
        display: "flex", gap: "14px", padding: "16px 18px", borderRadius: "18px", marginBottom: "12px",
        background: item.read ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.38)",
        borderLeft: item.read ? "6px solid transparent" : `6px solid ${PURPLE}`,
        color: PURPLE, cursor: !item.read && !isPrompt ? "pointer" : "default",
      }}
    >
      <div style={{ flexShrink: 0, paddingTop: "2px" }}><TypeIcon type={item.type} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: "10px" }}>
          <div style={{ fontWeight: 800, fontSize: "1.2rem", lineHeight: 1.2 }}>{item.title}</div>
          <div style={{ fontSize: "0.95rem", fontWeight: 600, whiteSpace: "nowrap" }}>{timeAgo(item.createdAt)}</div>
        </div>
        <div style={{ fontSize: "1.1rem", fontWeight: 500, marginTop: "4px", lineHeight: 1.35, overflowWrap: "anywhere" }}>{item.body}</div>

        {teams.length > 0 && (
          <div style={{ fontSize: "1rem", fontWeight: 600, marginTop: "6px", overflowWrap: "anywhere" }}>{teams.join(", ")}</div>
        )}
        {item.type === "contract_reminder" && (
          <div style={{ fontSize: "1rem", fontWeight: 600, marginTop: "6px", overflowWrap: "anywhere" }}>
            {item.count} contract{item.count === 1 ? "" : "s"}, {money(item.total)} in total
            {players.length > 0 ? `: ${players.join(", ")}` : ""}
          </div>
        )}

        {canAnswer && (
          <div style={{ display: "flex", gap: "12px", marginTop: "14px" }}>
            <button
              disabled={busy}
              onClick={(e) => { e.stopPropagation(); (item.type === "fine_prompt" ? onFine : onReminder)(item, true); }}
              style={{ ...btn, background: PURPLE, color: "#fff", border: `2px solid ${PURPLE}`, opacity: busy ? 0.6 : 1 }}
            >
              {busy ? "Working..." : "Yes"}
            </button>
            <button
              disabled={busy}
              onClick={(e) => { e.stopPropagation(); (item.type === "fine_prompt" ? onFine : onReminder)(item, false); }}
              style={{ ...btn, background: "transparent", color: PURPLE, border: `2px solid ${PURPLE}`, opacity: busy ? 0.6 : 1 }}
            >
              No
            </button>
          </div>
        )}
        {isPrompt && !pending && item.status !== "processing" && (
          <div style={{ fontSize: "1rem", fontWeight: 700, marginTop: "10px" }}><AnswerLine item={item} /></div>
        )}
        {item.status === "processing" && (
          <div style={{ fontSize: "1rem", fontWeight: 700, marginTop: "10px" }}>Working on it...</div>
        )}
      </div>
    </div>
  );
}

export default function NotificationPanel() {
  const {
    recipientKey, items, unreadCount, busyId, permission,
    markRead, markAllRead, answerFinePrompt, answerReminder, enable,
  } = useNotifications();
  const [open, setOpen] = useState(false);
  const isAdmin = recipientKey === "admin";

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!recipientKey) return null; // nobody logged in

  const showEnable = pushSupported() ? permission !== "granted" : true;

  return (
    <>
      {/* Floating bell (top right, under the navbar) */}
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Notifications"
        style={{
          position: "fixed", top: "144px", right: "14px", zIndex: 650,
          width: "76px", height: "76px", borderRadius: "50%", cursor: "pointer",
          background: PINK, border: `3px solid ${PURPLE}`, boxShadow: "0 6px 22px rgba(0,0,0,0.45)",
          display: "flex", alignItems: "center", justifyContent: "center", padding: 0,
        }}
      >
        <BellIcon />
        {unreadCount > 0 && (
          <span style={{
            position: "absolute", top: "-8px", right: "-8px", minWidth: "34px", height: "34px", padding: "0 8px",
            borderRadius: "17px", background: PURPLE, color: "#fff", fontWeight: 800, fontSize: "1.05rem",
            display: "flex", alignItems: "center", justifyContent: "center", border: "2px solid #fff", boxSizing: "border-box",
          }}>
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 690, background: "rgba(0,0,20,0.35)" }} />
          <div
            role="dialog"
            aria-label="Notifications"
            style={{
              position: "fixed", top: "232px", right: "14px", zIndex: 700,
              width: "min(94vw, 640px)", maxHeight: "calc(100vh - 380px)", minHeight: "220px",
              display: "flex", flexDirection: "column",
              background: PINK, color: PURPLE, borderRadius: "26px", border: `3px solid ${PURPLE}`,
              boxShadow: "0 20px 60px rgba(0,0,0,0.6)", overflow: "hidden", boxSizing: "border-box",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", padding: "18px 22px 10px" }}>
              <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "2rem", letterSpacing: "2px", color: PURPLE }}>Notifications</div>
              <div style={{ display: "flex", gap: "10px" }}>
                {unreadCount > 0 && (
                  <button onClick={markAllRead} style={{ ...btn, minWidth: 0, padding: "8px 16px", fontSize: "1rem", background: "transparent", color: PURPLE, border: `2px solid ${PURPLE}` }}>
                    Mark all read
                  </button>
                )}
                <button onClick={() => setOpen(false)} aria-label="Close" style={{ ...btn, minWidth: 0, padding: "8px 16px", fontSize: "1.2rem", background: PURPLE, color: "#fff", border: `2px solid ${PURPLE}` }}>
                  ✕
                </button>
              </div>
            </div>

            <div style={{ overflowY: "auto", padding: "6px 18px 18px", flex: 1 }}>
              {showEnable && (
                <div style={{ background: "rgba(255,255,255,0.38)", borderRadius: "18px", padding: "16px 18px", marginBottom: "14px", color: PURPLE }}>
                  {pushSupported() ? (
                    <>
                      <div style={{ fontWeight: 700, fontSize: "1.1rem", marginBottom: "10px" }}>
                        {permission === "denied"
                          ? "Notifications are blocked for this site. Allow them in your browser settings, then tap the button."
                          : "Get alerts even when the site is closed."}
                      </div>
                      <button onClick={enable} style={{ ...btn, background: PURPLE, color: "#fff", border: `2px solid ${PURPLE}` }}>
                        Enable notifications
                      </button>
                    </>
                  ) : (
                    <div style={{ fontWeight: 700, fontSize: "1.1rem" }}>
                      {IS_IOS
                        ? "To get notifications on iPhone, add this site to your Home Screen first (Share, then Add to Home Screen), then open it from there."
                        : "This browser does not support push notifications. You will still see alerts here while the site is open."}
                    </div>
                  )}
                </div>
              )}

              {items.length === 0 ? (
                <div style={{ textAlign: "center", fontWeight: 700, fontSize: "1.2rem", padding: "40px 10px", color: PURPLE }}>
                  No notifications yet.
                </div>
              ) : (
                items.map((item) => (
                  <Row
                    key={item.id}
                    item={item}
                    busy={busyId === item.id}
                    isAdmin={isAdmin}
                    onRead={markRead}
                    onFine={answerFinePrompt}
                    onReminder={answerReminder}
                  />
                ))
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
