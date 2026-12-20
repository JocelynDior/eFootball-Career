import SuperCupTemplate from "../components/SuperCupTemplate";

// Same layout as Community Shield: the winners of FIFA League and FIFA Cup face off.
const FIFA_SUPER_CUP = {
  league: "fifasupercup",
  name: "FIFA Super Cup",
  emoji: "🛡️",
  left:  { img: "/images/leagues/fifa-league.png", label: "FIFA League" },
  right: { img: "/images/leagues/fifa-cup.png",    label: "FIFA Cup" },
};

export default function FifaSuperCupPage() {
  const cfg = FIFA_SUPER_CUP;
  return <SuperCupTemplate league={cfg.league} name={cfg.name} emoji={cfg.emoji} left={cfg.left} right={cfg.right} />;
}
