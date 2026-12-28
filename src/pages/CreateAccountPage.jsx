import { useState } from "react";
import { useNavigate } from "react-router-dom";
import TabBar from "../components/TabBar";
import Navbar from "../components/Navbar";
import { useAdmin } from "../context/AdminContext";

const ADMIN_KEY = "4975";

const inputStyle = {
  width: "100%",
  padding: "40px 48px",
  background: "rgba(255,255,255,0.06)",
  backdropFilter: "blur(8px)",
  border: "1px solid rgba(255,20,147,0.3)",
  borderRadius: "32px",
  color: "#fff",
  fontFamily: "'Inter', sans-serif",
  fontSize: "2.4rem",
  outline: "none",
  boxSizing: "border-box",
  transition: "border-color 0.2s, box-shadow 0.2s",
};

const primaryBtn = {
  width: "100%",
  padding: "40px",
  background: "linear-gradient(135deg, #FF1493, #FF69B4)",
  border: "none",
  borderRadius: "32px",
  color: "#fff",
  fontWeight: 700,
  fontSize: "2.4rem",
  cursor: "pointer",
  fontFamily: "'Inter', sans-serif",
  boxShadow: "0 4px 24px rgba(255,20,147,0.45)",
  transition: "opacity 0.2s, transform 0.2s",
  marginTop: "16px",
};

const ghostBtn = {
  width: "100%",
  padding: "36px",
  background: "transparent",
  border: "1px solid rgba(255,20,147,0.35)",
  borderRadius: "32px",
  color: "#FF69B4",
  fontWeight: 600,
  fontSize: "2.2rem",
  cursor: "pointer",
  fontFamily: "'Inter', sans-serif",
  marginTop: "20px",
  transition: "background 0.2s",
};

const labelStyle = {
  display: "block",
  color: "rgba(255,255,255,0.6)",
  fontSize: "1.9rem",
  fontWeight: 600,
  letterSpacing: "0.5px",
  marginBottom: "16px",
  textTransform: "uppercase",
};

