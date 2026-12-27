import { BrowserRouter, Routes, Route, useNavigate, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { AdminProvider } from "./context/AdminContext";
import { MaintenanceProvider, useMaintenance } from "./context/MaintenanceContext";
import MaintenanceScreen from "./components/MaintenanceScreen";
import ManagerViewBadge from "./components/ManagerViewBadge";
import { MusicProvider } from "./context/MusicContext";
import { AIAgentPanelProvider } from "./context/AIAgentPanelContext";
import { ToastProvider } from "./context/ToastContext";
import ErrorBoundary from "./components/ErrorBoundary";
import BackgroundMusic from "./components/BackgroundMusic";
import SoundEffects from "./components/SoundEffects";
import BottomNavBar from "./components/BottomNavBar";
import AutoRefresher from "./components/AutoRefresher";
import { processSquadFinesForAllClubs } from "./utils/squadFines";
import { settleReleaseClauses } from "./utils/releaseClause";
import FeedPage from "./pages/FeedPage";
import PremierLeaguePage from "./pages/PremierLeaguePage";
import LaLigaPage from "./pages/LaLigaPage";
import SerieAPage from "./pages/SerieAPage";
import BundesligaPage from "./pages/BundesligaPage";
import Ligue1Page from "./pages/Ligue1Page";
import ChampionsLeaguePage from "./pages/ChampionsLeaguePage";
import EuropaLeaguePage from "./pages/EuropaLeaguePage";
import ConferenceLeaguePage from "./pages/ConferenceLeaguePage";
import ClubWorldCupPage from "./pages/ClubWorldCupPage";
import SuperCupPage from "./pages/SuperCupPage";
import CommunityShieldPage from "./pages/CommunityShieldPage";
import SupercopaPage from "./pages/SupercopaPage";
import SupercoppaItalianaPage from "./pages/SupercoppaItalianaPage";
import DFLSupercupPage from "./pages/DFLSupercupPage";
import TropheeDesChampionsPage from "./pages/TropheeDesChampionsPage";
import FifaLeaguePage from "./pages/FifaLeaguePage";
import FifaCupPage from "./pages/FifaCupPage";
import FifaSuperCupPage from "./pages/FifaSuperCupPage";
import FifaIntercontinentalCupPage from "./pages/FifaIntercontinentalCupPage";
import FACupPage from "./pages/FACupPage";
import CopaDelReyPage from "./pages/CopaDelReyPage";
import CoppaItaliaPage from "./pages/CoppaItaliaPage";
import DFBPokalPage from "./pages/DFBPokalPage";
import CoupeeDeFrancePage from "./pages/CoupesDeFrancePage";
import CreateAccountPage from "./pages/CreateAccountPage";
import TransferMarketPage from "./pages/TransferMarketPage";
import TeamManagementPage from "./pages/TeamManagementPage";
import CalendarPage from "./pages/CalendarPage";
import ManagerRankingsPage from "./pages/ManagerRankingsPage";
import TermsOfServicePage from "./pages/TermsOfServicePage";
import PrivacyPolicyPage from "./pages/PrivacyPolicyPage";
import AdminCalendarPage from "./pages/AdminCalendarPage";
import ManagerProfilePage from "./pages/ManagerProfilePage";
import AdminProfilePage from "./pages/AdminProfilePage";
import RivalsSquadPage from "./pages/RivalsSquadPage";
import SquadPage from "./pages/SquadPage";
import SettingsPage from "./pages/SettingsPage";
import RulesAndTutorialsPage from "./pages/RulesAndTutorialsPage";
import EAwardsPage from "./pages/EAwardsPage";

// Newly created files
import { groq } from "./utils/groq";
import AddPlayerModal from "./modals/AddPlayerModal";
import RequestBuyModal from "./modals/RequestBuyModal";
import RequestLoanModal from "./modals/RequestLoanModal";
import AuctionBidModal from "./modals/AuctionBidModal";
import PlayerPopupModal from "./modals/PlayerPopupModal";
import InvestorsPage from "./pages/InvestorsPage";
import InvestorDetailPage from "./pages/InvestorDetailPage";
import AIAgentPage from "./pages/AIAgentPage";
import TeamAdminPage from "./pages/TeamAdminPage";
import SponsorsAdminPage from "./pages/SponsorsAdminPage";

const INACTIVITY_LIMIT = 10 * 60 * 1000; // 10 minutes
const INACTIVE_FLAG_KEY = "careerInactiveAt";

// ── Image preloader: warms browser cache from localStorage on app start ──────
function preloadCachedImages() {
  try {
    const icons = JSON.parse(localStorage.getItem("careerLeagueImages") || "{}");
    Object.values(icons).forEach(url => { if (url) { const img = new Image(); img.src = url; } });
  } catch {}
  try {
    const headlines = JSON.parse(localStorage.getItem("careerHeadlineImages") || "[]");
    headlines.forEach(url => { if (url) { const img = new Image(); img.src = url; } });
  } catch {}
}

preloadCachedImages();

function InactivityWatcher() {
  const navigate = useNavigate();

  useEffect(() => {
    const inactiveAt = localStorage.getItem(INACTIVE_FLAG_KEY);
    if (inactiveAt) {
      localStorage.removeItem(INACTIVE_FLAG_KEY);
      navigate("/");
    }
  }, [navigate]);

  useEffect(() => {
    let timer;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        localStorage.setItem(INACTIVE_FLAG_KEY, Date.now().toString());
      }, INACTIVITY_LIMIT);
    };
    const events = ["mousemove", "mousedown", "keydown", "touchstart", "scroll", "click"];
    events.forEach(e => window.addEventListener(e, reset));
    reset();
    return () => {
      clearTimeout(timer);
      events.forEach(e => window.removeEventListener(e, reset));
    };
  }, []);

  return null;
}

