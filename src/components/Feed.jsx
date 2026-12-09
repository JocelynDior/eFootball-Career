import { useState, useEffect } from "react";
import { db, PATHS } from "../firebase";
import { ref, onValue, remove, update, query, orderByChild, limitToLast } from "firebase/database";
import { useAdmin } from "../context/AdminContext";
import FeedPost from "./FeedPost";
import Modal from "./Modal";
import CreatePostModal from "../modals/CreatePostModal";

// First load shows the latest 3 posts; each "View more" press adds 3 more (3 → 6 → 9 …).
const PAGE_SIZE = 3;
const CACHE_KEY = "careerFeedImageCache";
const LIKED_KEY = "careerLikedPosts";

function getCachedImages() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}"); } catch { return {}; }
}

function cachePostImages(posts) {
  const cache = getCachedImages();
  posts.forEach(post => {
    const media = post.media || (post.imageUrl ? [{ type: "image", url: post.imageUrl }] : []);
    media.forEach(m => {
      if (m.type === "image" && m.url) cache[post.id + "_" + m.url] = m.url;
    });
    if (post.userAvatar) cache["avatar_" + post.id] = post.userAvatar;
  });
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch {}
}

// Placeholder card shown while the first posts are loading
function PostSkeleton() {
  return (
    <div style={{
      margin: "0 0 16px", borderRadius: "20px", overflow: "hidden",
      border: "1px solid rgba(255,20,147,0.12)", background: "rgba(255,255,255,0.03)",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: "12px", padding: "16px" }}>
        <div className="feed-shimmer" style={{ width: "44px", height: "44px", borderRadius: "50%" }} />
        <div style={{ flex: 1 }}>
          <div className="feed-shimmer" style={{ width: "30%", height: "12px", borderRadius: "6px", marginBottom: "8px" }} />
          <div className="feed-shimmer" style={{ width: "18%", height: "10px", borderRadius: "6px" }} />
        </div>
      </div>
      <div className="feed-shimmer" style={{ width: "100%", aspectRatio: "16/9" }} />
      <div style={{ padding: "16px" }}>
        <div className="feed-shimmer" style={{ width: "80%", height: "12px", borderRadius: "6px", marginBottom: "8px" }} />
        <div className="feed-shimmer" style={{ width: "55%", height: "12px", borderRadius: "6px" }} />
      </div>
    </div>
  );
}

export default function Feed({ onInitialLoaded }) {
  const [posts, setPosts] = useState([]);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);        // first load
  const [loadingMore, setLoadingMore] = useState(false); // "View more" in flight
  const [editPost, setEditPost] = useState(null);
  const { isAdmin } = useAdmin();

  const [likedPosts, setLikedPosts] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem(LIKED_KEY) || "[]")); } catch { return new Set(); }
  });

  // Listen to only the newest `limit` posts. We ask for one extra so we know
  // whether anything is left without downloading the whole feed.
  useEffect(() => {
    const q = query(ref(db, PATHS.posts), orderByChild("timestamp"), limitToLast(limit + 1));
    const unsub = onValue(q, snap => {
      const data = snap.val();
      const arr = data
        ? Object.entries(data)
            .map(([id, v]) => ({ id, ...v }))
            .sort((a, b) => b.timestamp - a.timestamp)
        : [];
      setHasMore(arr.length > limit);
      const shown = arr.slice(0, limit);
      setPosts(shown);
      cachePostImages(shown.slice(0, PAGE_SIZE));
      setLoading(false);
      setLoadingMore(false);
      if (onInitialLoaded) onInitialLoaded();
    });
    return () => unsub();
  }, [limit]);

  function handleViewMore() {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setLimit(l => l + PAGE_SIZE);
  }

  async function handleLike(postId) {
    if (likedPosts.has(postId)) return;
    const post = posts.find(p => p.id === postId);
    if (!post) return;
    const newLikes = Math.min((post.likes || 0) + 1, 99999);
    await update(ref(db, `${PATHS.posts}/${postId}`), { likes: newLikes });
    const updated = new Set(likedPosts);
    updated.add(postId);
    setLikedPosts(updated);
    localStorage.setItem(LIKED_KEY, JSON.stringify([...updated]));
  }

  async function handleDelete(postId) {
    if (!confirm("Delete this post?")) return;
    await remove(ref(db, `${PATHS.posts}/${postId}`));
  }

  return (
    <div style={{ width: "100%", maxWidth: "1240px", margin: "0 auto", paddingBottom: "100px" }}>
      <style>{`
        @keyframes feedShimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
        .feed-shimmer {
          background: linear-gradient(90deg, rgba(255,255,255,0.04) 25%, rgba(255,20,147,0.10) 50%, rgba(255,255,255,0.04) 75%);
          background-size: 200% 100%;
          animation: feedShimmer 1.6s linear infinite;
        }
      `}</style>

      {loading ? (
        <div>
          {[0, 1, 2].map(i => <PostSkeleton key={i} />)}
        </div>
      ) : !posts.length ? (
        <div style={{ textAlign: "center", padding: "80px 20px", color: "rgba(255,255,255,0.4)", fontSize: "1.1rem" }}>
          No posts yet.
        </div>
      ) : (
        <>
          <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
            {posts.map(post => (
              <FeedPost
                key={post.id}
                post={post}
                onLike={handleLike}
                onDelete={handleDelete}
                onEdit={p => setEditPost(p)}
                likedPosts={likedPosts}
              />
            ))}
          </div>

          {hasMore && (
            <div style={{ textAlign: "center", padding: "24px 20px" }}>
              <button
                onClick={handleViewMore}
                disabled={loadingMore}
                style={{
                  background: "rgba(255,20,147,0.15)",
                  border: "1px solid rgba(255,20,147,0.4)",
                  color: "#fff", padding: "14px 40px",
                  borderRadius: "30px", cursor: loadingMore ? "default" : "pointer",
                  fontWeight: 700, fontSize: "1rem", fontFamily: "inherit",
                  opacity: loadingMore ? 0.6 : 1, transition: "all 0.2s",
                }}
              >
                {loadingMore ? "Loading..." : "View more"}
              </button>
            </div>
          )}
        </>
      )}

      <Modal active={!!editPost} onClose={() => setEditPost(null)}>
        <CreatePostModal post={editPost} onClose={() => setEditPost(null)} />
      </Modal>
    </div>
  );
}
