// ─────────────────────────────────────────────────────────────────────────
// Web Push on the browser side, plus the helper that talks to the Flask backend.
//
//   getBackendUrl()      → VITE_BACKEND_URL without a trailing slash
//   backendFetch(...)    → fetch against the backend (used by the Assistant tab)
//   enablePush(key)      → asks for permission (call it from a tap), subscribes
//                          with VITE_VAPID_PUBLIC_KEY and saves the subscription
//                          under career_push_subs/{uid or "admin"}
//
// iPhone only allows Web Push after the site has been added to the Home Screen.
// ─────────────────────────────────────────────────────────────────────────
import { db, ref, set } from "../firebase";
import { ADMIN_KEY } from "./adminKey";

export function getBackendUrl() {
  return String(import.meta.env.VITE_BACKEND_URL || "").replace(/\/+$/, "");
}

// fetch against the backend. Pass admin: true to send the admin header.
export async function backendFetch(path, { method = "POST", body, admin = false } = {}) {
  const base = getBackendUrl();
  if (!base) throw new Error("The backend address is not set (VITE_BACKEND_URL).");
  const headers = { "Content-Type": "application/json" };
  if (admin) headers["X-Admin-Key"] = ADMIN_KEY;
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  return { ok: res.ok, status: res.status, data };
}

export function pushSupported() {
  return typeof window !== "undefined"
    && "serviceWorker" in navigator
    && "PushManager" in window
    && "Notification" in window;
}

// "granted" | "denied" | "default" | "unsupported"
export function pushPermission() {
  return pushSupported() ? Notification.permission : "unsupported";
}

function urlBase64ToUint8Array(base64) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// Same id the backend uses (first 24 hex chars of the SHA-1 of the endpoint),
// so the same browser is never stored twice.
async function subscriptionId(endpoint) {
  const bytes = new TextEncoder().encode(endpoint);
  const digest = await crypto.subtle.digest("SHA-1", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

// Returns { ok, message }. Must be called from a tap (browsers require it).
export async function enablePush(recipientKey) {
  if (!recipientKey) return { ok: false, message: "Log in first." };
  if (!pushSupported()) {
    return { ok: false, message: "This browser does not support push notifications. On iPhone, add the site to your Home Screen first." };
  }
  const vapid = import.meta.env.VITE_VAPID_PUBLIC_KEY;
  if (!vapid) return { ok: false, message: "Push is not set up yet (VITE_VAPID_PUBLIC_KEY is missing)." };

  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      return { ok: false, message: "Notifications are blocked. Allow them in your browser or phone settings." };
    }

    const registration = await navigator.serviceWorker.ready;
    const subscription = (await registration.pushManager.getSubscription())
      || (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapid),
      }));
    const json = subscription.toJSON();

    // Save through the backend (it checks who is asking). If the backend is not
    // reachable, write the subscription to Firebase directly.
    let saved = false;
    if (getBackendUrl()) {
      try {
        const res = await backendFetch("/push/subscribe", {
          body: { key: recipientKey, subscription: json },
          admin: recipientKey === "admin",
        });
        saved = res.ok;
      } catch { /* fall back below */ }
    }
    if (!saved) {
      const id = await subscriptionId(json.endpoint);
      await set(ref(db, `career_push_subs/${recipientKey}/${id}`), {
        endpoint: json.endpoint,
        keys: { p256dh: json.keys?.p256dh || "", auth: json.keys?.auth || "" },
        savedAt: Date.now(),
      });
    }
    return { ok: true, message: "Notifications are on." };
  } catch (e) {
    console.error("enablePush failed:", e);
    return { ok: false, message: "Could not turn notifications on: " + (e.message || e) };
  }
}