function ManagerRegister({ onSwitch }) {
  const { registerManager } = useAdmin();
  const [form, setForm] = useState({ email: "", password: "", confirmPassword: "", username: "" });
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  function set(field, val) { setForm(f => ({ ...f, [field]: val })); }

  async function handleSubmit() {
    setError("");
    if (!form.username.trim()) return setError("Username is required.");
    if (!form.email.trim()) return setError("Email is required.");
    if (form.password.length < 6) return setError("Password must be at least 6 characters.");
    if (form.password !== form.confirmPassword) return setError("Passwords do not match.");
    if (!agreed) return setError("You must agree to the Terms & Conditions.");
    setLoading(true);
    const res = await registerManager({ email: form.email.trim(), password: form.password, username: form.username.trim() });
    setLoading(false);
    if (res.success) navigate("/manager-profile");
    else setError(res.error);
  }

  return (
    <div style={{ animation: "fadeSlideIn 0.35s ease" }}>
      <div style={{ textAlign: "center", marginBottom: "80px" }}>
        <div style={{ fontSize: "9rem", marginBottom: "28px" }}>⚽</div>
        <h1 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "6.4rem", letterSpacing: "3px", color: "#FF1493", margin: "0 0 16px" }}>Create Manager Account</h1>
        <p style={{ color: "rgba(255,255,255,0.5)", fontSize: "2.1rem" }}>Join the career league as a manager</p>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "36px" }}>
        <div><label style={labelStyle}>Username</label>
          <input value={form.username} onChange={e => set("username", e.target.value)} placeholder="Your manager name" style={inputStyle}
            onFocus={e => { e.target.style.borderColor = "#FF1493"; e.target.style.boxShadow = "0 0 0 3px rgba(255,20,147,0.15)"; }}
            onBlur={e => { e.target.style.borderColor = "rgba(255,20,147,0.3)"; e.target.style.boxShadow = "none"; }} />
        </div>
        <div><label style={labelStyle}>Email</label>
          <input type="email" value={form.email} onChange={e => set("email", e.target.value)} placeholder="your@email.com" style={inputStyle}
            onFocus={e => { e.target.style.borderColor = "#FF1493"; e.target.style.boxShadow = "0 0 0 3px rgba(255,20,147,0.15)"; }}
            onBlur={e => { e.target.style.borderColor = "rgba(255,20,147,0.3)"; e.target.style.boxShadow = "none"; }} />
        </div>
        <div><label style={labelStyle}>Password</label>
          <input type="password" value={form.password} onChange={e => set("password", e.target.value)} placeholder="Min 6 characters" style={inputStyle}
            onFocus={e => { e.target.style.borderColor = "#FF1493"; e.target.style.boxShadow = "0 0 0 3px rgba(255,20,147,0.15)"; }}
            onBlur={e => { e.target.style.borderColor = "rgba(255,20,147,0.3)"; e.target.style.boxShadow = "none"; }} />
        </div>
        <div><label style={labelStyle}>Confirm Password</label>
          <input type="password" value={form.confirmPassword} onChange={e => set("confirmPassword", e.target.value)} placeholder="Repeat password" style={inputStyle}
            onFocus={e => { e.target.style.borderColor = "#FF1493"; e.target.style.boxShadow = "0 0 0 3px rgba(255,20,147,0.15)"; }}
            onBlur={e => { e.target.style.borderColor = "rgba(255,20,147,0.3)"; e.target.style.boxShadow = "none"; }} />
        </div>
        <label style={{ display: "flex", alignItems: "flex-start", gap: "28px", cursor: "pointer", marginTop: "8px" }}>
          <div onClick={() => setAgreed(a => !a)} style={{ width: "56px", height: "56px", minWidth: "56px", borderRadius: "16px", border: `2px solid ${agreed ? "#FF1493" : "rgba(255,20,147,0.35)"}`, background: agreed ? "rgba(255,20,147,0.2)" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", marginTop: "4px", transition: "all 0.2s" }}>
            {agreed && <span style={{ color: "#FF1493", fontSize: "2rem", fontWeight: 700 }}>✓</span>}
          </div>
          <span style={{ color: "rgba(255,255,255,0.65)", fontSize: "2rem", lineHeight: 1.5 }}>
            I agree to the{" "}<a href="/terms" target="_blank" style={{ color: "#FF1493", textDecoration: "underline" }}>Terms & Conditions</a>{" "}and{" "}<a href="/privacy" target="_blank" style={{ color: "#FF1493", textDecoration: "underline" }}>Privacy Policy</a>
          </span>
        </label>
        {error && <div style={{ background: "rgba(255,80,80,0.12)", border: "1px solid rgba(255,80,80,0.35)", borderRadius: "28px", padding: "28px 36px", color: "#ff6b6b", fontSize: "2rem", textAlign: "center", animation: "fadeSlideIn 0.2s ease" }}>{error}</div>}
        <button onClick={handleSubmit} disabled={loading} style={{ ...primaryBtn, opacity: loading ? 0.7 : 1 }}
          onMouseOver={e => { if (!loading) e.currentTarget.style.transform = "translateY(-2px)"; }}
          onMouseOut={e => e.currentTarget.style.transform = "translateY(0)"}>
          {loading ? "Creating Account…" : "Create Account"}
        </button>
        <div style={{ textAlign: "center", color: "rgba(255,255,255,0.45)", fontSize: "2rem" }}>
          Already have an account?{" "}<span onClick={() => onSwitch("login")} style={{ color: "#FF1493", cursor: "pointer", fontWeight: 600 }}>Sign In</span>
        </div>
      </div>
    </div>
  );
}

