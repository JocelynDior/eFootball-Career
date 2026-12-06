import { useState, useEffect, useRef } from "react";
import { db, PATHS } from "../firebase";
import { ref, push, update } from "firebase/database";
import { uploadToImgBB, extractYoutubeId } from "../utils/imgUpload";
import { useAdmin } from "../context/AdminContext";

const MAX_MEDIA = 10;

let keyCounter = 0;
const nextKey = () => `m_${Date.now()}_${keyCounter++}`;

// Existing media on a post is kept as-is (already uploaded) when editing.
function toItems(media) {
  return (media || [])
    .filter(m => m && m.url)
    .map(m => ({ key: nextKey(), type: m.type === "video" ? "video" : "image", url: m.url, status: "done", preview: m.type === "video" ? null : m.url, isObjectUrl: false }));
}

export default function CreatePostModal({ post = null, onClose }) {
  const { manager, isAdmin } = useAdmin();
  const isEdit = !!post;

  const defaultUsername = post?.username || (isAdmin ? "Admin" : manager?.username || "");
  const defaultAvatar = post?.userAvatar || manager?.profilePhoto || "";

  const [username, setUsername] = useState(defaultUsername);
  const [caption, setCaption] = useState(post?.caption || "");
  const [verified, setVerified] = useState(post?.verified || false);
  const [mediaItems, setMediaItems] = useState(() => toItems(post?.media));
  const [videoLink, setVideoLink] = useState("");
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarPreview, setAvatarPreview] = useState(defaultAvatar);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const fileInputRef = useRef(null);
  const filesByKey = useRef({}); // original File per uploading item, so a failed upload can be retried
  const itemsRef = useRef(mediaItems);
  itemsRef.current = mediaItems;

  // Free the temporary preview URLs when the modal closes.
  useEffect(() => () => {
    itemsRef.current.forEach(it => { if (it.isObjectUrl && it.preview) URL.revokeObjectURL(it.preview); });
  }, []);

  const uploadingCount = mediaItems.filter(m => m.status === "uploading").length;
  const doneCount = mediaItems.filter(m => m.status === "done").length;
  const failedCount = mediaItems.filter(m => m.status === "error").length;
  const isFull = mediaItems.length >= MAX_MEDIA;

  function patchItem(key, patch) {
    setMediaItems(prev => prev.map(it => (it.key === key ? { ...it, ...patch } : it)));
  }

  async function handleAvatarChange(e) {
    const file = e.target.files[0];
    if (!file) return;
    setAvatarFile(file);
    const reader = new FileReader();
    reader.onload = ev => setAvatarPreview(ev.target.result);
    reader.readAsDataURL(file);
  }

  async function uploadOne(key, file) {
    patchItem(key, { status: "uploading", error: "" });
    try {
      const url = await uploadToImgBB(file);
      if (!url) throw new Error("No URL returned");
      patchItem(key, { url, status: "done" });
      delete filesByKey.current[key];
    } catch (err) {
      patchItem(key, { status: "error", error: err.message || "Upload failed" });
    }
  }

  function handleImageAdd(e) {
    const files = Array.from(e.target.files || []).filter(f => f.type.startsWith("image/"));
    e.target.value = "";
    if (!files.length) return;

    const room = MAX_MEDIA - itemsRef.current.length;
    if (room <= 0) { setStatus(`Error: a post can have up to ${MAX_MEDIA} items.`); return; }
    const accepted = files.slice(0, room);
    if (files.length > room) setStatus(`Only the first ${room} image${room === 1 ? "" : "s"} were added (limit ${MAX_MEDIA}).`);
    else setStatus("");

    const fresh = accepted.map(file => {
      const key = nextKey();
      filesByKey.current[key] = file;
      return { key, type: "image", url: "", status: "uploading", preview: URL.createObjectURL(file), isObjectUrl: true, name: file.name };
    });
    setMediaItems(prev => [...prev, ...fresh]);
    fresh.forEach(it => uploadOne(it.key, filesByKey.current[it.key])); // all start together, each reports its own status
  }

  function retryUpload(key) {
    const file = filesByKey.current[key];
    if (file) uploadOne(key, file);
  }

  function addVideoLink() {
    const link = videoLink.trim();
    if (!link) return;
    if (!/^https?:\/\//i.test(link)) { setStatus("Error: paste a full video link starting with http:// or https://"); return; }
    if (itemsRef.current.length >= MAX_MEDIA) { setStatus(`Error: a post can have up to ${MAX_MEDIA} items.`); return; }
    const yt = extractYoutubeId(link);
    setMediaItems(prev => [...prev, {
      key: nextKey(), type: "video", url: link, status: "done",
      preview: yt ? `https://img.youtube.com/vi/${yt}/mqdefault.jpg` : null, isObjectUrl: false,
    }]);
    setVideoLink("");
    setStatus("");
  }

  function removeMedia(key) {
    setMediaItems(prev => {
      const it = prev.find(x => x.key === key);
      if (it?.isObjectUrl && it.preview) URL.revokeObjectURL(it.preview);
      return prev.filter(x => x.key !== key);
    });
    delete filesByKey.current[key];
  }

  async function handleSubmit() {
    if (!caption.trim()) { setStatus("Error: Caption is required."); return; }
    if (uploadingCount > 0) { setStatus("Error: wait for the uploads to finish."); return; }
    if (failedCount > 0) { setStatus("Error: remove or retry the failed uploads first."); return; }
    setSaving(true);
    setStatus("Saving...");
    try {
      let avatarUrl = post?.userAvatar
        || `https://ui-avatars.com/api/?name=${(username[0] || "A")}&background=FF1493&color=fff`;
      if (avatarFile) avatarUrl = await uploadToImgBB(avatarFile);

      const validMedia = mediaItems.filter(m => m.status === "done" && m.url).map(m => ({ type: m.type, url: m.url }));

      const data = {
        username: isAdmin ? username : (manager?.username || "Anonymous"),
        caption,
        verified,
        media: validMedia,
        userAvatar: isAdmin ? avatarUrl : (manager?.profilePhoto || avatarUrl),
        timestamp: post?.timestamp || Date.now(),
      };

      if (isEdit) await update(ref(db, `${PATHS.posts}/${post.id}`), data);
      else await push(ref(db, PATHS.posts), { ...data, likes: 0 });

      onClose();
    } catch (e) { setStatus("Error: " + e.message); }
    setSaving(false);
  }

  const inputStyle = {
    width: "100%", padding: "12px 16px",
    background: "rgba(255,255,255,0.06)",
    border: "1px solid rgba(255,20,147,0.4)",
    borderRadius: "12px", color: "#fff",
    fontFamily: "inherit", fontSize: "0.95rem",
    outline: "none", boxSizing: "border-box", marginBottom: "16px",
  };
  const labelStyle = {
    color: "rgba(255,255,255,0.6)", fontSize: "0.8rem",
    display: "block", marginBottom: "6px",
    textTransform: "uppercase", letterSpacing: "0.5px",
  };

  const blocked = saving || uploadingCount > 0;

  return (
    <div>
      <h3 style={{ color: "#FF1493", fontFamily: "'Bebas Neue', sans-serif", fontSize: "1.8rem", marginBottom: "20px" }}>
        {isEdit ? "✏️ Edit Post" : "📸 Create Post"}
      </h3>

      {/* Admin-only: custom username & avatar */}
      {isAdmin && (
        <>
          <label style={labelStyle}>Profile Name *</label>
          <input value={username} onChange={e => setUsername(e.target.value)} placeholder="Name" style={inputStyle} />
          <label style={{ ...labelStyle, display: "flex", alignItems: "center", gap: "10px", cursor: "pointer", marginBottom: "16px" }}>
            <input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} />
            <span style={{ color: "#fff" }}>Verified Badge ✓</span>
          </label>
          <label style={labelStyle}>Profile Photo</label>
          <div style={{ marginBottom: "16px" }}>
            {avatarPreview && (
              <img src={avatarPreview} alt="" style={{ width: "60px", height: "60px", borderRadius: "50%", border: "2px solid #FF1493", objectFit: "cover", marginBottom: "8px", display: "block" }} />
            )}
            <input type="file" accept="image/*" onChange={handleAvatarChange} style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.85rem" }} />
          </div>
        </>
      )}

      <label style={labelStyle}>Caption *</label>
      <textarea value={caption} onChange={e => setCaption(e.target.value)} rows={3} placeholder="Write a caption..." style={{ ...inputStyle, resize: "vertical" }} />

      <label style={labelStyle}>Add Images ({mediaItems.length}/{MAX_MEDIA})</label>
      <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleImageAdd} disabled={isFull} style={{ display: "none" }} />
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        disabled={isFull}
        style={{ width: "100%", padding: "14px", marginBottom: "16px", background: isFull ? "rgba(255,255,255,0.04)" : "rgba(255,20,147,0.08)", border: `2px dashed ${isFull ? "rgba(255,255,255,0.15)" : "rgba(255,20,147,0.45)"}`, borderRadius: "12px", color: isFull ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.75)", cursor: isFull ? "not-allowed" : "pointer", fontSize: "0.95rem", fontFamily: "inherit" }}
      >
        {isFull ? `Limit reached (${MAX_MEDIA})` : "📷 Choose images (select several at once)"}
      </button>

      <label style={labelStyle}>Add Video Link (Cloudinary/YouTube)</label>
      <div style={{ display: "flex", gap: "8px", marginBottom: "16px" }}>
        <input
          value={videoLink}
          onChange={e => setVideoLink(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addVideoLink(); } }}
          placeholder="Paste video URL"
          disabled={isFull}
          style={{ ...inputStyle, marginBottom: 0, flex: 1 }}
        />
        <button onClick={addVideoLink} disabled={isFull} style={{ background: "#FF1493", border: "none", color: "#fff", padding: "0 16px", borderRadius: "12px", cursor: isFull ? "not-allowed" : "pointer", fontWeight: 700, whiteSpace: "nowrap", opacity: isFull ? 0.4 : 1 }}>Add</button>
      </div>

      {/* Thumbnail grid: remove buttons and a status per item */}
      {mediaItems.length > 0 && (
        <div style={{ marginBottom: "16px" }}>
          <label style={labelStyle}>
            Media ({mediaItems.length}/{MAX_MEDIA}){uploadingCount > 0 ? ` · uploading ${doneCount + failedCount}/${mediaItems.length}` : ""}
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))", gap: "10px" }}>
            {mediaItems.map((item, i) => (
              <div key={item.key} style={{ position: "relative", aspectRatio: "1 / 1", borderRadius: "12px", overflow: "hidden", background: "rgba(255,20,147,0.08)", border: `1px solid ${item.status === "error" ? "#ff6b6b" : "rgba(255,20,147,0.3)"}` }}>
                {item.preview ? (
                  <img src={item.preview} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block", opacity: item.status === "uploading" ? 0.45 : 1 }} />
                ) : (
                  <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "2rem" }}>🎥</div>
                )}
                {item.type === "video" && item.preview && (
                  <div style={{ position: "absolute", left: "6px", bottom: "6px", background: "rgba(0,0,0,0.65)", borderRadius: "8px", padding: "2px 8px", fontSize: "0.8rem", color: "#fff" }}>🎥 Video</div>
                )}
                <div style={{ position: "absolute", left: "6px", top: "6px", background: "rgba(0,0,0,0.65)", color: "#fff", borderRadius: "8px", padding: "0 8px", fontSize: "0.75rem", fontWeight: 700 }}>{i + 1}</div>

                {/* Per-image upload status */}
                {item.status === "uploading" && (
                  <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, padding: "6px 8px", background: "rgba(0,0,30,0.75)" }}>
                    <div style={{ fontSize: "0.7rem", color: "#fff", marginBottom: "4px" }}>Uploading…</div>
                    <div style={{ height: "4px", borderRadius: "2px", background: "rgba(255,255,255,0.2)", overflow: "hidden" }}>
                      <div style={{ width: "40%", height: "100%", background: "#FF1493", animation: "cpmSlide 1.1s ease-in-out infinite" }} />
                    </div>
                  </div>
                )}
                {item.status === "error" && (
                  <button
                    type="button"
                    onClick={() => retryUpload(item.key)}
                    disabled={!filesByKey.current[item.key]}
                    style={{ position: "absolute", left: 0, right: 0, bottom: 0, padding: "6px", background: "rgba(120,0,0,0.85)", border: "none", color: "#fff", fontSize: "0.72rem", cursor: "pointer", fontFamily: "inherit" }}
                  >
                    Failed · Retry
                  </button>
                )}

                <button
                  type="button"
                  aria-label="Remove"
                  onClick={() => removeMedia(item.key)}
                  style={{ position: "absolute", right: "6px", top: "6px", width: "26px", height: "26px", borderRadius: "50%", background: "rgba(0,0,0,0.75)", border: "1px solid rgba(255,255,255,0.35)", color: "#ff8a8a", cursor: "pointer", fontSize: "0.85rem", lineHeight: 1, padding: 0 }}
                >✕</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {status && (
        <div style={{ color: status.startsWith("Error") ? "#ff6b6b" : "#FF1493", fontSize: "0.85rem", marginBottom: "12px" }}>
          {status}
        </div>
      )}

      <div style={{ display: "flex", gap: "12px", marginTop: "8px" }}>
        <button
          onClick={handleSubmit}
          disabled={blocked}
          style={{ flex: 1, padding: "14px", background: "#FF1493", border: "none", borderRadius: "12px", color: "#fff", fontWeight: 700, cursor: blocked ? "not-allowed" : "pointer", opacity: blocked ? 0.7 : 1, fontSize: "0.95rem" }}
        >
          {saving ? "Saving..." : uploadingCount > 0 ? "Uploading…" : isEdit ? "Update Post" : "Post"}
        </button>
        <button
          onClick={onClose}
          style={{ flex: 1, padding: "14px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,20,147,0.3)", borderRadius: "12px", color: "#fff", cursor: "pointer", fontSize: "0.95rem" }}
        >
          Cancel
        </button>
      </div>

      <style>{`@keyframes cpmSlide { 0% { transform: translateX(-100%); } 100% { transform: translateX(260%); } }`}</style>
    </div>
  );
}
