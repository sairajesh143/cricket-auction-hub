export type PlayerRole = "Batsman" | "Bowler" | "All-Rounder" | "Wicketkeeper";

export interface Player {
  id: string;
  name: string;
  role: PlayerRole;
  country: string;
  isOverseas: boolean;
  priceCr: number;
  addedAt: number;
}

export interface Team {
  id: string;
  name: string;
  ownerName: string;
  username: string;
  password: string;
  totalPurse: number;
  remainingPurse: number;
  players: Player[];
}

export interface TradeOffer {
  id: string;
  fromTeamId: string;
  fromTeamName: string;
  toTeamId: string;
  toTeamName: string;
  offerPlayerIds: string[];
  offerCashCr: number;
  requestPlayerIds: string[];
  status: "pending" | "accepted" | "rejected";
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  senderTeamId: string;
  senderTeamName: string;
  receiverTeamId: string;
  text: string;
  timestamp: number;
}

export interface Playing11Submission {
  teamId: string;
  teamName: string;
  orderedPlayerIds: string[];
  captainId: string;
  viceCaptainId: string;
  wicketkeeperId: string;
  submittedAt: number;
}

export interface AuctionSettings {
  auctionLink: string;
  tradeStartIso: string;
  tradeEndIso: string;
  playing11Requested: boolean;
  winnerTeamId: string;
  winnerTeamName: string;
}
