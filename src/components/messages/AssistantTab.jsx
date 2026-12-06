import { useEffect, useRef, useState } from "react";
import { db, ref, get } from "../../firebase";
import { getSASTToday } from "../../utils/sastTime";
import { backendFetch, getBackendUrl } from "../../utils/pushClient";
import { useMe } from "./ManagersTab";

// ─────────────────────────────────────────────────────────────────────────
// Messages > Assistant: a plain Gemini chatbot, no tools.
// Every question goes to the backend (POST /assistant); the browser never calls
// Gemini. Managers get 20 questions a day (counted on the server), admins are
// unlimited. The counter is read from career_assistant_usage/{uid}/{date}.
// ─────────────────────────────────────────────────────────────────────────

const PINK = "#FF1493";
const DAILY_LIMIT = 20;

export default function AssistantTab() {
  const me = useMe();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [remaining, setRemaining] = useState(null); // null = unknown or unlimited
  const [error, setError] = useState("");
  const bottomRef = useRef(null);

  // How many questions are left today (read-only lookup)
  useEffect(() => {
    if (!me || me.isAdmin) { setRemaining(null); return; }
    let cancelled = false;
    get(ref(db, `career_assistant_usage/${me.id}/${getSASTToday()}`))
      .then((snap) => { if (!cancelled) setRemaining(Math.max(DAILY_LIMIT - (Number(snap.val()) || 0), 0)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [me?.id, me?.isAdmin]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, loading]);

  if (!me) {
    return <div style={{ textAlign: "center", color: "rgba(255,255,255,0.55)", padding: "60px 10px", fontSize: "1.2rem" }}>Log in to use the assistant.</div>;
  }

  const limitReached = !me.isAdmin && remaining === 0;

  async function send() {
    const question = input.trim();
    if (!question || loading || limitReached) return;
    setError("");
    setInput("");
    const history = messages.slice(-10);
    setMessages((m) => [...m, { role: "user", content: question }]);
    setLoading(true);
    try {
      const res = await backendFetch("/assistant", {
        body: { uid: me.id, message: question, history },
        admin: me.isAdmin,
      });
      if (res.ok && res.data?.reply) {
        setMessages((m) => [...m, { role: "assistant", content: res.data.reply }]);
        if (typeof res.data.remaining === "number") setRemaining(res.data.remaining);
      } else {
        if (res.status === 429) setRemaining(0);
        setMessages((m) => m.slice(0, -1)); // the question did not go through
        setInput(question);
        setError(res.data?.message || "The assistant could not answer right now. Please try again.");
      }
    } catch (e) {
      setMessages((m) => m.slice(0, -1));
      setInput(question);
      setError(e.message || "Could not reach the assistant.");
    } finally {
      setLoading(false);
    }
  }

  const notSetUp = !getBackendUrl();

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "min(72vh, 840px)", minHeight: "480px", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,20,147,0.25)", borderRadius: "22px", overflow: "hidden" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", padding: "16px 22px", background: "rgba(255,20,147,0.12)", borderBottom: "1px solid rgba(255,20,147,0.25)" }}>
        <div style={{ fontWeight: 800, fontSize: "1.3rem" }}>🤖 Assistant</div>
        <div style={{ fontWeight: 700, fontSize: "1.05rem", color: limitReached ? "#ff8080" : "rgba(255,255,255,0.7)" }}>
          {me.isAdmin
            ? "Unlimited (admin)"
            : remaining === null ? `${DAILY_LIMIT} questions a day` : `${remaining} of ${DAILY_LIMIT} questions left today`}
        </div>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "18px 20px" }}>
        {notSetUp && (
          <div style={{ background: "rgba(255,204,51,0.12)", border: "1px solid rgba(255,204,51,0.45)", color: "#ffd966", borderRadius: "14px", padding: "14px 18px", marginBottom: "14px", fontSize: "1.05rem", fontWeight: 600 }}>
            The assistant is not set up yet: the backend address (VITE_BACKEND_URL) is missing.
          </div>
        )}
        {messages.length === 0 && !notSetUp && (
          <div style={{ textAlign: "center", color: "rgba(255,255,255,0.5)", padding: "40px 10px", fontSize: "1.15rem" }}>
            Ask me anything about eFootball, squads, contracts or transfers.
          </div>
        )}
        {messages.map((m, i) => {
          const mine = m.role === "user";
          return (
            <div key={i} style={{ display: "flex", justifyContent: mine ? "flex-end" : "flex-start", marginBottom: "10px" }}>
              <div style={{
                maxWidth: "82%", padding: "12px 18px", borderRadius: "18px",
                background: mine ? PINK : "rgba(255,255,255,0.1)", color: "#fff",
                fontSize: "1.15rem", lineHeight: 1.4, whiteSpace: "pre-wrap", overflowWrap: "anywhere",
                borderBottomRightRadius: mine ? "6px" : "18px", borderBottomLeftRadius: mine ? "18px" : "6px",
              }}>
                {m.content}
              </div>
            </div>
          );
        })}
        {loading && <div style={{ color: "rgba(255,255,255,0.55)", fontSize: "1.1rem", padding: "6px 4px" }}>Thinking...</div>}
        <div ref={bottomRef} />
      </div>

      {error && (
        <div style={{ background: "rgba(255,80,80,0.12)", borderTop: "1px solid rgba(255,80,80,0.4)", color: "#ff9a9a", padding: "12px 22px", fontWeight: 700, fontSize: "1.05rem" }}>{error}</div>
      )}
      {limitReached && (
        <div style={{ background: "rgba(255,80,80,0.12)", borderTop: "1px solid rgba(255,80,80,0.4)", color: "#ff9a9a", padding: "12px 22px", fontWeight: 700, fontSize: "1.05rem" }}>
          You have used all {DAILY_LIMIT} questions for today. The limit resets at midnight (SAST).
        </div>
      )}

      <div style={{ display: "flex", gap: "12px", padding: "14px 16px", borderTop: "1px solid rgba(255,20,147,0.25)", background: "rgba(0,0,30,0.6)" }}>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder={limitReached ? "No questions left today" : "Ask a question..."}
          disabled={limitReached || notSetUp}
          rows={1}
          maxLength={2000}
          style={{ flex: 1, resize: "none", padding: "14px 18px", borderRadius: "16px", border: "1px solid rgba(255,20,147,0.35)", background: "rgba(255,255,255,0.07)", color: "#fff", fontFamily: "inherit", fontSize: "1.15rem", outline: "none", minHeight: "56px", maxHeight: "140px" }}
        />
        <button
          onClick={send}
          disabled={loading || limitReached || notSetUp || !input.trim()}
          style={{ padding: "0 28px", borderRadius: "16px", border: "none", background: PINK, color: "#fff", fontFamily: "inherit", fontWeight: 800, fontSize: "1.15rem", cursor: "pointer", opacity: loading || limitReached || notSetUp || !input.trim() ? 0.5 : 1 }}
        >
          Send
        </button>
      </div>
    </div>
  );
}
