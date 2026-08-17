import type { Source } from "./index.js";

// An offline source so the loop runs end-to-end with zero credentials. Swap this for real
// scrapers (Devpost, Unstop, web search) when you're ready — the rest of the loop won't change.
export const sampleSource: Source = async () => [
  {
    title: "ETHGlobal Online Hackathon — $50k prizes",
    url: "https://example.com/ethglobal-online",
    source: "sample",
    summary:
      "Online global hackathon, 3 weeks out. Tracks include AI agents, infra, and consumer crypto. Beginner-friendly, ships real.",
    meta: { deadline_days: 21, prize_usd: 50000, location: "online", effort: "weekend" },
  },
  {
    title: "Filecoin Dev Grant — up to $20k",
    url: "https://example.com/filecoin-grant",
    source: "sample",
    summary:
      "Open grant for builders shipping on Filecoin/IPFS. Rolling deadline. Needs a short proposal + a working demo.",
    meta: { deadline_days: 45, prize_usd: 20000, location: "remote", effort: "weeks" },
  },
  {
    title: "Buildspace s5 — build + ship in public",
    url: "https://example.com/buildspace-s5",
    source: "sample",
    summary:
      "6-week cohort for shipping a project publicly. Great for cred and network. Free. Closes in 5 days.",
    meta: { deadline_days: 5, prize_usd: 0, location: "online", effort: "weeks" },
  },
  {
    title: "Random NFT airdrop quest",
    url: "https://example.com/nft-airdrop",
    source: "sample",
    summary: "Low-signal airdrop farming task. High noise, unclear payoff, sketchy.",
    meta: { deadline_days: 2, prize_usd: 0, location: "online", effort: "minutes" },
  },
];