function ManagerLogin({ onSwitch }) {
  const { loginManager } = useAdmin();
  const [form, setForm] = useState({ email: "", password: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  function set(field, val) { setForm(f => ({ ...f, [field]: val })); }

  async function handleSubmit() {
    setError("");
    if (!form.email.trim() || !form.password) return setError("Please fill in all fields.");
    setLoading(true);
    const res = await loginManager({ email: form.email.trim(), password: form.password });
    setLoading(false);
    if (res.success) navigate("/manager-profile");
    else setError(res.error);
  }

  return (
    <div style={{ animation: "fadeSlideIn 0.35s ease" }}>
      <div style={{ textAlign: "center", marginBottom: "80px" }}>
        <div style={{ fontSize: "9rem", marginBottom: "28px" }}>🔑</div>
        <h1 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "6.4rem", letterSpacing: "3px", color: "#FF1493", margin: "0 0 16px" }}>Manager Sign In</h1>
        <p style={{ color: "rgba(255,255,255,0.5)", fontSize: "2.1rem" }}>Welcome back, manager</p>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "36px" }}>
        <div><label style={labelStyle}>Email</label>
          <input type="email" value={form.email} onChange={e => set("email", e.target.value)} placeholder="your@email.com" style={inputStyle} onKeyDown={e => e.key === "Enter" && handleSubmit()}
            onFocus={e => { e.target.style.borderColor = "#FF1493"; e.target.style.boxShadow = "0 0 0 3px rgba(255,20,147,0.15)"; }}
            onBlur={e => { e.target.style.borderColor = "rgba(255,20,147,0.3)"; e.target.style.boxShadow = "none"; }} />
        </div>
        <div><label style={labelStyle}>Password</label>
          <input type="password" value={form.password} onChange={e => set("password", e.target.value)} placeholder="Your password" style={inputStyle} onKeyDown={e => e.key === "Enter" && handleSubmit()}
            onFocus={e => { e.target.style.borderColor = "#FF1493"; e.target.style.boxShadow = "0 0 0 3px rgba(255,20,147,0.15)"; }}
            onBlur={e => { e.target.style.borderColor = "rgba(255,20,147,0.3)"; e.target.style.boxShadow = "none"; }} />
        </div>
        {error && <div style={{ background: "rgba(255,80,80,0.12)", border: "1px solid rgba(255,80,80,0.35)", borderRadius: "28px", padding: "28px 36px", color: "#ff6b6b", fontSize: "2rem", textAlign: "center", animation: "fadeSlideIn 0.2s ease" }}>{error}</div>}
        <button onClick={handleSubmit} disabled={loading} style={{ ...primaryBtn, opacity: loading ? 0.7 : 1 }}
          onMouseOver={e => { if (!loading) e.currentTarget.style.transform = "translateY(-2px)"; }}
          onMouseOut={e => e.currentTarget.style.transform = "translateY(0)"}>
          {loading ? "Signing In…" : "Sign In"}
        </button>
        <div style={{ textAlign: "center", color: "rgba(255,255,255,0.45)", fontSize: "2rem" }}>
          No account yet?{" "}<span onClick={() => onSwitch("register")} style={{ color: "#FF1493", cursor: "pointer", fontWeight: 600 }}>Create Account</span>
        </div>
        <div style={{ textAlign: "center", marginTop: "8px" }}>
          <span onClick={() => onSwitch("admin")} style={{ color: "rgba(255,255,255,0.3)", fontSize: "1.8rem", cursor: "pointer" }}>Admin? Click here</span>
        </div>
      </div>
    </div>
  );
}

function InvestorAccount() {
  const { registerInvestor, loginInvestor } = useAdmin();
  const [signIn, setSignIn] = useState(false);
  const [form, setForm] = useState({ key: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  async function handleSubmit() {
    setError("");
    const email = form.email.trim();
    if (!form.key.trim() || !email || !form.password) return setError("Please fill in all fields.");
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter a valid email address.");
    if (!signIn && form.password.length < 6) return setError("Password must be at least 6 characters.");
    setLoading(true);
    const res = await (signIn ? loginInvestor : registerInvestor)({ key: form.key, email, password: form.password });
    setLoading(false);
    if (res.success) navigate("/investors");
    else setError(res.error);
  }

  return (
    <div style={{ animation: "fadeSlideIn 0.35s ease", display: "flex", flexDirection: "column", gap: "36px" }}>
      <h1 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "6rem", letterSpacing: "3px", color: "#FF1493", margin: 0, textAlign: "center" }}>
        {signIn ? "Investor Sign In" : "Create Investor Account"}
      </h1>
      {[["key", "Investor Key", "password"], ["email", "Email", "email"], ["password", "Password", "password"]].map(([field, label, type]) => (
        <div key={field}><label style={labelStyle}>{label}</label>
          <input type={type} value={form[field]} onChange={e => setForm(f => ({ ...f, [field]: e.target.value }))} style={inputStyle} />
        </div>
      ))}
      {error && <div role="alert" style={{ background: "rgba(255,80,80,0.12)", border: "1px solid rgba(255,80,80,0.35)", borderRadius: "28px", padding: "28px", color: "#ff6b6b", fontSize: "2rem", textAlign: "center" }}>{error}</div>}
      <button onClick={handleSubmit} disabled={loading} style={{ ...primaryBtn, opacity: loading ? 0.7 : 1 }}>
        {loading ? "Please wait…" : signIn ? "Sign In" : "Create Investor Account"}
      </button>
      <button onClick={() => { setSignIn(s => !s); setError(""); }} style={ghostBtn}>
        {signIn ? "No account yet? Register" : "Already an investor? Sign In"}
      </button>
    </div>
  );
}

