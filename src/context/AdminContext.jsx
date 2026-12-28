import { createContext, useContext, useState, useEffect, useMemo } from "react";
import { verifyAdminKey } from "../utils/adminKey";
import { verifyInvestorKey } from "../utils/investorKey";
import { db, PATHS } from "../firebase";
import { ref, onValue, get, set, update } from "firebase/database";
import { LOCAL_TEAM_ICONS } from "../utils/teamIcons";

const AdminContext = createContext();

export function AdminProvider({ children }) {
  // adminUnlocked = the admin key has been verified on this browser.
  // managerView   = admin chose to "View as Manager" (uses their manager account).
  // isAdmin       = what the rest of the site checks: true only while in admin view,
  //                 so every manager feature behaves exactly as a manager would see it.
  const [adminUnlocked, setAdminUnlocked] = useState(() => {
    try { return localStorage.getItem("careerAdminMode") === "true"; } catch { return false; }
  });
  const [managerViewOn, setManagerViewOn] = useState(() => {
    try { return localStorage.getItem("careerManagerView") === "true"; } catch { return false; }
  });
  const managerView = adminUnlocked && managerViewOn;
  const isAdmin = adminUnlocked && !managerViewOn;
  const [manager, setManager] = useState(null);
  const [managerLoading, setManagerLoading] = useState(true);
  const [investor, setInvestor] = useState(null);
  const [investorUid, setInvestorUid] = useState(() => {
    try { return localStorage.getItem("careerInvestorSession"); } catch { return null; }
  });
  const [investorKeyOn, setInvestorKeyOn] = useState(() => {
    try { return localStorage.getItem("careerInvestorKey") === "true"; } catch { return false; }
  });
  const [remoteTeamIcons, setRemoteTeamIcons] = useState({});

  useEffect(() => {
    const saved = localStorage.getItem("careerAdminMode");
    if (saved === "true") setAdminUnlocked(true);

    const savedManager = localStorage.getItem("careerManagerSession");
    if (savedManager) {
      try {
        const parsed = JSON.parse(savedManager);
        const managerRef = ref(db, `${PATHS.accounts}/${parsed.uid}`);
        onValue(managerRef, snap => {
          const data = snap.val();
          if (data) {
            setManager({ uid: parsed.uid, ...data });
          } else {
            localStorage.removeItem("careerManagerSession");
            setManager(null);
          }
          setManagerLoading(false);
        }, { onlyOnce: true });
      } catch (e) {
        localStorage.removeItem("careerManagerSession");
        setManagerLoading(false);
      }
    } else {
      setManagerLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!manager?.uid) return;
    const unsub = onValue(ref(db, `${PATHS.accounts}/${manager.uid}`), snap => {
      const data = snap.val();
      if (data) {
        const updated = { uid: manager.uid, ...data };
        setManager(updated);
        localStorage.setItem("careerManagerSession", JSON.stringify({ uid: manager.uid }));
      }
    });
    return () => unsub();
  }, [manager?.uid]);

  // Uploaded team icons live in career_team_icons — entries are either a plain URL
  // string (Navbar upload) or { imageUrl } (TeamIconUploadModal). Normalise both.
  useEffect(() => {
    const unsub = onValue(ref(db, PATHS.teamIcons), snap => {
      const data = snap.val() || {};
      const map = {};
      Object.entries(data).forEach(([name, val]) => {
        const url = typeof val === "string" ? val : val?.imageUrl;
        if (url) map[name] = url;
      });
      setRemoteTeamIcons(map);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!investorUid) { setInvestor(null); return; }
    const unsub = onValue(ref(db, `${PATHS.accounts}/${investorUid}`), snap => {
      const data = snap.val();
      if (data?.role === "investor") setInvestor({ uid: investorUid, ...data });
      else { localStorage.removeItem("careerInvestorSession"); setInvestorUid(null); }
    });
    return () => unsub();
  }, [investorUid]);

  function startInvestorSession(uid, data) {
    logoutManager();
    localStorage.setItem("careerInvestorSession", uid);
    setInvestor({ uid, ...data });
    setInvestorUid(uid);
  }

  // Never leave the button on "Please wait": give up after 15 seconds and say why.
  function withTimeout(promise) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("The server did not answer. Check your internet connection and try again.")), 15000)),
    ]);
  }

  async function findInvestor(email) {
    const snap = await withTimeout(get(ref(db, PATHS.accounts)));
    return Object.entries(snap.val() || {}).find(
      ([, a]) => a.role === "investor" && a.email?.toLowerCase() === email.toLowerCase()
    );
  }

  const failure = e => ({ success: false, error: /permission/i.test(e.message) ? "The database refused the request (permission denied)." : e.message });

  async function registerInvestor({ key, email, password }) {
    if (!verifyInvestorKey(key)) return { success: false, error: "Invalid investor key." };
    try {
      if (await findInvestor(email)) return { success: false, error: "That email already has an investor account. Use Sign In instead." };
      const uid = "inv_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
      const data = { username: email.split("@")[0], email, password, role: "investor", createdAt: Date.now() };
      await withTimeout(set(ref(db, `${PATHS.accounts}/${uid}`), data));
      startInvestorSession(uid, data);
      return { success: true };
    } catch (e) { return failure(e); }
  }

  async function loginInvestor({ key, email, password }) {
    if (!verifyInvestorKey(key)) return { success: false, error: "Invalid investor key." };
    try {
      const entry = await findInvestor(email);
      if (!entry) return { success: false, error: "No investor account uses that email. Register first." };
      if (entry[1].password !== password) return { success: false, error: "Wrong password." };
      startInvestorSession(entry[0], entry[1]);
      return { success: true };
    } catch (e) { return failure(e); }
  }

  function logoutInvestor() {
    localStorage.removeItem("careerInvestorSession");
    localStorage.removeItem("careerInvestorKey");
    setInvestorUid(null);
    setInvestor(null);
    setInvestorKeyOn(false);
  }

  function unlockInvestorMode(key) {
    if (!verifyInvestorKey(key)) return false;
    localStorage.setItem("careerInvestorKey", "true");
    setInvestorKeyOn(true);
    return true;
  }

  function lockInvestorMode() {
    localStorage.removeItem("careerInvestorKey");
    setInvestorKeyOn(false);
  }

  function loginAdmin(key) {
    if (verifyAdminKey(key)) {
      setAdminUnlocked(true);
      setManagerViewOn(false);
      localStorage.setItem("careerAdminMode", "true");
      localStorage.removeItem("careerManagerView");
      return true;
    }
    return false;
  }

  function logoutAdmin() {
    setAdminUnlocked(false);
    setManagerViewOn(false);
    localStorage.removeItem("careerAdminMode");
    localStorage.removeItem("careerManagerView");
  }

  // Admin-only: true → view the site as a manager, false → back to admin view
  function setManagerView(on) {
    if (!adminUnlocked) return;
    setManagerViewOn(!!on);
    if (on) localStorage.setItem("careerManagerView", "true");
    else localStorage.removeItem("careerManagerView");
  }

  async function registerManager({ email, password, username }) {
    const allRef = ref(db, PATHS.accounts);
    return withTimeout(new Promise((resolve, reject) => {
      onValue(allRef, snap => {
        const data = snap.val() || {};
        const taken = Object.values(data).some(
          acc => acc.username?.toLowerCase() === username.toLowerCase()
        );
        if (taken) return resolve({ success: false, error: "Username already taken." });
        const uid = "mgr_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
        const accountData = { username, email, password, role: "manager", team: null, profilePhoto: null, rank: null, createdAt: Date.now() };
        set(ref(db, `${PATHS.accounts}/${uid}`), accountData).then(() => {
          logoutInvestor();
          setManager({ uid, ...accountData });
          localStorage.setItem("careerManagerSession", JSON.stringify({ uid }));
          resolve({ success: true });
        }).catch(err => resolve({ success: false, error: err.message }));
      }, reject, { onlyOnce: true });
    })).catch(failure);
  }

  async function loginManager({ email, password }) {
    return withTimeout(new Promise((resolve, reject) => {
      onValue(ref(db, PATHS.accounts), snap => {
        const data = snap.val() || {};
        const entry = Object.entries(data).find(
          ([, acc]) => acc.email === email && acc.password === password && acc.role === "manager"
        );
        if (!entry) return resolve({ success: false, error: "Invalid email or password." });
        const [uid, accountData] = entry;
        logoutInvestor();
        setManager({ uid, ...accountData });
        localStorage.setItem("careerManagerSession", JSON.stringify({ uid }));
        resolve({ success: true });
      }, reject, { onlyOnce: true });
    })).catch(failure);
  }

  function logoutManager() {
    setManager(null);
    localStorage.removeItem("careerManagerSession");
  }

  async function updateManagerField(uid, fields) {
    await update(ref(db, `${PATHS.accounts}/${uid}`), fields);
  }

  // Instantly reflect a freshly uploaded icon everywhere (the Firebase listener
  // above keeps it in sync afterwards).
  function updateTeamIcon(teamName, url) {
    if (!teamName || !url) return;
    setRemoteTeamIcons(prev => ({ ...prev, [teamName]: url }));
  }

  const teamIconsCache = useMemo(
    () => ({ ...LOCAL_TEAM_ICONS, ...remoteTeamIcons }),
    [remoteTeamIcons]
  );

  return (
    <AdminContext.Provider value={{
      isAdmin, adminUnlocked, managerView, setManagerView,
      loginAdmin, logoutAdmin,
      teamIconsCache,
      updateTeamIcon,
      manager, managerLoading,
      registerManager, loginManager, logoutManager,
      updateManagerField,
      investor, registerInvestor, loginInvestor, logoutInvestor,
      investorMode: !!investor || investorKeyOn || isAdmin,
      investorKeyOn, unlockInvestorMode, lockInvestorMode,
    }}>
      {children}
    </AdminContext.Provider>
  );
}

export function useAdmin() {
  return useContext(AdminContext);
}
