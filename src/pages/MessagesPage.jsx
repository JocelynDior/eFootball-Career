import { useState } from "react";
import Navbar from "../components/Navbar";
import TabBar from "../components/TabBar";
import ManagersTab from "../components/messages/ManagersTab";
import AssistantTab from "../components/messages/AssistantTab";
import MeetingsTab from "../components/messages/MeetingsTab";

const TABS = [
  { id: "managers", label: "MANAGERS" },
  { id: "assistant", label: "ASSISTANT" },
  { id: "meetings", label: "MEETINGS" },
];

export default function MessagesPage() {
  const [tab, setTab] = useState("managers");

  return (
    <div style={{ minHeight: "100vh", background: "#000020", color: "#fff" }}>
      <Navbar />

      {/* paddingBottom 260px: the bottom navbar is 128px tall, nothing may hide under it */}
      <div style={{ maxWidth: "900px", margin: "0 auto", padding: "40px 24px 260px" }}>
        <div style={{ marginBottom: "28px" }}>
          <h1 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: "3rem", letterSpacing: "3px", color: "#fff", margin: 0 }}>
            💬 MESSAGES
          </h1>
          <p style={{ color: "rgba(255,255,255,0.4)", marginTop: "8px", fontSize: "1rem" }}>
            Chat with managers, ask the assistant, or set up a meeting.
          </p>
        </div>

        <TabBar tabs={TABS} activeTab={tab} onTabChange={setTab} />

        {tab === "managers" && <ManagersTab />}
        {tab === "assistant" && <AssistantTab />}
        {tab === "meetings" && <MeetingsTab />}
      </div>
    </div>
  );
}