function AdminLogin({ onSwitch }) {
  const { loginAdmin } = useAdmin();
  const [form, setForm] = useState({ key: "", email: "", username: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  function set(field, val) { setForm(f => ({ ...f, [field]: val })); }

  async function handleSubmit() {
    setError("");
    if (!form.key.trim()) return setError("Admin key is required.");
    if (!form.email.trim()) return setError("Email is required.");
    if (!form.username.trim()) return setError("Username is required.");
    if (form.key !== ADMIN_KEY) return setError("Invalid admin key.");
    setLoading(true);
    const success = loginAdmin(form.key);
    setLoading(false);
    if (success) {
      localStorage.setItem("careerAdminProfile", JSON.stringify({ email: form.email.trim(), username: form.username.trim() }));
      navigate("/admin-profile");
    } else {
      setError("Invalid admin key.");
    }
  }

  return (
    <div style={{ animation: "fadeSlideIn 0.35s ease" }}>
      <div style={{ textAlign: "center", marginBottom: "80px" }}>
        <div style={{ fontSize: "9rem", marginBottom: "28px" }}>🛡️</div>
        <h1 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "6.4rem", letterSpacing: "3px", color: "#FF1493", margin: "0 0 16px" }}>Admin Access</h1>
        <p style={{ color: "rgba(255,255,255,0.5)", fontSize: "2.1rem" }}>Restricted — admin credentials required</p>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "36px" }}>
        <div><label style={labelStyle}>Admin Key</label>
          <input type="password" value={form.key} onChange={e => set("key", e.target.value)} placeholder="Enter admin key" style={inputStyle}
            onFocus={e => { e.target.style.borderColor = "#FF1493"; e.target.style.boxShadow = "0 0 0 3px rgba(255,20,147,0.15)"; }}
            onBlur={e => { e.target.style.borderColor = "rgba(255,20,147,0.3)"; e.target.style.boxShadow = "none"; }} />
        </div>
        <div><label style={labelStyle}>Email</label>
          <input type="email" value={form.email} onChange={e => set("email", e.target.value)} placeholder="admin@email.com" style={inputStyle}
            onFocus={e => { e.target.style.borderColor = "#FF1493"; e.target.style.boxShadow = "0 0 0 3px rgba(255,20,147,0.15)"; }}
            onBlur={e => { e.target.style.borderColor = "rgba(255,20,147,0.3)"; e.target.style.boxShadow = "none"; }} />
        </div>
        <div><label style={labelStyle}>Username</label>
          <input value={form.username} onChange={e => set("username", e.target.value)} placeholder="Admin display name" style={inputStyle}
            onFocus={e => { e.target.style.borderColor = "#FF1493"; e.target.style.boxShadow = "0 0 0 3px rgba(255,20,147,0.15)"; }}
            onBlur={e => { e.target.style.borderColor = "rgba(255,20,147,0.3)"; e.target.style.boxShadow = "none"; }} />
        </div>
        {error && <div style={{ background: "rgba(255,80,80,0.12)", border: "1px solid rgba(255,80,80,0.35)", borderRadius: "28px", padding: "28px 36px", color: "#ff6b6b", fontSize: "2rem", textAlign: "center", animation: "fadeSlideIn 0.2s ease" }}>{error}</div>}
        <button onClick={handleSubmit} disabled={loading} style={{ ...primaryBtn, opacity: loading ? 0.7 : 1 }}
          onMouseOver={e => { if (!loading) e.currentTarget.style.transform = "translateY(-2px)"; }}
          onMouseOut={e => e.currentTarget.style.transform = "translateY(0)"}>
          {loading ? "Verifying…" : "Enter Admin Mode"}
        </button>
        <button onClick={() => onSwitch("login")} style={ghostBtn}
          onMouseOver={e => e.currentTarget.style.background = "rgba(255,20,147,0.08)"}
          onMouseOut={e => e.currentTarget.style.background = "transparent"}>
          ← Back to Manager Login
        </button>
      </div>
    </div>
  );
}

export default function CreateAccountPage() {
  const [view, setView] = useState("register");

  return (
    <div style={{ minHeight: "100vh", background: "transparent", fontFamily: "'Inter', sans-serif" }}>
      <Navbar />
      <div style={{ width: "100%", padding: "80px 48px 160px", boxSizing: "border-box", maxWidth: "1400px", margin: "0 auto" }}>
        <TabBar
          tabs={[{ id: "register", label: "Register" }, { id: "login", label: "Sign In" }, { id: "investor", label: "Investor" }, { id: "admin", label: "Admin" }]}
          activeTab={view}
          onTabChange={setView}
        />

        {/* Card */}
        <div style={{ background: "rgba(255,255,255,0.03)", backdropFilter: "blur(24px)", border: "1px solid rgba(255,20,147,0.2)", borderRadius: "56px", padding: "96px 80px", boxShadow: "0 8px 48px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.05)" }}>
          {view === "register" && <ManagerRegister onSwitch={setView} />}
          {view === "login" && <ManagerLogin onSwitch={setView} />}
          {view === "investor" && <InvestorAccount />}
          {view === "admin" && <AdminLogin onSwitch={setView} />}
        </div>
      </div>
      <style>{`@keyframes fadeSlideIn { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }`}</style>
    </div>
  );
}