function SquadFineSweeper() {
  useEffect(() => {
    processSquadFinesForAllClubs();
    settleReleaseClauses().catch(console.error);
  }, []);
  return null;
}

function AppInner() {
  const { lockActive, ready, isPageShutDown } = useMaintenance();
  const location = useLocation();

  // Wait for the maintenance flag before showing anything (prevents the full site flashing)
  if (!ready) {
    return <div style={{ minHeight: "100vh", background: "#000020" }} />;
  }

  // ── Maintenance lock: visitors only get the maintenance screen or the manager calendar ──
  // No Routes, no BottomNavBar, no Navbar/SideMenu, so there is no way to navigate elsewhere.
  if (lockActive) {
    return (
      <>
        <InactivityWatcher />
        <AutoRefresher />
        {location.pathname === "/calendar" ? <CalendarPage /> : <MaintenanceScreen />}
      </>
    );
  }

  return (
    <>
      <BackgroundMusic />
      <SoundEffects />
      <InactivityWatcher />
      <AutoRefresher />
      <SquadFineSweeper />
      <ManagerViewBadge />
      {/* A single shut-down page shows the maintenance screen; every other route works normally.
          Admins bypass this (see MaintenanceContext) so they can switch pages back on. */}
      {isPageShutDown(location.pathname) ? <MaintenanceScreen variant="page" /> : (
      <Routes>
        <Route path="/" element={<FeedPage />} />

        {/* ── Domestic Leagues ── */}
        <Route path="/premier-league" element={<PremierLeaguePage />} />
        <Route path="/la-liga"        element={<LaLigaPage />} />
        <Route path="/serie-a"        element={<SerieAPage />} />
        <Route path="/bundesliga"     element={<BundesligaPage />} />
        <Route path="/ligue-1"        element={<Ligue1Page />} />
        <Route path="/fifa-league"    element={<FifaLeaguePage />} />

        {/* ── Domestic Cups ── */}
        <Route path="/fa-cup"         element={<FACupPage />} />
        <Route path="/copa-del-rey"   element={<CopaDelReyPage />} />
        <Route path="/coppa-italia"   element={<CoppaItaliaPage />} />
        <Route path="/dfb-pokal"      element={<DFBPokalPage />} />
        <Route path="/coupe-de-france" element={<CoupeeDeFrancePage />} />
        <Route path="/fifa-cup"       element={<FifaCupPage />} />

        {/* ── Domestic Super Cups ── */}
        <Route path="/community-shield"      element={<CommunityShieldPage />} />
        <Route path="/supercopa-de-espana"   element={<SupercopaPage />} />
        <Route path="/supercoppa-italiana"   element={<SupercoppaItalianaPage />} />
        <Route path="/dfl-supercup"          element={<DFLSupercupPage />} />
        <Route path="/trophee-des-champions" element={<TropheeDesChampionsPage />} />
        <Route path="/fifa-super-cup" element={<FifaSuperCupPage />} />

        {/* ── European / Global ── */}
        <Route path="/champions-league" element={<ChampionsLeaguePage />} />
        <Route path="/europa-league"    element={<EuropaLeaguePage />} />
        <Route path="/conference-league" element={<ConferenceLeaguePage />} />
        <Route path="/club-world-cup"   element={<ClubWorldCupPage />} />
        <Route path="/super-cup"        element={<SuperCupPage />} />
        <Route path="/fifa-intercontinental-cup" element={<FifaIntercontinentalCupPage />} />

        {/* ── Other Pages ── */}
        <Route path="/create-account"    element={<CreateAccountPage />} />
        <Route path="/transfer-market"   element={<TransferMarketPage />} />
        <Route path="/investors"         element={<InvestorsPage />} />
        <Route path="/investors/:id"     element={<InvestorDetailPage />} />
        <Route path="/team-management"   element={<TeamManagementPage />} />
        <Route path="/calendar"          element={<CalendarPage />} />
        <Route path="/manager-rankings"  element={<ManagerRankingsPage />} />
        <Route path="/terms"             element={<TermsOfServicePage />} />
        <Route path="/privacy"           element={<PrivacyPolicyPage />} />
        <Route path="/admin-calendar"    element={<AdminCalendarPage />} />
        <Route path="/manager-profile"   element={<ManagerProfilePage />} />
        <Route path="/admin-profile"     element={<AdminProfilePage />} />
        <Route path="/rivals-squads"     element={<RivalsSquadPage />} />
        <Route path="/squad"             element={<SquadPage />} />
        <Route path="/settings"          element={<SettingsPage />} />
        <Route path="/rules-tutorials"   element={<RulesAndTutorialsPage />} />
        <Route path="/eawards"           element={<EAwardsPage />} />
        <Route path="/admin/ai-agent"    element={<AIAgentPage />} />
        <Route path="/admin/broadcasting-revenue" element={<TeamAdminPage />} />
        <Route path="/admin/sponsors" element={<SponsorsAdminPage />} />
      </Routes>
      )}
      <BottomNavBar />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AdminProvider>
          <MaintenanceProvider>
            <AIAgentPanelProvider>
              <MusicProvider>
                <BrowserRouter>
                  <AppInner />
                </BrowserRouter>
              </MusicProvider>
            </AIAgentPanelProvider>
          </MaintenanceProvider>
        </AdminProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
