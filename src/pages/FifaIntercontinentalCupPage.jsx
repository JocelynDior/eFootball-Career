import { useState, useEffect } from "react";
import { db } from "../firebase";
import { ref, onValue, push, remove } from "firebase/database";
import { useAdmin } from "../context/AdminContext";
import { useToast } from "../context/ToastContext";
import Navbar from "../components/Navbar";
import LeagueHeadlineSlideshow from "../components/LeagueHeadlineSlideshow";
import { uploadToImgBB } from "../utils/imgUpload";

const LEAGUE = "fifaintercontinental";

// Same Firebase schema as the other league pages (career_<league>_settings/headlines),
// so LeagueHeadlineSlideshow reads it without any changes.
function HeadlineManager({ onClose }) {
  const { showToast } = useToast();
  const [slides, setSlides] = useState([]);
  const [uploading, setUploading] = useState(false);
  const basePath = `career_${LEAGUE}_settings/headlines`;

  useEffect(() => {
    const unsub = onValue(ref(db, basePath), snap => {
      const d = snap.val();
      setSlides(d ? Object.entries(d).map(([k, v]) => ({ id: k, ...v })) : []);
    });
    return () => unsub();
  }, [basePath]);

  async function handleUpload(e) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setUploading(true);
    try {
      const url = await uploadToImgBB(f);
      await push(ref(db, basePath), { imageUrl: url, caption: "" });
    } catch (err) {
      showToast("Upload failed: " + err.message, "error");
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(id) {
    if (!confirm("Remove this headline image?")) return;
    await remove(ref(db, `${basePath}/${id}`));
  }

  return (
    <div style={{
      background: "rgba(0,0,40,0.95)", border: "1px solid rgba(255,20,147,0.3)",
      borderRadius: 16, padding: 20, margin: "16px auto", maxWidth: 900,
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <h3 style={{ color: "#FF1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.4rem", margin: 0 }}>🎞️ Manage Headline Image</h3>
        <button onClick={onClose} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.5)", cursor: "pointer", fontSize: "1.2rem" }}>✖</button>
      </div>

      {slides.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 14 }}>
          {slides.map(s => (
            <div key={s.id} style={{ position: "relative", borderRadius: 12, overflow: "hidden" }}>
              <img src={s.imageUrl} alt="" style={{ width: "100%", aspectRatio: "16/6", objectFit: "cover", display: "block" }} />
              <button onClick={() => handleDelete(s.id)} style={{ position: "absolute", top: 8, right: 8, background: "rgba(200,0,0,0.85)", color: "#fff", border: "none", borderRadius: "50%", width: 28, height: 28, cursor: "pointer" }}>✖</button>
            </div>
          ))}
        </div>
      )}

      <label style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "14px", background: "rgba(255,20,147,0.08)", border: "1px dashed rgba(255,20,147,0.4)", borderRadius: 12, cursor: uploading ? "default" : "pointer", color: "rgba(255,255,255,0.7)" }}>
        {uploading ? "Uploading..." : "+ Add headline image"}
        <input type="file" accept="image/*" onChange={handleUpload} style={{ display: "none" }} disabled={uploading} />
      </label>
    </div>
  );
}

export default function FifaIntercontinentalCupPage() {
  const { isAdmin } = useAdmin();
  const [managerOpen, setManagerOpen] = useState(false);

  return (
    <div style={{ minHeight: "100vh", background: "#000", fontFamily: "'Inter', sans-serif" }}>
      <Navbar />

      <LeagueHeadlineSlideshow league={LEAGUE} />

      {isAdmin && (
        <div style={{ textAlign: "center", margin: "8px 0" }}>
          <button
            onClick={() => setManagerOpen(v => !v)}
            style={{ background: "rgba(255,20,147,0.12)", border: "1px solid rgba(255,20,147,0.3)", color: "rgba(255,255,255,0.7)", padding: "6px 16px", borderRadius: 20, fontSize: "0.75rem", fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
          >
            🎞️ {managerOpen ? "Close" : "Manage Headline Image"}
          </button>
        </div>
      )}
      {managerOpen && <HeadlineManager onClose={() => setManagerOpen(false)} />}

      <div style={{ textAlign: "center", padding: "48px 20px 80px" }}>
        <div style={{
          fontFamily: "'Bebas Neue', sans-serif",
          fontSize: "clamp(2.6rem, 9vw, 5rem)",
          letterSpacing: 8,
          color: "#fff",
          lineHeight: 1,
        }}>
          COMING SOON
        </div>
      </div>
    </div>
  );
}
