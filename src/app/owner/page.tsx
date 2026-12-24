"use client";
/* eslint-disable react-hooks/purity */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Oswald } from "next/font/google";
import {
  collection,
  doc,
  onSnapshot,
  setDoc,
  addDoc,
  updateDoc,
  orderBy,
  query,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  Team,
  Player,
  PlayerRole,
  AuctionSettings,
  Playing11Submission,
} from "@/types/auction";

const oswald = Oswald({
  subsets: ["latin"],
  weight: ["600", "700"],
});

type OwnerTab = "squad" | "teams" | "trading" | "playing11" | "unsold";
type AuctionType = "super_mega" | "mini" | "mega";
type PhaseSubmissionStatus = "submitted" | "confirmed";
type TradeMode =
  | "player_to_player"
  | "player_to_multi_players"
  | "player_and_money_to_player"
  | "player_and_money_to_multi_players"
  | "player_to_multi_players_and_money";

type TradeStatus = "pending" | "accepted" | "rejected" | "countered";

type TeamWithBrand = Team & {
  shortName?: string;
  logoUrl?: string;
  auctionSubmittedMode?: AuctionType | null;
  auctionSubmittedAt?: number;
};

type ExtendedSettings = AuctionSettings & {
  auctionType?: AuctionType;
  auctionPhaseActive?: boolean;
  auctionPhaseStopped?: boolean;
  auctionPhaseStartIso?: string;
  auctionPhaseEndIso?: string;
  auctionPhaseAnnouncedAt?: number;
  allowedTradeTeamIds?: string[];
  tradeFrozen?: boolean;
  tradeConfirmed?: boolean;
  p11StartIso?: string;
  p11EndIso?: string;
  p11Confirmed?: boolean;
  p11Frozen?: boolean;
  unsoldWindowOpen?: boolean;
  unsoldWindowUpdatedAt?: number;
};

interface UnsoldPlayerRecord {
  id: string;
  name: string;
  role: PlayerRole;
  country: string;
  isOverseas: boolean;
  basePriceCr: number;
  status: "unsold" | "sold";
  createdAt: number;
  soldToTeamId?: string;
  soldToTeamName?: string;
  soldToTeamShortName?: string;
  soldPriceCr?: number;
  soldAt?: number;
}

interface UnsoldBidRequest {
  id: string;
  playerId: string;
  playerName: string;
  teamId: string;
  teamName: string;
  teamShortName?: string;
  bidAmountCr: number;
  status?: "pending" | "won" | "lost" | "rejected";
  createdAt: number;
  updatedAt?: number;
}

interface UnsoldTiebreakerBid {
  teamId: string;
  teamName: string;
  teamShortName?: string;
  amountCr: number;
  updatedAt: number;
}

interface UnsoldTiebreaker {
  playerId: string;
  playerName: string;
  role: PlayerRole;
  country: string;
  isOverseas: boolean;
  basePriceCr: number;
  tiedAmountCr: number;
  contenderTeamIds: string[];
  contenderTeams: {
    teamId: string;
    teamName: string;
    teamShortName?: string;
  }[];
  round: number;
  status: "active" | "resolved";
  startedAt: number;
  endsAt: number;
  bids: Record<string, UnsoldTiebreakerBid>;
  winnerTeamId?: string;
  winnerTeamName?: string;
  winningAmountCr?: number;
  resolvedAt?: number;
}

interface AuctionSubmissionRecord {
  teamId: string;
  teamName: string;
  teamShortName?: string;
  ownerName?: string;
  mode: "mini" | "mega";
  status: PhaseSubmissionStatus;
  selectedIds: string[];
  retainedPlayers: Player[];
  releasedPlayers: Player[];
  refundedCr: number;
  remainingPurseAfter: number;
  purseSettled?: boolean;
  submittedAt: number;
  confirmedAt?: number;
}

type EnrichedOrderedPlayer = {
  id: string;
  name: string;
  role: string;
  country?: string;
  isOverseas?: boolean;
  priceCr?: number;
};

type ExtendedPlaying11Submission = Playing11Submission & {
  teamShortName?: string;
  ownerName?: string;
  orderedPlayers?: EnrichedOrderedPlayer[];
  captainName?: string;
  viceCaptainName?: string;
  wicketkeeperName?: string;
  overseasCount?: number;
  updatedAt?: number;
};

interface NoticeItem {
  id: string;
  kind?: "sold_player" | "winner_champion" | "standard";
  category: string;
  title: string;
  message: string;
  scheduleText: string;
  linkUrl: string;
  imageUrl?: string;
  createdAt: number;
  playerName?: string;
  playerRole?: string;
  playerCountry?: string;
  isOverseas?: boolean;
  soldPriceCr?: number;
  squadNumber?: number;
  squadCount?: number;
  squadLimit?: number;
  overseasCount?: number;
  overseasLimit?: number;
  teamId?: string;
  teamName?: string;
  teamShortName?: string;
  teamLogoUrl?: string;
  remainingPurseCr?: number;
}

interface TradeOfferPayload {
  mode: TradeMode;
  fromPlayerIds: string[];
  fromPlayerNames: string[];
  fromCashCr: number;
  toPlayerIds: string[];
  toPlayerNames: string[];
  toCashCr: number;
  message: string;
}

interface TradeProposal extends TradeOfferPayload {
  id: string;
  fromTeamId: string;
  fromTeamName: string;
  fromTeamShort?: string;
  toTeamId: string;
  toTeamName: string;
  toTeamShort?: string;
  status: TradeStatus;
  createdAt: number;
  updatedAt: number;
  historyCount: number;
}

const DEFAULT_SETTINGS: ExtendedSettings = {
  auctionType: "super_mega",
  auctionPhaseActive: false,
  auctionPhaseStopped: false,
  auctionPhaseStartIso: "",
  auctionPhaseEndIso: "",
  auctionPhaseAnnouncedAt: 0,
  auctionLink: "",
  tradeStartIso: "",
  tradeEndIso: "",
  playing11Requested: false,
  winnerTeamId: "",
  winnerTeamName: "",
  allowedTradeTeamIds: [],
  tradeFrozen: false,
  tradeConfirmed: false,
  p11StartIso: "",
  p11EndIso: "",
  p11Confirmed: false,
  p11Frozen: false,
  unsoldWindowOpen: false,
  unsoldWindowUpdatedAt: 0,
};

const ROLE_LIST: PlayerRole[] = [
  "Batsman",
  "Bowler",
  "All-Rounder",
  "Wicketkeeper",
];

const TRADE_MODES: TradeMode[] = [
  "player_to_player",
  "player_to_multi_players",
  "player_and_money_to_player",
  "player_and_money_to_multi_players",
  "player_to_multi_players_and_money",
];

const TRADE_MODE_META: Record<
  TradeMode,
  { code: string; label: string; formula: string }
> = {
  player_to_player: { code: "01", label: "Player ↔ Player", formula: "1P ↔ 1P" },
  player_to_multi_players: {
    code: "02",
    label: "Player ↔ Multi Players",
    formula: "1P ↔ NP",
  },
  player_and_money_to_player: {
    code: "03",
    label: "Player + Cr ↔ Player",
    formula: "1P+Cr ↔ 1P",
  },
  player_and_money_to_multi_players: {
    code: "04",
    label: "Player + Cr ↔ Multi Players",
    formula: "1P+Cr ↔ NP",
  },
  player_to_multi_players_and_money: {
    code: "05",
    label: "Player ↔ Multi Players + Cr",
    formula: "1P ↔ NP+Cr",
  },
};

const MAX_PURSE_CAP_CR = 200;
const NOTICE_ROTATE_MS = 10000;

const getTeamPurseCap = (team?: TeamWithBrand) =>
  team && typeof team.totalPurse === "number" && team.totalPurse > 0
    ? team.totalPurse
    : MAX_PURSE_CAP_CR;

const sumPlayersPriceCr = (list: Player[]) =>
  +list.reduce((sum, p) => sum + (Number(p.priceCr) || 0), 0).toFixed(2);

const formatDateTime = (iso: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
};

const formatCountdown = (ms: number) => {
  const safeMs = Math.max(0, ms);
  const totalSeconds = Math.floor(safeMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return {
    days: String(days).padStart(2, "0"),
    hours: String(hours).padStart(2, "0"),
    minutes: String(minutes).padStart(2, "0"),
    seconds: String(seconds).padStart(2, "0"),
  };
};

const getTeamInitials = (name: string, shortName?: string) => {
  if (shortName && shortName.trim()) {
    return shortName.trim().toUpperCase().slice(0, 4);
  }
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return parts
      .map((p) => p[0])
      .join("")
      .toUpperCase()
      .slice(0, 4);
  }
  return name.trim().toUpperCase().slice(0, 3) || "TM";
};

function renderTabIcon(id: OwnerTab) {
  if (id === "squad") {
    return (
      <svg
        className="w-4 h-4"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    );
  }
  if (id === "teams") {
    return (
      <svg
        className="w-4 h-4"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <path d="M9 22V12h6v10" />
      </svg>
    );
  }
  if (id === "trading") {
    return (
      <svg
        className="w-4 h-4"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m16 3 4 4-4 4" />
        <path d="M20 7H4" />
        <path d="m8 21-4-4 4-4" />
        <path d="M4 17h16" />
      </svg>
    );
  }
  if (id === "unsold") {
    return (
      <svg
        className="w-4 h-4"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 2v20" />
        <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
      </svg>
    );
  }
  return (
    <svg
      className="w-4 h-4"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 11l3 3L22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </svg>
  );
}

export default function OwnerPage() {
  const router = useRouter();
  const [tab, setTab] = useState<OwnerTab>("squad");
  const [myTeamId, setMyTeamId] = useState<string>("");
  const [teams, setTeams] = useState<TeamWithBrand[]>([]);
  const [allPlaying11, setAllPlaying11] = useState<
    Record<string, ExtendedPlaying11Submission>
  >({});
  const [inspectTeamId, setInspectTeamId] = useState<string>("");
  const [inspectRoleFilter, setInspectRoleFilter] = useState<
    PlayerRole | "ALL"
  >("ALL");

  const [settings, setSettings] = useState<ExtendedSettings>(DEFAULT_SETTINGS);
  const [notices, setNotices] = useState<NoticeItem[]>([]);
  const [trades, setTrades] = useState<TradeProposal[]>([]);
  const [roleFilter, setRoleFilter] = useState<PlayerRole | "ALL">("ALL");
  const [p11RoleFilter, setP11RoleFilter] = useState<PlayerRole | "ALL">("ALL");

  const [unsoldPlayers, setUnsoldPlayers] = useState<UnsoldPlayerRecord[]>([]);
  const [unsoldRequests, setUnsoldRequests] = useState<UnsoldBidRequest[]>([]);
  const [unsoldTiebreakers, setUnsoldTiebreakers] = useState<UnsoldTiebreaker[]>(
    []
  );
  const [unsoldBidInputs, setUnsoldBidInputs] = useState<
    Record<string, string>
  >({});
  const [tieBidInputs, setTieBidInputs] = useState<Record<string, string>>({});
  const [unsoldFilter, setUnsoldFilter] = useState<"ALL" | "unsold" | "sold">(
    "ALL"
  );
  const [submittingUnsoldId, setSubmittingUnsoldId] = useState<string | null>(
    null
  );
  const [submittingTieId, setSubmittingTieId] = useState<string | null>(null);
  const seenTieRoundRef = useRef<string>("");

  const [myPhaseSubmission, setMyPhaseSubmission] =
    useState<AuctionSubmissionRecord | null>(null);
  const [phaseIds, setPhaseIds] = useState<string[]>([]);
  const [isEditingPhase, setIsEditingPhase] = useState(false);

  const [activeNoticeIdx, setActiveNoticeIdx] = useState(0);
  const [noticeRollPct, setNoticeRollPct] = useState(0);
  const [noticeStepSec, setNoticeStepSec] = useState(1);
  const [lightboxNotice, setLightboxNotice] = useState<NoticeItem | null>(null);
  const noticeCountRef = useRef(0);
  const noticeStartMsRef = useRef<number>(0);
  const pausedElapsedMsRef = useRef<number>(0);

  const [tradeMode, setTradeMode] = useState<TradeMode>("player_to_player");
  const [partnerTeamId, setPartnerTeamId] = useState("");
  const [myPlayerId, setMyPlayerId] = useState("");
  const [myCashCr, setMyCashCr] = useState("");
  const [theirPlayerIds, setTheirPlayerIds] = useState<string[]>([]);
  const [theirCashCr, setTheirCashCr] = useState("");
  const [tradeMessage, setTradeMessage] = useState("");
  const [tradeFilterView, setTradeFilterView] = useState<"incoming" | "sent">(
    "incoming"
  );

  const [counteringTradeId, setCounteringTradeId] = useState<string | null>(
    null
  );
  const [counterMode, setCounterMode] = useState<TradeMode>("player_to_player");
  const [counterMyPlayerId, setCounterMyPlayerId] = useState("");
  const [counterMyCashCr, setCounterMyCashCr] = useState("");
  const [counterTheirPlayerIds, setCounterTheirPlayerIds] = useState<string[]>(
    []
  );
  const [counterTheirCashCr, setCounterTheirCashCr] = useState("");
  const [counterMessage, setCounterMessage] = useState("");

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [captainId, setCaptainId] = useState("");
  const [viceCaptainId, setViceCaptainId] = useState("");
  const [wicketkeeperId, setWicketkeeperId] = useState("");
  const [savedSubmission, setSavedSubmission] =
    useState<Playing11Submission | null>(null);

  const [statusMsg, setStatusMsg] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [nowTs, setNowTs] = useState<number | null>(null);

  useEffect(() => {
    const initialNow = Date.now();
    noticeStartMsRef.current = initialNow;
    const clockTimer = setInterval(() => setNowTs(Date.now()), 1000);

    const role = sessionStorage.getItem("role");
    const storedTeamId = sessionStorage.getItem("teamId") || "";

    if (!storedTeamId || role === "admin") {
      clearInterval(clockTimer);
      router.push("/");
      return;
    }

    const initTimer = setTimeout(() => {
      setNowTs(initialNow);
      setMyTeamId(storedTeamId);
    }, 0);

    const handleSnapshotErr =
      (label: string, onFallback?: () => void) =>
      (err: { code?: string }) => {
        onFallback?.();
        if (err?.code === "permission-denied") {
          setStatusMsg(
            `Firestore permission denied for ${label}. Publish the updated security rules in Firebase Console.`
          );
        }
      };

    const unsubTeams = onSnapshot(
      collection(db, "teams"),
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data() as Partial<TeamWithBrand>;
          return {
            id: d.id,
            name: data.name ?? "",
            shortName: data.shortName ?? "",
            logoUrl: data.logoUrl ?? "",
            ownerName: data.ownerName ?? "",
            username: data.username ?? "",
            password: data.password ?? "",
            totalPurse: data.totalPurse ?? MAX_PURSE_CAP_CR,
            remainingPurse: data.remainingPurse ?? MAX_PURSE_CAP_CR,
            auctionSubmittedMode: data.auctionSubmittedMode ?? null,
            auctionSubmittedAt: data.auctionSubmittedAt ?? 0,
            players: Array.isArray(data.players) ? data.players : [],
          } as TeamWithBrand;
        });
        setTeams(list);
        const others = list.filter((t) => t.id !== storedTeamId);
        setInspectTeamId((prev) =>
          others.some((t) => t.id === prev) ? prev : others[0]?.id ?? ""
        );
      },
      handleSnapshotErr("teams")
    );

    const unsubAllP11 = onSnapshot(
      collection(db, "playing11"),
      (snap) => {
        const map: Record<string, ExtendedPlaying11Submission> = {};
        snap.docs.forEach((d) => {
          map[d.id] = {
            teamId: d.id,
            ...(d.data() as Partial<ExtendedPlaying11Submission>),
          } as ExtendedPlaying11Submission;
        });
        setAllPlaying11(map);
      },
      handleSnapshotErr("playing11")
    );

    const unsubSettings = onSnapshot(
      doc(db, "settings", "global"),
      (snap) => {
        if (snap.exists()) {
          setSettings({
            ...DEFAULT_SETTINGS,
            ...(snap.data() as ExtendedSettings),
          });
        }
      },
      handleSnapshotErr("settings")
    );

    const unsubUnsoldPlayers = onSnapshot(
      query(collection(db, "unsoldPlayers"), orderBy("createdAt", "desc")),
      (snap) => {
        setUnsoldPlayers(
          snap.docs.map(
            (d) => ({ id: d.id, ...d.data() } as UnsoldPlayerRecord)
          )
        );
      },
      handleSnapshotErr("unsoldPlayers")
    );

    const unsubUnsoldRequests = onSnapshot(
      query(collection(db, "unsoldRequests"), orderBy("bidAmountCr", "desc")),
      (snap) => {
        setUnsoldRequests(
          snap.docs.map(
            (d) => ({ id: d.id, ...d.data() } as UnsoldBidRequest)
          )
        );
      },
      handleSnapshotErr("unsoldRequests")
    );

    const unsubTiebreakers = onSnapshot(
      collection(db, "unsoldTiebreakers"),
      (snap) => {
        const rows = snap.docs.map((d) => {
          const data = d.data() as Partial<UnsoldTiebreaker>;
          return {
            playerId: data.playerId ?? d.id,
            playerName: data.playerName ?? "",
            role: data.role ?? "Batsman",
            country: data.country ?? "India",
            isOverseas: Boolean(data.isOverseas),
            basePriceCr: Number(data.basePriceCr ?? 0),
            tiedAmountCr: Number(data.tiedAmountCr ?? 0),
            contenderTeamIds: Array.isArray(data.contenderTeamIds)
              ? data.contenderTeamIds
              : [],
            contenderTeams: Array.isArray(data.contenderTeams)
              ? data.contenderTeams
              : [],
            round: Number(data.round ?? 1),
            status: data.status ?? "active",
            startedAt: Number(data.startedAt ?? 0),
            endsAt: Number(data.endsAt ?? 0),
            bids:
              data.bids && typeof data.bids === "object" ? data.bids : {},
            winnerTeamId: data.winnerTeamId,
            winnerTeamName: data.winnerTeamName,
            winningAmountCr: data.winningAmountCr,
            resolvedAt: data.resolvedAt,
          } as UnsoldTiebreaker;
        });
        rows.sort((a, b) => b.startedAt - a.startedAt);
        setUnsoldTiebreakers(rows);
      },
      handleSnapshotErr("unsoldTiebreakers", () => setUnsoldTiebreakers([]))
    );

    const unsubPhase = onSnapshot(
      doc(db, "auctionSubmissions", storedTeamId),
      (snap) => {
        if (snap.exists()) {
          const rec = snap.data() as AuctionSubmissionRecord;
          setMyPhaseSubmission(rec);
          setPhaseIds(rec.selectedIds || []);
        } else {
          setMyPhaseSubmission(null);
          setPhaseIds([]);
          setIsEditingPhase(false);
        }
      },
      handleSnapshotErr("auctionSubmissions")
    );

    const unsubP11 = onSnapshot(
      doc(db, "playing11", storedTeamId),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Playing11Submission;
          setSavedSubmission(data);
          setSelectedIds(data.orderedPlayerIds || []);
          setCaptainId(data.captainId || "");
          setViceCaptainId(data.viceCaptainId || "");
          setWicketkeeperId(data.wicketkeeperId || "");
        } else {
          setSavedSubmission(null);
        }
      },
      handleSnapshotErr("playing11")
    );

    const unsubNotices = onSnapshot(
      query(collection(db, "notices"), orderBy("createdAt", "desc")),
      (snap) => {
        setNotices(
          snap.docs.map((d) => ({ id: d.id, ...d.data() } as NoticeItem))
        );
      },
      handleSnapshotErr("notices")
    );

    const unsubTrades = onSnapshot(
      query(collection(db, "trades"), orderBy("updatedAt", "desc")),
      (snap) => {
        setTrades(
          snap.docs.map((d) => ({ id: d.id, ...d.data() } as TradeProposal))
        );
      },
      handleSnapshotErr("trades")
    );

    return () => {
      clearTimeout(initTimer);
      clearInterval(clockTimer);
      unsubTeams();
      unsubAllP11();
      unsubSettings();
      unsubUnsoldPlayers();
      unsubUnsoldRequests();
      unsubTiebreakers();
      unsubPhase();
      unsubP11();
      unsubNotices();
      unsubTrades();
    };
  }, [router]);

  const myActiveTiebreakers = useMemo(
    () =>
      unsoldTiebreakers.filter(
        (tb) => tb.status === "active" && tb.contenderTeamIds.includes(myTeamId)
      ),
    [unsoldTiebreakers, myTeamId]
  );

  useEffect(() => {
    if (myActiveTiebreakers.length === 0) return;
    const latest = myActiveTiebreakers[0];
    const key = `${latest.playerId}:${latest.round}:${latest.startedAt}`;
    if (seenTieRoundRef.current !== key) {
      seenTieRoundRef.current = key;
      setTab("unsold");
    }
  }, [myActiveTiebreakers]);

  const winnerTeam = useMemo(() => {
    if (!settings.winnerTeamName && !settings.winnerTeamId) return null;
    return (
      teams.find(
        (t) =>
          (settings.winnerTeamId && t.id === settings.winnerTeamId) ||
          (settings.winnerTeamName && t.name === settings.winnerTeamName)
      ) ?? null
    );
  }, [teams, settings.winnerTeamId, settings.winnerTeamName]);

  const winnerP11 = useMemo(() => {
    if (!winnerTeam) return null;
    return allPlaying11[winnerTeam.id] ?? null;
  }, [winnerTeam, allPlaying11]);

  const winnerP11Roster: EnrichedOrderedPlayer[] = useMemo(() => {
    if (!winnerP11 || !winnerTeam) return [];
    if (winnerP11.orderedPlayers && winnerP11.orderedPlayers.length > 0) {
      return winnerP11.orderedPlayers;
    }
    return (winnerP11.orderedPlayerIds || []).map((pid) => {
      const matched = winnerTeam.players.find((pl) => pl.id === pid);
      return (
        matched ?? {
          id: pid,
          name: `Player (${pid})`,
          role: "Squad Player",
          isOverseas: false,
          priceCr: 0,
        }
      );
    });
  }, [winnerP11, winnerTeam]);

  const displayNotices: NoticeItem[] = useMemo(() => {
    const filtered = notices.filter(
      (n) => n.id !== "winner_champion_notice" && n.kind !== "winner_champion"
    );
    if (!settings.winnerTeamName) return filtered;

    const championNotice: NoticeItem = {
      id: "winner_champion_notice",
      kind: "winner_champion",
      category: "Champion",
      title: settings.winnerTeamName,
      message: `Official Champion Announced: ${settings.winnerTeamName}`,
      scheduleText: "",
      linkUrl: "",
      createdAt: settings.auctionPhaseAnnouncedAt || 0,
      teamId: winnerTeam?.id || settings.winnerTeamId || "",
      teamName: winnerTeam?.name || settings.winnerTeamName,
      teamShortName: winnerTeam?.shortName || "",
      teamLogoUrl: winnerTeam?.logoUrl || "",
      remainingPurseCr: winnerTeam?.remainingPurse,
    };

    return [championNotice, ...filtered];
  }, [
    notices,
    settings.winnerTeamName,
    settings.winnerTeamId,
    settings.auctionPhaseAnnouncedAt,
    winnerTeam,
  ]);

  const safeActiveNoticeIdx =
    displayNotices.length === 0
      ? 0
      : activeNoticeIdx >= displayNotices.length
      ? 0
      : activeNoticeIdx;

  useEffect(() => {
    noticeCountRef.current = displayNotices.length;
    if (displayNotices.length <= 1) {
      pausedElapsedMsRef.current = 0;
      return;
    }

    if (lightboxNotice) {
      pausedElapsedMsRef.current = Math.min(
        NOTICE_ROTATE_MS,
        Date.now() - noticeStartMsRef.current
      );
      return;
    }

    if (noticeStartMsRef.current === 0) {
      noticeStartMsRef.current = Date.now() - pausedElapsedMsRef.current;
    }

    const tick = () => {
      const now = Date.now();
      const elapsed = now - noticeStartMsRef.current;
      if (elapsed >= NOTICE_ROTATE_MS) {
        pausedElapsedMsRef.current = 0;
        noticeStartMsRef.current = now;
        setNoticeRollPct(100);
        setNoticeStepSec(10);
        const total = noticeCountRef.current;
        if (total > 1) {
          setActiveNoticeIdx((prev) => (prev + 1) % total);
        }
        return;
      }
      const pct = Math.max(0, Math.min(100, (elapsed / NOTICE_ROTATE_MS) * 100));
      const sec = Math.max(1, Math.min(10, Math.floor(elapsed / 1000) + 1));
      setNoticeRollPct(pct);
      setNoticeStepSec(sec);
    };

    const interval = setInterval(tick, 50);
    return () => clearInterval(interval);
  }, [displayNotices.length, safeActiveNoticeIdx, lightboxNotice]);

  const goToNotice = (index: number) => {
    if (displayNotices.length === 0) return;
    const normalized =
      ((index % displayNotices.length) + displayNotices.length) %
      displayNotices.length;
    pausedElapsedMsRef.current = 0;
    noticeStartMsRef.current = Date.now();
    setNoticeRollPct(0);
    setNoticeStepSec(1);
    setActiveNoticeIdx(normalized);
  };

  const myTeam = teams.find((t) => t.id === myTeamId);
  const otherTeams = teams.filter((t) => t.id !== myTeamId);
  const inspectedTeam =
    otherTeams.find((t) => t.id === inspectTeamId) ?? otherTeams[0] ?? null;
  const inspectedPlayers = inspectedTeam
    ? inspectRoleFilter === "ALL"
      ? inspectedTeam.players
      : inspectedTeam.players.filter((p) => p.role === inspectRoleFilter)
    : [];
  const inspectedSpentCr = inspectedTeam
    ? sumPlayersPriceCr(inspectedTeam.players)
    : 0;
  const inspectedOverseasCount = inspectedTeam
    ? inspectedTeam.players.filter((p) => p.isOverseas).length
    : 0;
  const inspectedP11 = inspectedTeam
    ? allPlaying11[inspectedTeam.id] ?? null
    : null;
  const inspectedP11Roster: EnrichedOrderedPlayer[] = inspectedP11
    ? inspectedP11.orderedPlayers && inspectedP11.orderedPlayers.length > 0
      ? inspectedP11.orderedPlayers
      : (inspectedP11.orderedPlayerIds || []).map((pid) => {
          const matched = inspectedTeam?.players.find((pl) => pl.id === pid);
          return (
            matched ?? {
              id: pid,
              name: `Player (${pid})`,
              role: "Squad Player",
              isOverseas: false,
              priceCr: 0,
            }
          );
        })
    : [];

  const isUnsoldWindowOpen = Boolean(settings.unsoldWindowOpen);
  const unsoldOpenCount = unsoldPlayers.filter(
    (p) => p.status === "unsold"
  ).length;
  const unsoldSoldCount = unsoldPlayers.filter(
    (p) => p.status === "sold"
  ).length;
  const filteredUnsoldPlayers =
    unsoldFilter === "ALL"
      ? unsoldPlayers
      : unsoldPlayers.filter((p) => p.status === unsoldFilter);

  const sendUnsoldBidRequest = async (player: UnsoldPlayerRecord) => {
    setStatusMsg("");
    if (!myTeam) {
      setStatusMsg("Team data is still loading.");
      return;
    }
    if (!isUnsoldWindowOpen) {
      setStatusMsg("Unsold Players request window is currently closed.");
      return;
    }
    if (player.status === "sold") {
      setStatusMsg(`${player.name} has already been awarded.`);
      return;
    }

    const rawValue =
      unsoldBidInputs[player.id] ??
      String(
        unsoldRequests.find(
          (r) => r.playerId === player.id && r.teamId === myTeam.id
        )?.bidAmountCr ?? player.basePriceCr
      );
    const amount = parseFloat(rawValue);

    if (isNaN(amount) || amount < player.basePriceCr) {
      setStatusMsg(
        `Bid must be at least ${player.basePriceCr} Cr (Base Price) for ${player.name}.`
      );
      return;
    }
    if (amount > myTeam.remainingPurse) {
      setStatusMsg(
        `Insufficient purse. ${myTeam.name} only has ${myTeam.remainingPurse} Cr left.`
      );
      return;
    }
    if (myTeam.players.length >= 25) {
      setStatusMsg("Your squad is already full (25/25 players).");
      return;
    }
    const currentOs = myTeam.players.filter((pl) => pl.isOverseas).length;
    if (player.isOverseas && currentOs >= 8) {
      setStatusMsg("Your squad already has the maximum 8 overseas players.");
      return;
    }

    setSubmittingUnsoldId(player.id);
    try {
      const existingReq = unsoldRequests.find(
        (r) => r.playerId === player.id && r.teamId === myTeam.id
      );
      const now = Date.now();
      if (existingReq) {
        await updateDoc(doc(db, "unsoldRequests", existingReq.id), {
          bidAmountCr: +amount.toFixed(2),
          updatedAt: now,
          status: "pending",
        });
        setStatusMsg(
          `Updated your bid request for ${player.name} to ${+amount.toFixed(
            2
          )} Cr.`
        );
      } else {
        await addDoc(collection(db, "unsoldRequests"), {
          playerId: player.id,
          playerName: player.name,
          teamId: myTeam.id,
          teamName: myTeam.name,
          teamShortName: myTeam.shortName || "",
          bidAmountCr: +amount.toFixed(2),
          status: "pending",
          createdAt: now,
          updatedAt: now,
        });
        setStatusMsg(
          `Bid request sent for ${player.name} at ${+amount.toFixed(2)} Cr.`
        );
      }
    } finally {
      setSubmittingUnsoldId(null);
    }
  };

  const submitTiebreakerBid = async (tb: UnsoldTiebreaker) => {
    setStatusMsg("");
    if (!myTeam) {
      setStatusMsg("Team data is still loading.");
      return;
    }
    if (tb.status !== "active" || Date.now() > tb.endsAt) {
      setStatusMsg(
        "15-second tie-breaker timer has ended. Waiting for Admin confirmation."
      );
      return;
    }

    const existingBid = tb.bids?.[myTeam.id]?.amountCr;
    const rawValue =
      tieBidInputs[tb.playerId] ??
      (typeof existingBid === "number" ? String(existingBid) : "");
    const amount = parseFloat(rawValue);

    if (isNaN(amount) || amount < tb.basePriceCr) {
      setStatusMsg(
        `Enter a valid tie-breaker bid of at least ${tb.basePriceCr} Cr for ${tb.playerName}.`
      );
      return;
    }
    if (amount > myTeam.remainingPurse) {
      setStatusMsg(
        `Insufficient purse. ${myTeam.name} only has ${myTeam.remainingPurse} Cr left.`
      );
      return;
    }
    if (myTeam.players.length >= 25) {
      setStatusMsg("Your squad is already full (25/25 players).");
      return;
    }
    const currentOs = myTeam.players.filter((pl) => pl.isOverseas).length;
    if (tb.isOverseas && currentOs >= 8) {
      setStatusMsg("Your squad already has the maximum 8 overseas players.");
      return;
    }

    setSubmittingTieId(tb.playerId);
    try {
      const now = Date.now();
      await updateDoc(doc(db, "unsoldTiebreakers", tb.playerId), {
        [`bids.${myTeam.id}`]: {
          teamId: myTeam.id,
          teamName: myTeam.name,
          teamShortName: myTeam.shortName || "",
          amountCr: +amount.toFixed(2),
          updatedAt: now,
        },
      });
      setStatusMsg(
        `Round ${tb.round} tie-breaker bid of ${+amount.toFixed(2)} Cr submitted for ${tb.playerName}.`
      );
    } finally {
      setSubmittingTieId(null);
    }
  };

  const auctionType: AuctionType = settings.auctionType ?? "super_mega";
  const isMiniOrMega = auctionType === "mini" || auctionType === "mega";

  const phaseStartTs = settings.auctionPhaseStartIso
    ? new Date(settings.auctionPhaseStartIso).getTime()
    : 0;
  const phaseEndTs = settings.auctionPhaseEndIso
    ? new Date(settings.auctionPhaseEndIso).getTime()
    : 0;
  const hasPhaseWindow = Boolean(isMiniOrMega && phaseStartTs && phaseEndTs);
  const phaseUpcoming = Boolean(
    hasPhaseWindow &&
      settings.auctionPhaseActive &&
      !settings.auctionPhaseStopped &&
      nowTs !== null &&
      nowTs < phaseStartTs
  );
  const phaseExpired = Boolean(
    hasPhaseWindow && nowTs !== null && nowTs > phaseEndTs
  );
  const phaseWindowOpen = Boolean(
    hasPhaseWindow &&
      settings.auctionPhaseActive &&
      !settings.auctionPhaseStopped &&
      nowTs !== null &&
      nowTs >= phaseStartTs &&
      nowTs <= phaseEndTs
  );
  const phaseCountdown = formatCountdown(
    phaseUpcoming
      ? phaseStartTs - (nowTs ?? 0)
      : phaseWindowOpen
      ? phaseEndTs - (nowTs ?? 0)
      : 0
  );

  const hasSubmittedPhase =
    Boolean(myPhaseSubmission) && myPhaseSubmission?.mode === auctionType;
  const isPhaseConfirmed =
    hasSubmittedPhase && myPhaseSubmission?.status === "confirmed";
  const canEditPhase =
    phaseWindowOpen && hasSubmittedPhase && !isPhaseConfirmed;
  const canInteractPhase =
    phaseWindowOpen && (!hasSubmittedPhase || isEditingPhase);

  const showPhaseBox = Boolean(
    myTeam &&
      isMiniOrMega &&
      !settings.auctionPhaseStopped &&
      !phaseExpired &&
      !isPhaseConfirmed &&
      (settings.auctionPhaseActive || phaseUpcoming)
  );

  const phasePoolPlayers: Player[] = (() => {
    if (!myTeam) return [];
    const map = new Map<string, Player>();
    for (const p of myTeam.players) map.set(p.id, p);
    if (hasSubmittedPhase && myPhaseSubmission) {
      for (const p of myPhaseSubmission.releasedPlayers || []) map.set(p.id, p);
      for (const p of myPhaseSubmission.retainedPlayers || []) map.set(p.id, p);
    }
    return Array.from(map.values());
  })();

  const togglePhasePlayer = (playerId: string) => {
    if (!canInteractPhase) return;
    setStatusMsg("");
    setPhaseIds((prev) => {
      if (prev.includes(playerId)) return prev.filter((id) => id !== playerId);
      if (auctionType === "mega" && prev.length >= 6) {
        setStatusMsg("Mega Auction allows at most 6 retained players.");
        return prev;
      }
      return [...prev, playerId];
    });
  };

  const submitPhaseSelection = async () => {
    if (!myTeam || !phaseWindowOpen || !isMiniOrMega) return;
    if (auctionType === "mega" && phaseIds.length > 6) {
      setStatusMsg("Select at most 6 players to retain.");
      return;
    }

    const releasedPlayers =
      auctionType === "mini"
        ? phasePoolPlayers.filter((p) => phaseIds.includes(p.id))
        : phasePoolPlayers.filter((p) => !phaseIds.includes(p.id));
    const retainedPlayers =
      auctionType === "mini"
        ? phasePoolPlayers.filter((p) => !phaseIds.includes(p.id))
        : phasePoolPlayers.filter((p) => phaseIds.includes(p.id));

    const refundCr = sumPlayersPriceCr(releasedPlayers);
    const prevRefund = myPhaseSubmission?.purseSettled
      ? myPhaseSubmission.refundedCr
      : 0;
    const basePurseBeforePhase = +(myTeam.remainingPurse - prevRefund).toFixed(
      2
    );
    const nextPurseAfter = Math.min(
      getTeamPurseCap(myTeam),
      +(basePurseBeforePhase + refundCr).toFixed(2)
    );

    const now = Date.now();
    await setDoc(doc(db, "auctionSubmissions", myTeam.id), {
      teamId: myTeam.id,
      teamName: myTeam.name,
      teamShortName: myTeam.shortName ?? "",
      ownerName: myTeam.ownerName ?? "",
      mode: auctionType,
      status: "submitted" as PhaseSubmissionStatus,
      selectedIds: phaseIds,
      retainedPlayers,
      releasedPlayers,
      refundedCr: refundCr,
      remainingPurseAfter: nextPurseAfter,
      purseSettled: false,
      submittedAt: now,
    });

    setIsEditingPhase(false);
    setStatusMsg(
      "Submitted! You can Edit before the timer ends, or press Confirm & Lock."
    );
  };

  const confirmPhaseSelection = async () => {
    if (!myTeam || !myPhaseSubmission || !phaseWindowOpen) return;
    const now = Date.now();
    const settledPurse = myPhaseSubmission.purseSettled
      ? myTeam.remainingPurse
      : Math.min(
          getTeamPurseCap(myTeam),
          +(myTeam.remainingPurse + myPhaseSubmission.refundedCr).toFixed(2)
        );

    await updateDoc(doc(db, "teams", myTeam.id), {
      players: myPhaseSubmission.retainedPlayers,
      remainingPurse: settledPurse,
      retainedCount:
        auctionType === "mega"
          ? myPhaseSubmission.retainedPlayers.length
          : myTeam.players.length,
      auctionSubmittedMode: auctionType,
      auctionSubmittedAt: now,
    });

    await setDoc(
      doc(db, "auctionSubmissions", myTeam.id),
      {
        status: "confirmed" as PhaseSubmissionStatus,
        purseSettled: true,
        remainingPurseAfter: settledPurse,
        confirmedAt: now,
      },
      { merge: true }
    );

    setIsEditingPhase(false);
    setStatusMsg(
      `Confirmed & locked! Purse updated to ${settledPurse} Cr for ${myTeam.name}.`
    );
  };

  const previewRefundCr =
    auctionType === "mini"
      ? sumPlayersPriceCr(
          phasePoolPlayers.filter((p) => phaseIds.includes(p.id))
        )
      : sumPlayersPriceCr(
          phasePoolPlayers.filter((p) => !phaseIds.includes(p.id))
        );

  const spentCr = myTeam ? sumPlayersPriceCr(myTeam.players) : 0;
  const overseasCount = myTeam
    ? myTeam.players.filter((p) => p.isOverseas).length
    : 0;
  const indianCount = myTeam ? myTeam.players.length - overseasCount : 0;
  const topBuy =
    myTeam && myTeam.players.length > 0
      ? [...myTeam.players].sort((a, b) => b.priceCr - a.priceCr)[0]
      : null;

  const filteredPlayers = myTeam
    ? roleFilter === "ALL"
      ? myTeam.players
      : myTeam.players.filter((p) => p.role === roleFilter)
    : [];

  const p11PickerPlayers = myTeam
    ? p11RoleFilter === "ALL"
      ? myTeam.players
      : myTeam.players.filter((p) => p.role === p11RoleFilter)
    : [];

  const selectedXIPlayers = selectedIds
    .map((id) => myTeam?.players.find((p) => p.id === id))
    .filter((p): p is Player => Boolean(p));

  const xiOverseasCount = selectedXIPlayers.filter((p) => p.isOverseas).length;
  const xiIndianCount = selectedXIPlayers.length - xiOverseasCount;

  const allowedTradeIds = settings.allowedTradeTeamIds ?? [];
  const amIPermittedToTrade = allowedTradeIds.includes(myTeamId);
  const tradeStartTs = settings.tradeStartIso
    ? new Date(settings.tradeStartIso).getTime()
    : 0;
  const tradeEndTs = settings.tradeEndIso
    ? new Date(settings.tradeEndIso).getTime()
    : 0;
  const isTradeActive = Boolean(
    settings.tradeConfirmed && tradeStartTs && tradeEndTs
  );
  const tradeExpired = Boolean(
    isTradeActive && nowTs !== null && nowTs > tradeEndTs
  );
  const tradeUpcoming = Boolean(
    isTradeActive && nowTs !== null && nowTs < tradeStartTs
  );
  const tradeLive = Boolean(
    isTradeActive &&
      nowTs !== null &&
      nowTs >= tradeStartTs &&
      nowTs <= tradeEndTs &&
      !settings.tradeFrozen
  );

  const tradingStatus = !isTradeActive
    ? "Not Scheduled"
    : tradeExpired
    ? "Ended / Frozen"
    : settings.tradeFrozen
    ? "Frozen"
    : tradeUpcoming
    ? "Scheduled"
    : "Live Now";

  const tradeCountdown = formatCountdown(
    tradeUpcoming
      ? tradeStartTs - (nowTs ?? 0)
      : tradeLive
      ? tradeEndTs - (nowTs ?? 0)
      : 0
  );

  const tradePartners = teams.filter(
    (t) => t.id !== myTeamId && allowedTradeIds.includes(t.id)
  );
  const partnerTeam = tradePartners.find((t) => t.id === partnerTeamId);

  const incomingTrades = trades.filter((t) => t.toTeamId === myTeamId);
  const sentTrades = trades.filter((t) => t.fromTeamId === myTeamId);
  const pendingIncomingCount = incomingTrades.filter(
    (t) => t.status === "pending" || t.status === "countered"
  ).length;

  const modeNeedsMyCash =
    tradeMode === "player_and_money_to_player" ||
    tradeMode === "player_and_money_to_multi_players";
  const modeNeedsMultiTheir =
    tradeMode === "player_to_multi_players" ||
    tradeMode === "player_and_money_to_multi_players" ||
    tradeMode === "player_to_multi_players_and_money";
  const modeNeedsTheirCash = tradeMode === "player_to_multi_players_and_money";

  const counterNeedsMyCash =
    counterMode === "player_and_money_to_player" ||
    counterMode === "player_and_money_to_multi_players";
  const counterNeedsMultiTheir =
    counterMode === "player_to_multi_players" ||
    counterMode === "player_and_money_to_multi_players" ||
    counterMode === "player_to_multi_players_and_money";
  const counterNeedsTheirCash =
    counterMode === "player_to_multi_players_and_money";

  const myPurseCap = getTeamPurseCap(myTeam);
  const partnerPurseCap = getTeamPurseCap(partnerTeam);
  const parsedMyCashCr = Math.max(0, parseFloat(myCashCr || "0") || 0);
  const parsedTheirCashCr = Math.max(0, parseFloat(theirCashCr || "0") || 0);

  const maxMyCashAllowed = myTeam
    ? partnerTeam
      ? +Math.min(
          myTeam.remainingPurse,
          Math.max(0, partnerPurseCap - partnerTeam.remainingPurse)
        ).toFixed(2)
      : myTeam.remainingPurse
    : 0;

  const maxTheirCashAllowed = partnerTeam
    ? myTeam
      ? +Math.min(
          partnerTeam.remainingPurse,
          Math.max(0, myPurseCap - myTeam.remainingPurse)
        ).toFixed(2)
      : partnerTeam.remainingPurse
    : 0;

  const myCashError = (() => {
    if (!modeNeedsMyCash || !myCashCr || !myTeam) return "";
    if (parsedMyCashCr <= 0) return "Enter a valid amount greater than 0 Cr.";
    if (parsedMyCashCr > myTeam.remainingPurse) {
      return `Insufficient purse. You only have ${myTeam.remainingPurse} Cr remaining.`;
    }
    if (
      partnerTeam &&
      +(partnerTeam.remainingPurse + parsedMyCashCr).toFixed(2) >
        partnerPurseCap
    ) {
      const room = Math.max(
        0,
        +(partnerPurseCap - partnerTeam.remainingPurse).toFixed(2)
      );
      return `Blocked: ${partnerTeam.name} would exceed the ${partnerPurseCap} Cr purse cap. Max you can send is ${room} Cr.`;
    }
    return "";
  })();

  const theirCashError = (() => {
    if (!modeNeedsTheirCash || !theirCashCr || !partnerTeam) return "";
    if (parsedTheirCashCr <= 0)
      return "Enter a valid amount greater than 0 Cr.";
    if (parsedTheirCashCr > partnerTeam.remainingPurse) {
      return `${partnerTeam.name} only has ${partnerTeam.remainingPurse} Cr remaining.`;
    }
    if (
      myTeam &&
      +(myTeam.remainingPurse + parsedTheirCashCr).toFixed(2) > myPurseCap
    ) {
      const room = Math.max(
        0,
        +(myPurseCap - myTeam.remainingPurse).toFixed(2)
      );
      return `Blocked: your franchise would exceed the ${myPurseCap} Cr purse cap. Max you can request is ${room} Cr.`;
    }
    return "";
  })();

  const toggleTheirPlayer = (playerId: string, isMulti: boolean) => {
    setTheirPlayerIds((prev) => {
      if (!isMulti) return prev[0] === playerId ? [] : [playerId];
      return prev.includes(playerId)
        ? prev.filter((id) => id !== playerId)
        : [...prev, playerId];
    });
  };

  const toggleCounterTheirPlayer = (playerId: string, isMulti: boolean) => {
    setCounterTheirPlayerIds((prev) => {
      if (!isMulti) return prev[0] === playerId ? [] : [playerId];
      return prev.includes(playerId)
        ? prev.filter((id) => id !== playerId)
        : [...prev, playerId];
    });
  };

  const buildOfferPayload = (
    senderTeam: TeamWithBrand,
    receiverTeam: TeamWithBrand,
    mode: TradeMode,
    p1Id: string,
    cashCrRaw: string,
    tIds: string[],
    tCashCrRaw: string,
    message: string
  ): { ok: true; payload: TradeOfferPayload } | { ok: false; error: string } => {
    const needsMyCash =
      mode === "player_and_money_to_player" ||
      mode === "player_and_money_to_multi_players";
    const needsMultiTheir =
      mode === "player_to_multi_players" ||
      mode === "player_and_money_to_multi_players" ||
      mode === "player_to_multi_players_and_money";
    const needsTheirCash = mode === "player_to_multi_players_and_money";

    const fromCashCr = Math.max(0, parseFloat(cashCrRaw || "0") || 0);
    const toCashCr = Math.max(0, parseFloat(tCashCrRaw || "0") || 0);

    const senderCap = getTeamPurseCap(senderTeam);
    const receiverCap = getTeamPurseCap(receiverTeam);

    if (!p1Id) {
      return { ok: false, error: "Select 1 player from your squad." };
    }
    if (needsMultiTheir) {
      if (tIds.length < 2) {
        return {
          ok: false,
          error: `Select at least 2 players from ${receiverTeam.name} for a multi-player deal.`,
        };
      }
    } else if (tIds.length !== 1) {
      return {
        ok: false,
        error: `Select 1 player from ${receiverTeam.name}.`,
      };
    }

    const senderPlayer = senderTeam.players.find((p) => p.id === p1Id);
    const receiverPlayers = tIds
      .map((id) => receiverTeam.players.find((p) => p.id === id))
      .filter((p): p is Player => Boolean(p));

    if (!senderPlayer || receiverPlayers.length !== tIds.length) {
      return { ok: false, error: "Selected players could not be verified." };
    }

    const offeredCash = needsMyCash ? fromCashCr : 0;
    const requestedCash = needsTheirCash ? toCashCr : 0;

    if (needsMyCash) {
      if (offeredCash <= 0) {
        return {
          ok: false,
          error: "Enter a valid purse cash amount (Cr) to offer.",
        };
      }
      if (offeredCash > senderTeam.remainingPurse) {
        return {
          ok: false,
          error: `Insufficient purse. You only have ${senderTeam.remainingPurse} Cr left.`,
        };
      }
    }

    if (needsTheirCash) {
      if (requestedCash <= 0) {
        return {
          ok: false,
          error: "Enter a valid purse cash amount (Cr) requested.",
        };
      }
      if (requestedCash > receiverTeam.remainingPurse) {
        return {
          ok: false,
          error: `${receiverTeam.name} only has ${receiverTeam.remainingPurse} Cr left.`,
        };
      }
    }

    const senderOutgoingPrice = Number(senderPlayer.priceCr) || 0;
    const receiverOutgoingPrice = sumPlayersPriceCr(receiverPlayers);

    const senderNextPlayers = [
      ...senderTeam.players.filter((p) => p.id !== p1Id),
      ...receiverPlayers,
    ];
    const receiverNextPlayers = [
      ...receiverTeam.players.filter((p) => !tIds.includes(p.id)),
      senderPlayer,
    ];

    const senderNextPurse = +(
      senderTeam.remainingPurse -
      offeredCash +
      requestedCash +
      senderOutgoingPrice -
      receiverOutgoingPrice
    ).toFixed(2);
    const receiverNextPurse = +(
      receiverTeam.remainingPurse -
      requestedCash +
      offeredCash +
      receiverOutgoingPrice -
      senderOutgoingPrice
    ).toFixed(2);

    if (senderNextPurse < 0) {
      return {
        ok: false,
        error: `Trade blocked: ${senderTeam.name} purse would drop below 0 Cr (${senderNextPurse} Cr).`,
      };
    }
    if (receiverNextPurse < 0) {
      return {
        ok: false,
        error: `Trade blocked: ${receiverTeam.name} purse would drop below 0 Cr (${receiverNextPurse} Cr).`,
      };
    }

    const senderTotalValue = +(
      senderNextPurse + sumPlayersPriceCr(senderNextPlayers)
    ).toFixed(2);
    const receiverTotalValue = +(
      receiverNextPurse + sumPlayersPriceCr(receiverNextPlayers)
    ).toFixed(2);

    if (senderTotalValue > senderCap) {
      return {
        ok: false,
        error: `Trade blocked: ${senderTeam.name} remaining purse + players (${senderTotalValue} Cr) exceeds ${senderCap} Cr limit.`,
      };
    }
    if (receiverTotalValue > receiverCap) {
      return {
        ok: false,
        error: `Trade blocked: ${receiverTeam.name} remaining purse + players (${receiverTotalValue} Cr) exceeds ${receiverCap} Cr limit.`,
      };
    }

    const fromIds = [p1Id];
    const fromNames = [senderPlayer.name];
    const toNames = receiverPlayers.map((p) => p.name);

    return {
      ok: true,
      payload: {
        mode,
        fromPlayerIds: fromIds,
        fromPlayerNames: fromNames,
        fromCashCr: offeredCash,
        toPlayerIds: tIds,
        toPlayerNames: toNames,
        toCashCr: requestedCash,
        message: message.trim(),
      },
    };
  };

  const sendTradeRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg("");

    if (!myTeam || !partnerTeam) {
      setStatusMsg("Select a franchise to trade with.");
      return;
    }
    if (!tradeLive || !amIPermittedToTrade) {
      setStatusMsg("Trading is currently closed or restricted for your team.");
      return;
    }

    const built = buildOfferPayload(
      myTeam,
      partnerTeam,
      tradeMode,
      myPlayerId,
      myCashCr,
      theirPlayerIds,
      theirCashCr,
      tradeMessage
    );

    if (!built.ok) {
      setStatusMsg(built.error);
      return;
    }

    const now = Date.now();
    await addDoc(collection(db, "trades"), {
      ...built.payload,
      fromTeamId: myTeam.id,
      fromTeamName: myTeam.name,
      fromTeamShort: myTeam.shortName || "",
      toTeamId: partnerTeam.id,
      toTeamName: partnerTeam.name,
      toTeamShort: partnerTeam.shortName || "",
      status: "pending" as TradeStatus,
      createdAt: now,
      updatedAt: now,
      historyCount: 1,
    });

    setMyPlayerId("");
    setMyCashCr("");
    setTheirPlayerIds([]);
    setTheirCashCr("");
    setTradeMessage("");
    setTradeFilterView("sent");
    setStatusMsg(`Trade request sent to ${partnerTeam.name}.`);
  };

  const rejectTradeProposal = async (proposal: TradeProposal) => {
    setStatusMsg("");
    await updateDoc(doc(db, "trades", proposal.id), {
      status: "rejected" as TradeStatus,
      updatedAt: Date.now(),
    });
    setStatusMsg(`Rejected trade request from ${proposal.fromTeamName}.`);
  };

  const openCounterEditor = (proposal: TradeProposal) => {
    setCounteringTradeId(proposal.id);
    setCounterMode(proposal.mode);
    setCounterMyPlayerId(proposal.toPlayerIds[0] || "");
    setCounterMyCashCr(proposal.toCashCr ? String(proposal.toCashCr) : "");
    setCounterTheirPlayerIds(proposal.fromPlayerIds || []);
    setCounterTheirCashCr(
      proposal.fromCashCr ? String(proposal.fromCashCr) : ""
    );
    setCounterMessage("");
  };

  const submitDealBack = async (proposal: TradeProposal) => {
    setStatusMsg("");
    if (!myTeam) return;
    const senderTeam = teams.find((t) => t.id === proposal.fromTeamId);
    if (!senderTeam) {
      setStatusMsg("Original sender team not found.");
      return;
    }

    const built = buildOfferPayload(
      myTeam,
      senderTeam,
      counterMode,
      counterMyPlayerId,
      counterMyCashCr,
      counterTheirPlayerIds,
      counterTheirCashCr,
      counterMessage
    );

    if (!built.ok) {
      setStatusMsg(built.error);
      return;
    }

    const now = Date.now();
    await updateDoc(doc(db, "trades", proposal.id), {
      fromTeamId: myTeam.id,
      fromTeamName: myTeam.name,
      fromTeamShort: myTeam.shortName || "",
      toTeamId: senderTeam.id,
      toTeamName: senderTeam.name,
      toTeamShort: senderTeam.shortName || "",
      mode: built.payload.mode,
      fromPlayerIds: built.payload.fromPlayerIds,
      fromPlayerNames: built.payload.fromPlayerNames,
      fromCashCr: built.payload.fromCashCr,
      toPlayerIds: built.payload.toPlayerIds,
      toPlayerNames: built.payload.toPlayerNames,
      toCashCr: built.payload.toCashCr,
      message: built.payload.message || "Counter deal proposed.",
      status: "countered" as TradeStatus,
      updatedAt: now,
      historyCount: (proposal.historyCount || 1) + 1,
    });

    setCounteringTradeId(null);
    setStatusMsg(`Counter deal sent back to ${senderTeam.name}.`);
  };

  const acceptTradeProposal = async (proposal: TradeProposal) => {
    setStatusMsg("");
    if (!tradeLive) {
      setStatusMsg("Trading window is closed or frozen.");
      return;
    }

    const fromTeam = teams.find((t) => t.id === proposal.fromTeamId);
    const toTeam = teams.find((t) => t.id === proposal.toTeamId);
    if (!fromTeam || !toTeam) {
      setStatusMsg("Team records could not be loaded.");
      return;
    }

    const fromPlayersMoved: Player[] = proposal.fromPlayerIds
      .map((id) => fromTeam.players.find((p) => p.id === id))
      .filter((p): p is Player => Boolean(p));
    const toPlayersMoved: Player[] = proposal.toPlayerIds
      .map((id) => toTeam.players.find((p) => p.id === id))
      .filter((p): p is Player => Boolean(p));

    if (
      fromPlayersMoved.length !== proposal.fromPlayerIds.length ||
      toPlayersMoved.length !== proposal.toPlayerIds.length
    ) {
      setStatusMsg(
        "Trade blocked: one or more players in this deal are no longer in their squad."
      );
      return;
    }

    const moveTs = Date.now();
    const fromNextPlayers = [
      ...fromTeam.players.filter((p) => !proposal.fromPlayerIds.includes(p.id)),
      ...toPlayersMoved.map((p) => ({ ...p, addedAt: moveTs })),
    ];
    const toNextPlayers = [
      ...toTeam.players.filter((p) => !proposal.toPlayerIds.includes(p.id)),
      ...fromPlayersMoved.map((p) => ({ ...p, addedAt: moveTs })),
    ];

    if (fromNextPlayers.length > 25 || toNextPlayers.length > 25) {
      setStatusMsg("Trade blocked: would exceed the maximum 25 squad size.");
      return;
    }
    if (
      fromNextPlayers.filter((p) => p.isOverseas).length > 8 ||
      toNextPlayers.filter((p) => p.isOverseas).length > 8
    ) {
      setStatusMsg("Trade blocked: would exceed the maximum 8 overseas limit.");
      return;
    }

    const fromCap = getTeamPurseCap(fromTeam);
    const toCap = getTeamPurseCap(toTeam);

    const fromOutgoingPlayersCr = sumPlayersPriceCr(fromPlayersMoved);
    const toOutgoingPlayersCr = sumPlayersPriceCr(toPlayersMoved);

    const fromNextPurse = +(
      fromTeam.remainingPurse -
      (proposal.fromCashCr || 0) +
      (proposal.toCashCr || 0) +
      fromOutgoingPlayersCr -
      toOutgoingPlayersCr
    ).toFixed(2);
    const toNextPurse = +(
      toTeam.remainingPurse -
      (proposal.toCashCr || 0) +
      (proposal.fromCashCr || 0) +
      toOutgoingPlayersCr -
      fromOutgoingPlayersCr
    ).toFixed(2);

    if (fromNextPurse < 0 || toNextPurse < 0) {
      setStatusMsg(
        "Trade blocked: insufficient remaining purse balance after player price adjustment."
      );
      return;
    }

    const fromTotalValueCr = +(
      fromNextPurse + sumPlayersPriceCr(fromNextPlayers)
    ).toFixed(2);
    const toTotalValueCr = +(
      toNextPurse + sumPlayersPriceCr(toNextPlayers)
    ).toFixed(2);

    if (fromTotalValueCr > fromCap) {
      setStatusMsg(
        `Trade blocked: ${fromTeam.name} remaining purse + players (${fromTotalValueCr} Cr) exceeds ${fromCap} Cr limit.`
      );
      return;
    }
    if (toTotalValueCr > toCap) {
      setStatusMsg(
        `Trade blocked: ${toTeam.name} remaining purse + players (${toTotalValueCr} Cr) exceeds ${toCap} Cr limit.`
      );
      return;
    }

    await updateDoc(doc(db, "teams", fromTeam.id), {
      players: fromNextPlayers,
      remainingPurse: fromNextPurse,
    });
    await updateDoc(doc(db, "teams", toTeam.id), {
      players: toNextPlayers,
      remainingPurse: toNextPurse,
    });
    await updateDoc(doc(db, "trades", proposal.id), {
      status: "accepted" as TradeStatus,
      updatedAt: moveTs,
    });

    setStatusMsg(
      `Deal accepted! ${fromTeam.name} purse: ${fromNextPurse} Cr · ${toTeam.name} purse: ${toNextPurse} Cr.`
    );
  };

  const p11StartIso = settings.p11StartIso ?? "";
  const p11EndIso = settings.p11EndIso ?? "";
  const p11StartTs = p11StartIso ? new Date(p11StartIso).getTime() : 0;
  const p11EndTs = p11EndIso ? new Date(p11EndIso).getTime() : 0;
  const isP11Active = Boolean(settings.p11Confirmed && p11StartTs && p11EndTs);
  const p11Expired = Boolean(isP11Active && nowTs !== null && nowTs > p11EndTs);
  const p11Upcoming = Boolean(
    isP11Active && nowTs !== null && nowTs < p11StartTs
  );
  const p11Live = Boolean(
    isP11Active &&
      nowTs !== null &&
      nowTs >= p11StartTs &&
      nowTs <= p11EndTs &&
      !settings.p11Frozen &&
      settings.playing11Requested
  );

  const p11Status = !isP11Active
    ? "Closed"
    : p11Expired
    ? "Ended / Frozen"
    : settings.p11Frozen
    ? "Frozen"
    : p11Upcoming
    ? "Scheduled"
    : p11Live
    ? "Live Now"
    : "Awaiting Admin Request";

  const p11Countdown = formatCountdown(
    p11Upcoming
      ? p11StartTs - (nowTs ?? 0)
      : p11Live
      ? p11EndTs - (nowTs ?? 0)
      : 0
  );

  const toggleSelectForXI = (playerId: string) => {
    setStatusMsg("");
    if (selectedIds.includes(playerId)) {
      setSelectedIds((prev) => prev.filter((id) => id !== playerId));
      if (captainId === playerId) setCaptainId("");
      if (viceCaptainId === playerId) setViceCaptainId("");
      if (wicketkeeperId === playerId) setWicketkeeperId("");
      return;
    }
    if (selectedIds.length >= 11) {
      setStatusMsg("You have already selected 11 players.");
      return;
    }
    const candidate = myTeam?.players.find((p) => p.id === playerId);
    const currentOsInXI = selectedIds.filter(
      (id) => myTeam?.players.find((p) => p.id === id)?.isOverseas
    ).length;
    if (candidate?.isOverseas && currentOsInXI >= 4) {
      setStatusMsg("Maximum 4 overseas players are allowed in the Playing 11.");
      return;
    }
    setSelectedIds((prev) => [...prev, playerId]);
  };

  const clearPlaying11 = () => {
    setStatusMsg("");
    setSelectedIds([]);
    setCaptainId("");
    setViceCaptainId("");
    setWicketkeeperId("");
  };

  const movePlayerInOrder = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= selectedIds.length) return;
    setSelectedIds((prev) => {
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  };

  const handleCaptainChange = (nextCaptainId: string) => {
    setStatusMsg("");
    setCaptainId(nextCaptainId);
    if (nextCaptainId && nextCaptainId === viceCaptainId) {
      setViceCaptainId("");
    }
  };

  const handleViceCaptainChange = (nextVcId: string) => {
    setStatusMsg("");
    if (nextVcId && nextVcId === captainId) {
      setStatusMsg("Captain cannot also be selected as Vice-Captain.");
      return;
    }
    setViceCaptainId(nextVcId);
  };

  const submitPlaying11 = async () => {
    setStatusMsg("");
    if (!myTeam) return;
    if (!p11Live) {
      setStatusMsg("Playing 11 submissions are currently closed.");
      return;
    }
    if (selectedIds.length !== 11) {
      setStatusMsg("Please select exactly 11 players.");
      return;
    }
    if (xiOverseasCount > 4) {
      setStatusMsg("Maximum 4 overseas players are allowed in the Playing 11.");
      return;
    }
    if (!captainId || !viceCaptainId || !wicketkeeperId) {
      setStatusMsg(
        "Please assign Captain (C), Vice-Captain (VC), and Wicketkeeper (WK)."
      );
      return;
    }
    if (captainId === viceCaptainId) {
      setStatusMsg("Captain and Vice-Captain must be different players.");
      return;
    }

    const orderedPlayers = selectedIds
      .map((id) => myTeam.players.find((pl) => pl.id === id))
      .filter((pl): pl is Player => Boolean(pl))
      .map((pl) => ({
        id: pl.id,
        name: pl.name,
        role: pl.role,
        country: pl.country,
        isOverseas: Boolean(pl.isOverseas),
        priceCr: pl.priceCr,
      }));

    const captainName =
      myTeam.players.find((pl) => pl.id === captainId)?.name ?? "";
    const viceCaptainName =
      myTeam.players.find((pl) => pl.id === viceCaptainId)?.name ?? "";
    const wicketkeeperName =
      myTeam.players.find((pl) => pl.id === wicketkeeperId)?.name ?? "";
    const submittedAt = Date.now();

    const payload = {
      teamId: myTeam.id,
      teamName: myTeam.name,
      teamShortName: myTeam.shortName ?? "",
      ownerName: myTeam.ownerName ?? "",
      orderedPlayerIds: selectedIds,
      orderedPlayers,
      captainId,
      captainName,
      viceCaptainId,
      viceCaptainName,
      wicketkeeperId,
      wicketkeeperName,
      overseasCount: orderedPlayers.filter((pl) => pl.isOverseas).length,
      submittedAt,
      updatedAt: submittedAt,
    };

    await setDoc(doc(db, "playing11", myTeam.id), payload, { merge: true });
    setSavedSubmission(payload as unknown as Playing11Submission);
    setStatusMsg("Official Playing 11 submitted and sent to Admin.");
  };

  const copyAuctionLink = async () => {
    if (!settings.auctionLink) return;
    try {
      await navigator.clipboard.writeText(settings.auctionLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setStatusMsg("Could not copy link automatically.");
    }
  };

  const isMyTeamWinner = Boolean(
    myTeam && settings.winnerTeamId && settings.winnerTeamId === myTeam.id
  );

  const showUnsoldTab =
    isUnsoldWindowOpen ||
    unsoldPlayers.length > 0 ||
    myActiveTiebreakers.length > 0;

  const visibleTabs = (
    [
      {
        id: "squad" as const,
        label: "My Squad",
        subtitle: `${myTeam ? myTeam.players.length : 0} / 25 Players`,
      },
      {
        id: "teams" as const,
        label: "Franchise Directory",
        subtitle: `${otherTeams.length} Rivals`,
      },
      ...(isTradeActive
        ? [
            {
              id: "trading" as const,
              label: "Trading Room",
              subtitle:
                pendingIncomingCount > 0
                  ? `${pendingIncomingCount} Requests`
                  : tradingStatus,
            },
          ]
        : []),
      ...(isP11Active
        ? [
            {
              id: "playing11" as const,
              label: "Playing 11",
              subtitle: savedSubmission ? "Lineup Filed" : p11Status,
            },
          ]
        : []),
      ...(showUnsoldTab
        ? [
            {
              id: "unsold" as const,
              label: "Unsold Players",
              subtitle:
                myActiveTiebreakers.length > 0
                  ? "15s Tie!"
                  : isUnsoldWindowOpen
                  ? `${unsoldOpenCount} Open`
                  : "Closed",
            },
          ]
        : []),
    ] as { id: OwnerTab; label: string; subtitle: string }[]
  ).map((item, idx) => ({
    ...item,
    code: String(idx + 1).padStart(2, "0"),
  }));

  const effectiveTab: OwnerTab =
    (tab === "trading" && !isTradeActive) ||
    (tab === "playing11" && !isP11Active) ||
    (tab === "unsold" && !showUnsoldTab)
      ? "squad"
      : tab;

  const currentNotice = displayNotices[safeActiveNoticeIdx] ?? null;
  const auctionLink = (settings.auctionLink || "").trim();
  const visibleProposals =
    tradeFilterView === "incoming" ? incomingTrades : sentTrades;

  const selectedMyPlayer = myTeam?.players.find((p) => p.id === myPlayerId);
  const selectedTheirNames = theirPlayerIds
    .map((id) => partnerTeam?.players.find((p) => p.id === id)?.name)
    .filter((n): n is string => Boolean(n));

  return (
    <div className="min-h-dvh w-full bg-[#F8FAFC] text-[#1E293B] flex flex-col overflow-x-hidden">
      <style jsx global>{`
        @keyframes tradeShimmer {
          0% {
            transform: translateX(-120%);
          }
          100% {
            transform: translateX(220%);
          }
        }
        @keyframes soldOutSweep {
          0% {
            transform: translateX(-140%) skewX(-22deg);
          }
          55%,
          100% {
            transform: translateX(260%) skewX(-22deg);
          }
        }
        @keyframes textShineSweep {
          0% {
            background-position: -180% 0;
          }
          65%,
          100% {
            background-position: 220% 0;
          }
        }
        .trade-shimmer-bar {
          animation: tradeShimmer 2.8s linear infinite;
          animation-delay: 0s;
        }
        .notice-chip-rail {
          scrollbar-width: none;
          -ms-overflow-style: none;
        }
        .notice-chip-rail::-webkit-scrollbar {
          display: none;
        }
        .sold-out-text-shine {
          color: transparent;
          background-image: linear-gradient(
            110deg,
            #1b4d2b 0%,
            #2e6f40 38%,
            #86efac 50%,
            #2e6f40 62%,
            #166534 100%
          );
          background-size: 240% 100%;
          -webkit-background-clip: text;
          background-clip: text;
          animation: textShineSweep 2.8s ease-in-out infinite;
          filter: drop-shadow(0 6px 16px rgba(46, 111, 64, 0.24));
        }
        .short-code-sheen {
          position: relative;
          overflow: hidden;
          background: radial-gradient(
              circle at 30% 25%,
              rgba(255, 255, 255, 0.35),
              transparent 55%
            ),
            linear-gradient(135deg, #2e6f40 0%, #1b4d2b 55%, #0f1f35 100%);
        }
        .short-code-sheen::after {
          content: "";
          position: absolute;
          inset: 0;
          width: 55%;
          background: linear-gradient(
            90deg,
            transparent,
            rgba(255, 255, 255, 0.42),
            transparent
          );
          animation: soldOutSweep 3s ease-in-out infinite;
        }
        input[type="number"]::-webkit-outer-spin-button,
        input[type="number"]::-webkit-inner-spin-button {
          -webkit-appearance: none;
          margin: 0;
        }
        input[type="number"] {
          -moz-appearance: textfield;
          appearance: textfield;
        }
      `}</style>

      <div className="h-1.5 w-full flex shrink-0">
        <div className="flex-1 bg-[#2E6F40]" />
        <div className="flex-1 bg-[#86EFAC]" />
        <div className="flex-1 bg-[#2E6F40]" />
      </div>

      <header className="w-full bg-white/95 backdrop-blur border-b border-slate-200 sticky top-0 z-20 shrink-0">
        <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-3.5 lg:py-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 lg:gap-4 min-w-0">
            <div className="p-1 shrink-0">
              <div className="w-11 h-11 lg:w-14 lg:h-14 rounded-full border-2 border-[#2E6F40]/30 bg-[#F3F8F5] text-[#1E3A5F] overflow-hidden flex items-center justify-center">
                {myTeam?.logoUrl ? (
                  <img
                    src={myTeam.logoUrl}
                    alt={myTeam.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span
                    className={`${oswald.className} text-sm lg:text-base font-bold tracking-wider`}
                  >
                    {myTeam
                      ? getTeamInitials(myTeam.name, myTeam.shortName)
                      : "TM"}
                  </span>
                )}
              </div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`${oswald.className} text-lg sm:text-2xl lg:text-3xl font-bold tracking-wide uppercase text-[#1E3A5F] leading-none truncate`}
                >
                  {myTeam ? myTeam.name : "Franchise Portal"}
                </span>
                {myTeam?.shortName && (
                  <span className="px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.12em] rounded-md bg-[#F3F8F5] border border-[#2E6F40]/25 text-[#2E6F40]">
                    {myTeam.shortName}
                  </span>
                )}
              </div>
              <p className="text-xs lg:text-sm font-medium text-slate-500 mt-0.5 truncate">
                {myTeam
                  ? `Owner: ${myTeam.ownerName}`
                  : "Loading franchise..."}
              </p>
            </div>
          </div>

          <button
            onClick={() => {
              sessionStorage.clear();
              router.push("/");
            }}
            className="px-4 lg:px-5 h-10 lg:h-11 text-xs lg:text-sm font-bold uppercase tracking-wider text-[#2E6F40] border border-[#2E6F40]/35 bg-[#F3F8F5] rounded-xl hover:bg-[#e6f2eb] transition shrink-0"
          >
            Sign Out
          </button>
        </div>
      </header>

      <main className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-5 lg:py-8 space-y-6 lg:space-y-8 flex-1 min-w-0">
        {/* OFFICIAL NOTICE BOARD */}
        <section
          aria-label="Official Notice Board"
          className="bg-white rounded-3xl overflow-hidden shadow-[0_14px_34px_rgba(15,31,53,0.08)]"
        >
          <div className="h-1.5 w-full bg-gradient-to-r from-[#2E6F40] via-[#86EFAC] to-[#2E6F40]" />
          <div className="px-5 lg:px-8 py-4 lg:py-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <span className="w-2.5 h-2.5 rounded-full bg-[#2E6F40] ring-4 ring-[#2E6F40]/15" />
              <h2
                className={`${oswald.className} text-xl lg:text-2xl font-bold uppercase tracking-wide text-[#0F1F35]`}
              >
                Official Notice Board
              </h2>
            </div>

            <span className="text-xs lg:text-sm font-bold uppercase tracking-wider text-[#2E6F40] bg-[#F3F8F5] px-3.5 py-1.5 rounded-full tabular-nums">
              {displayNotices.length > 0
                ? `${safeActiveNoticeIdx + 1} / ${displayNotices.length} Bulletins`
                : "0 Bulletins"}
            </span>
          </div>

          {displayNotices.length > 1 && (
            <div className="px-5 lg:px-8 py-2.5 bg-[#F3F8F5]/90 border-b border-[#2E6F40]/15 flex items-center gap-3.5">
              <span className="px-2.5 py-0.5 rounded-full bg-white border border-[#2E6F40]/25 text-[#2E6F40] text-[10px] font-bold uppercase tracking-[0.16em] shrink-0">
                1–10s Roll
              </span>
              <div className="relative h-2 flex-1 rounded-full bg-white/90 ring-1 ring-[#2E6F40]/15 overflow-hidden shadow-inner">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#2E6F40] via-[#3d9456] to-[#86EFAC] transition-[width] duration-75 ease-linear relative"
                  style={{ width: `${noticeRollPct}%` }}
                >
                  <span className="absolute right-0 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white ring-2 ring-[#2E6F40] shadow-[0_0_8px_rgba(46,111,64,0.55)]" />
                </div>
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-white border border-[#2E6F40]/20 text-[11px] font-bold tabular-nums text-[#2E6F40] shrink-0 min-w-[62px] text-center">
                {noticeStepSec}s / 10s
              </span>
            </div>
          )}

          <div className="p-4 sm:p-7 lg:p-9 space-y-6">
            {auctionLink && (
              <div className="rounded-2xl bg-white px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-[0_8px_24px_rgba(15,31,53,0.06)]">
                <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-full bg-[#F3F8F5] text-[#2E6F40] flex items-center justify-center shrink-0">
                    <svg
                      className="w-5 h-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#2E6F40]">
                      Live Auction Room Link
                    </div>
                    <a
                      href={auctionLink}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm lg:text-base font-semibold text-[#0F1F35] hover:text-[#2E6F40] truncate block mt-0.5 transition"
                    >
                      {auctionLink}
                    </a>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={copyAuctionLink}
                    className="h-11 px-4 rounded-xl bg-[#F8FAF9] text-[#0F1F35] hover:bg-slate-100 text-xs lg:text-sm font-bold uppercase tracking-wider transition shadow-xs"
                  >
                    {copiedLink ? "Copied" : "Copy Link"}
                  </button>
                  <a
                    href={auctionLink}
                    target="_blank"
                    rel="noreferrer"
                    className="h-11 px-5 rounded-xl bg-[#2E6F40] hover:bg-[#255a34] text-white text-xs lg:text-sm font-bold uppercase tracking-wider inline-flex items-center justify-center shadow-[0_6px_16px_rgba(46,111,64,0.28)] transition"
                  >
                    Join Auction
                  </a>
                </div>
              </div>
            )}

            {currentNotice ? (
              <div className="space-y-5">
                {(() => {
                  const isWinnerNotice =
                    currentNotice.kind === "winner_champion" ||
                    currentNotice.id === "winner_champion_notice";

                  if (isWinnerNotice) {
                    const champName =
                      winnerTeam?.name || settings.winnerTeamName || "Champion";
                    const champShort = (
                      winnerTeam?.shortName || getTeamInitials(champName)
                    ).toUpperCase();
                    const champLogo = winnerTeam?.logoUrl || "";
                    const champSpent = winnerTeam
                      ? sumPlayersPriceCr(winnerTeam.players)
                      : 0;
                    const champOverseas = winnerTeam
                      ? winnerTeam.players.filter((p) => p.isOverseas).length
                      : 0;

                    return (
                      <article
                        key={currentNotice.id}
                        className="relative rounded-3xl bg-white px-5 py-6 sm:px-7 lg:px-9 lg:py-7 min-h-[430px] lg:h-[450px] flex flex-col justify-between gap-5 overflow-hidden shadow-[0_18px_42px_rgba(15,31,53,0.10)]"
                      >
                        <div className="absolute left-0 top-6 bottom-6 w-1.5 rounded-r-full bg-[#2E6F40]" />

                        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 shrink-0">
                          <div className="flex items-center gap-3 flex-wrap">
                            <span
                              className={`sold-out-text-shine ${oswald.className} text-2xl sm:text-4xl font-bold uppercase tracking-[0.18em] leading-none select-none`}
                            >
                              CHAMPION
                            </span>
                            <span className="px-3 py-1 rounded-full bg-[#F3F8F5] border border-[#2E6F40]/25 text-[#2E6F40] text-[11px] font-bold uppercase tracking-wider">
                              {isMyTeamWinner
                                ? "Your Franchise"
                                : "Official Winner"}
                            </span>
                          </div>

                          <span className="px-3 py-1 rounded-full bg-[#0F1F35] text-emerald-300 text-[11px] font-bold uppercase tracking-wider tabular-nums">
                            {winnerP11Roster.length > 0
                              ? `Playing 11 · ${winnerP11Roster.length} Players`
                              : "Season Champion"}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch flex-1 min-h-0 lg:overflow-hidden">
                          <div className="lg:col-span-6 space-y-4 flex flex-col justify-center">
                            <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
                              <div className="flex items-center gap-2.5 shrink-0 p-1">
                                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#0F1F35] text-white overflow-hidden flex items-center justify-center ring-4 ring-[#2E6F40]/20 shadow-[0_10px_24px_rgba(15,31,53,0.16)]">
                                  {champLogo ? (
                                    <img
                                      src={champLogo}
                                      alt={champName}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <span
                                      className={`${oswald.className} text-lg font-bold tracking-wider`}
                                    >
                                      {getTeamInitials(champName, champShort)}
                                    </span>
                                  )}
                                </div>

                                <div
                                  title={champName}
                                  className="short-code-sheen w-12 h-12 sm:w-14 sm:h-14 rounded-full text-white flex items-center justify-center ring-4 ring-[#86EFAC]/35 shadow-[0_10px_24px_rgba(46,111,64,0.35)]"
                                >
                                  <span
                                    className={`${oswald.className} relative z-10 text-base sm:text-lg font-bold tracking-wider uppercase`}
                                  >
                                    {champShort}
                                  </span>
                                </div>
                              </div>

                              <div className="min-w-0">
                                <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
                                  Winning Team
                                </div>
                                <h3
                                  className={`${oswald.className} text-2xl sm:text-3xl lg:text-4xl font-bold uppercase tracking-wide text-[#0F1F35] leading-tight truncate`}
                                >
                                  {champName}
                                </h3>
                                {winnerTeam?.ownerName && (
                                  <p className="text-xs font-semibold text-[#2E6F40] mt-0.5 truncate">
                                    Owner: {winnerTeam.ownerName}
                                  </p>
                                )}
                              </div>
                            </div>

                            {winnerTeam && (
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                <div className="rounded-xl bg-[#F8FAF9] border border-slate-200/80 px-3 py-2.5">
                                  <div className="text-[10px] font-bold uppercase text-slate-400">
                                    Purse Left
                                  </div>
                                  <div className="text-sm font-bold text-[#2E6F40] tabular-nums">
                                    {winnerTeam.remainingPurse} Cr
                                  </div>
                                </div>
                                <div className="rounded-xl bg-[#F8FAF9] border border-slate-200/80 px-3 py-2.5">
                                  <div className="text-[10px] font-bold uppercase text-slate-400">
                                    Total Spent
                                  </div>
                                  <div className="text-sm font-bold text-[#0F1F35] tabular-nums">
                                    {champSpent} Cr
                                  </div>
                                </div>
                                <div className="rounded-xl bg-[#F8FAF9] border border-slate-200/80 px-3 py-2.5">
                                  <div className="text-[10px] font-bold uppercase text-slate-400">
                                    Squad
                                  </div>
                                  <div className="text-sm font-bold text-[#0F1F35] tabular-nums">
                                    {winnerTeam.players.length}/25
                                  </div>
                                </div>
                                <div className="rounded-xl bg-[#F8FAF9] border border-slate-200/80 px-3 py-2.5">
                                  <div className="text-[10px] font-bold uppercase text-slate-400">
                                    Overseas
                                  </div>
                                  <div className="text-sm font-bold text-[#0F1F35] tabular-nums">
                                    {champOverseas}/8
                                  </div>
                                </div>
                              </div>
                            )}

                            {winnerP11 && (
                              <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
                                <span className="px-2.5 py-1 rounded-lg bg-[#2E6F40] text-white">
                                  C:{" "}
                                  {winnerP11.captainName ||
                                    winnerTeam?.players.find(
                                      (p) => p.id === winnerP11.captainId
                                    )?.name ||
                                    "—"}
                                </span>
                                <span className="px-2.5 py-1 rounded-lg bg-[#F3F8F5] border border-[#2E6F40]/30 text-[#2E6F40]">
                                  VC:{" "}
                                  {winnerP11.viceCaptainName ||
                                    winnerTeam?.players.find(
                                      (p) => p.id === winnerP11.viceCaptainId
                                    )?.name ||
                                    "—"}
                                </span>
                                <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-[#1E3A5F]">
                                  WK:{" "}
                                  {winnerP11.wicketkeeperName ||
                                    winnerTeam?.players.find(
                                      (p) => p.id === winnerP11.wicketkeeperId
                                    )?.name ||
                                    "—"}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="lg:col-span-6 rounded-2xl border border-slate-200 bg-[#F8FAF9] overflow-hidden max-h-[260px] lg:max-h-full flex flex-col">
                            <div className="px-4 py-2.5 bg-[#0F1F35] text-white flex items-center justify-between text-xs font-bold uppercase tracking-wider shrink-0">
                              <span>Winner Playing 11</span>
                              <span className="text-emerald-300 tabular-nums">
                                {winnerP11Roster.length} Players
                              </span>
                            </div>
                            {winnerP11Roster.length > 0 ? (
                              <ol className="divide-y divide-slate-100 overflow-y-auto bg-white flex-1">
                                {winnerP11Roster.map((p, idx) => (
                                  <li
                                    key={`${p.id}-${idx}`}
                                    className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <span className="font-bold text-[#2E6F40] mr-2 tabular-nums">
                                        {String(idx + 1).padStart(2, "0")}.
                                      </span>
                                      <span className="font-bold text-[#0F1F35]">
                                        {p.name}
                                      </span>
                                      <span className="text-slate-500 ml-1.5">
                                        · {p.role}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      {p.id === winnerP11?.captainId && (
                                        <span className="px-1.5 py-0.5 rounded bg-[#2E6F40] text-white text-[10px] font-bold">
                                          C
                                        </span>
                                      )}
                                      {p.id === winnerP11?.viceCaptainId && (
                                        <span className="px-1.5 py-0.5 rounded bg-[#F3F8F5] text-[#2E6F40] text-[10px] font-bold">
                                          VC
                                        </span>
                                      )}
                                      {p.id === winnerP11?.wicketkeeperId && (
                                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[#1E3A5F] text-[10px] font-bold">
                                          WK
                                        </span>
                                      )}
                                      {p.isOverseas && (
                                        <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px] font-bold">
                                          OS
                                        </span>
                                      )}
                                    </div>
                                  </li>
                                ))}
                              </ol>
                            ) : (
                              <div className="p-6 text-center text-xs text-slate-400">
                                Playing 11 not submitted yet for this champion.
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  }

                  const isSoldNotice =
                    currentNotice.kind === "sold_player" ||
                    currentNotice.category === "Sold Out";

                  if (isSoldNotice) {
                    const matchedTeam = teams.find(
                      (t) =>
                        t.id === currentNotice.teamId ||
                        t.name === currentNotice.teamName
                    );
                    const logoUrl =
                      matchedTeam?.logoUrl || currentNotice.teamLogoUrl || "";
                    const teamName =
                      currentNotice.teamName ||
                      matchedTeam?.name ||
                      "Franchise";
                    const shortCode = (
                      currentNotice.teamShortName ||
                      matchedTeam?.shortName ||
                      getTeamInitials(teamName)
                    ).toUpperCase();
                    const squadCount =
                      typeof currentNotice.squadNumber === "number"
                        ? currentNotice.squadNumber
                        : matchedTeam?.players.length;
                    const squadLimit = currentNotice.squadLimit ?? 25;
                    const overseasCount =
                      typeof currentNotice.overseasCount === "number"
                        ? currentNotice.overseasCount
                        : matchedTeam?.players.filter((p) => p.isOverseas)
                            .length;
                    const overseasLimit = currentNotice.overseasLimit ?? 8;
                    const remainingPurse =
                      typeof currentNotice.remainingPurseCr === "number"
                        ? currentNotice.remainingPurseCr
                        : matchedTeam?.remainingPurse;

                    return (
                      <article
                        key={currentNotice.id}
                        className="relative rounded-3xl bg-white px-4 py-5 sm:px-6 sm:py-6 lg:px-9 lg:py-7 min-h-[410px] sm:min-h-[430px] lg:min-h-[450px] flex flex-col justify-between gap-4 overflow-hidden shadow-[0_18px_42px_rgba(15,31,53,0.10)]"
                      >
                        <div className="absolute left-0 top-5 bottom-5 sm:top-6 sm:bottom-6 w-1.5 rounded-r-full bg-[#2E6F40]" />

                        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 sm:gap-3 shrink-0 pl-2 sm:pl-0">
                          <div className="flex items-center gap-2.5 sm:gap-3.5 flex-wrap min-w-0">
                            <span
                              className={`sold-out-text-shine ${oswald.className} text-2xl sm:text-4xl font-bold uppercase tracking-[0.16em] sm:tracking-[0.2em] leading-none select-none shrink-0`}
                            >
                              SOLD OUT
                            </span>
                            {typeof squadCount === "number" && (
                              <span className="px-3 py-1 rounded-full bg-[#F3F8F5] text-[#0F1F35] text-[11px] sm:text-xs font-bold tracking-wide tabular-nums shadow-2xs shrink-0">
                                #{squadCount} Player to Team
                              </span>
                            )}
                          </div>

                          <span className="text-[11px] sm:text-xs font-medium text-slate-400 shrink-0">
                            {new Date(currentNotice.createdAt).toLocaleString(
                              "en-IN",
                              {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                                hour12: true,
                              }
                            )}
                          </span>
                        </div>

                        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 xl:gap-6 flex-1 min-w-0 py-1 sm:py-2 pl-2 sm:pl-0">
                          <div className="flex flex-col sm:flex-row sm:items-center gap-3.5 sm:gap-5 min-w-0 flex-1">
                            <div className="flex items-center gap-2.5 sm:gap-3 shrink-0 p-1">
                              <div className="w-14 h-14 sm:w-20 sm:h-20 lg:w-24 lg:h-24 rounded-full bg-[#0F1F35] text-white overflow-hidden flex items-center justify-center ring-4 ring-[#2E6F40]/20 shadow-[0_10px_24px_rgba(15,31,53,0.16)]">
                                {logoUrl ? (
                                  <img
                                    src={logoUrl}
                                    alt={teamName}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <span
                                    className={`${oswald.className} text-base sm:text-xl font-bold tracking-wider`}
                                  >
                                    {getTeamInitials(teamName, shortCode)}
                                  </span>
                                )}
                              </div>

                              <div
                                title={teamName}
                                className="short-code-sheen w-11 h-11 sm:w-16 sm:h-16 rounded-full text-white flex items-center justify-center ring-4 ring-[#86EFAC]/35 shadow-[0_10px_24px_rgba(46,111,64,0.35)]"
                              >
                                <span
                                  className={`${oswald.className} relative z-10 text-sm sm:text-xl font-bold tracking-wider uppercase drop-shadow-xs`}
                                >
                                  {shortCode}
                                </span>
                              </div>
                            </div>

                            <div className="min-w-0 flex-1 space-y-1 sm:space-y-1.5">
                              <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400">
                                Player Name
                              </div>
                              <h3
                                className={`${oswald.className} text-2xl sm:text-4xl lg:text-5xl font-bold uppercase tracking-wide text-[#0F1F35] leading-tight sm:leading-none break-words`}
                              >
                                {currentNotice.playerName ||
                                  currentNotice.title}
                              </h3>

                              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap pt-0.5 min-w-0">
                                <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400 shrink-0">
                                  Team:
                                </span>
                                <span
                                  className={`${oswald.className} text-base sm:text-xl font-bold uppercase tracking-wider text-[#2E6F40] leading-tight break-words`}
                                >
                                  {teamName}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap pt-1">
                                {currentNotice.playerRole && (
                                  <span className="px-2.5 sm:px-3 py-1 rounded-full bg-[#F8FAF9] text-[11px] sm:text-xs font-semibold text-[#0F1F35] shadow-2xs">
                                    {currentNotice.playerRole}
                                  </span>
                                )}
                                {currentNotice.playerCountry && (
                                  <span
                                    className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold ${
                                      currentNotice.isOverseas
                                        ? "bg-amber-50 text-amber-800"
                                        : "bg-[#F3F8F5] text-[#2E6F40]"
                                    }`}
                                  >
                                    {currentNotice.playerCountry} ·{" "}
                                    {currentNotice.isOverseas
                                      ? "Overseas"
                                      : "Indian"}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {typeof currentNotice.soldPriceCr === "number" && (
                            <div className="w-full xl:w-auto rounded-2xl bg-[#F3F8F5]/70 xl:bg-white px-5 py-3.5 sm:px-7 sm:py-5 text-left xl:text-right shrink-0 shadow-[0_10px_28px_rgba(46,111,64,0.14)] flex items-center justify-between xl:block">
                              <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#2E6F40]">
                                Sold Price
                              </div>
                              <div
                                className={`${oswald.className} text-3xl sm:text-4xl lg:text-5xl font-bold text-[#0F1F35] leading-none xl:mt-1 tabular-nums`}
                              >
                                {currentNotice.soldPriceCr} Cr
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="pt-3 sm:pt-4 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-4 shrink-0 pl-2 sm:pl-0">
                          <div className="rounded-2xl bg-white px-3.5 py-2.5 sm:px-4 sm:py-3 shadow-[0_4px_16px_rgba(15,31,53,0.05)] min-w-0">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              Squad Number
                            </div>
                            <div className="text-xs sm:text-sm font-bold text-[#0F1F35] tabular-nums mt-0.5 truncate">
                              {typeof squadCount === "number"
                                ? `#${squadCount} Player to Team`
                                : "—"}
                            </div>
                          </div>
                          <div className="rounded-2xl bg-white px-3.5 py-2.5 sm:px-4 sm:py-3 shadow-[0_4px_16px_rgba(15,31,53,0.05)] min-w-0">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              Squad Strength
                            </div>
                            <div className="text-xs sm:text-sm font-bold text-[#2E6F40] tabular-nums mt-0.5">
                              {typeof squadCount === "number"
                                ? `${squadCount} / ${squadLimit}`
                                : "—"}
                            </div>
                          </div>
                          <div className="rounded-2xl bg-white px-3.5 py-2.5 sm:px-4 sm:py-3 shadow-[0_4px_16px_rgba(15,31,53,0.05)] min-w-0">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              Overseas Quota
                            </div>
                            <div className="text-xs sm:text-sm font-bold text-[#0F1F35] tabular-nums mt-0.5">
                              {typeof overseasCount === "number"
                                ? `${overseasCount} / ${overseasLimit}`
                                : currentNotice.isOverseas
                                ? "Overseas"
                                : "Indian"}
                            </div>
                          </div>
                          <div className="rounded-2xl bg-white px-3.5 py-2.5 sm:px-4 sm:py-3 shadow-[0_4px_16px_rgba(15,31,53,0.05)] min-w-0">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              Purse Remaining
                            </div>
                            <div className="text-xs sm:text-sm font-bold text-[#2E6F40] tabular-nums mt-0.5">
                              {typeof remainingPurse === "number"
                                ? `${remainingPurse} Cr`
                                : "—"}
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  }

                  return (
                    <article
                      key={currentNotice.id}
                      className="relative rounded-3xl bg-white px-6 py-6 lg:px-9 lg:py-7 h-[410px] sm:h-[430px] lg:h-[450px] flex flex-col justify-between gap-4 overflow-hidden shadow-[0_14px_34px_rgba(15,31,53,0.08)]"
                    >
                      <div className="absolute left-0 top-6 bottom-6 w-1.5 rounded-r-full bg-[#2E6F40]" />

                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 shrink-0">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="px-3.5 py-1 rounded-full bg-[#0F1F35] text-white text-xs font-bold uppercase tracking-wider tabular-nums">
                            Notice #
                            {String(safeActiveNoticeIdx + 1).padStart(2, "0")}
                          </span>
                          <span className="px-3 py-1 rounded-full bg-[#F3F8F5] border border-[#2E6F40]/25 text-xs font-bold uppercase tracking-wider text-[#2E6F40]">
                            Update Type: {currentNotice.category}
                          </span>
                        </div>
                        <span className="text-xs text-slate-400">
                          Posted:{" "}
                          {new Date(currentNotice.createdAt).toLocaleString(
                            "en-IN",
                            {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                              hour12: true,
                            }
                          )}
                        </span>
                      </div>

                      <div
                        className={`grid gap-5 items-stretch flex-1 min-h-0 ${
                          currentNotice.imageUrl
                            ? "lg:grid-cols-12"
                            : "grid-cols-1"
                        }`}
                      >
                        <div
                          className={`${
                            currentNotice.imageUrl ? "lg:col-span-7" : ""
                          } space-y-3 h-full overflow-y-auto pr-1`}
                        >
                          <div className="rounded-2xl bg-[#F8FAF9] px-4 py-3 border border-slate-100">
                            <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#2E6F40]">
                              Headline
                            </div>
                            <h3
                              className={`${oswald.className} text-2xl sm:text-3xl font-bold tracking-wide text-[#0F1F35] leading-snug mt-0.5`}
                            >
                              {currentNotice.title}
                            </h3>
                          </div>

                          {currentNotice.scheduleText && (
                            <div className="rounded-2xl bg-[#F3F8F5]/80 px-4 py-2.5 border border-[#2E6F40]/15 flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#2E6F40]">
                                Date & Time / Schedule
                              </span>
                              <span className="text-xs sm:text-sm font-bold text-[#0F1F35]">
                                {currentNotice.scheduleText}
                              </span>
                            </div>
                          )}

                          <div className="rounded-2xl bg-white px-4 py-3 border border-slate-200/80">
                            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 mb-1">
                              Official Message
                            </div>
                            <p className="text-sm sm:text-base text-slate-700 leading-relaxed whitespace-pre-line">
                              {currentNotice.message}
                            </p>
                          </div>

                          {currentNotice.linkUrl && (
                            <div className="rounded-2xl bg-[#F8FAF9] px-4 py-2.5 border border-slate-100 flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                                  Reference / Auction Link
                                </div>
                                <div className="text-xs font-semibold text-[#0F1F35] truncate">
                                  {currentNotice.linkUrl}
                                </div>
                              </div>
                              <a
                                href={currentNotice.linkUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="shrink-0 px-3.5 py-1.5 rounded-xl bg-[#2E6F40] hover:bg-[#255a34] text-white text-[11px] font-bold uppercase tracking-wider transition"
                              >
                                Open
                              </a>
                            </div>
                          )}
                        </div>

                        {currentNotice.imageUrl && (
                          <div className="lg:col-span-5 h-full flex flex-col">
                            <div className="rounded-2xl border border-slate-200/90 bg-[#F8FAF9] p-2.5 h-full flex flex-col justify-between gap-2 shadow-xs">
                              <div className="flex items-center justify-between px-1 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500 shrink-0">
                                <span>Banner / Image</span>
                                <button
                                  type="button"
                                  onClick={() => setLightboxNotice(currentNotice)}
                                  className="text-[#2E6F40] hover:underline"
                                >
                                  Expand
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => setLightboxNotice(currentNotice)}
                                className="w-full flex-1 min-h-0 rounded-xl overflow-hidden bg-white border border-slate-100 cursor-zoom-in flex items-center justify-center"
                                title="Click to view full screen"
                              >
                                <img
                                  src={currentNotice.imageUrl}
                                  alt={currentNotice.title}
                                  className="w-full h-full object-contain"
                                />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })()}

                {displayNotices.length > 1 && (
                  <div className="notice-chip-rail flex items-stretch gap-3 overflow-x-auto py-1">
                    {displayNotices.map((n, idx) => {
                      const isCurrent = idx === safeActiveNoticeIdx;
                      const isWinnerChip =
                        n.kind === "winner_champion" ||
                        n.id === "winner_champion_notice";
                      const isSoldChip =
                        n.kind === "sold_player" || n.category === "Sold Out";
                      const chipTitle = isWinnerChip
                        ? `CHAMPION · ${n.title}`
                        : isSoldChip
                        ? n.playerName
                          ? `SOLD OUT · ${n.playerName}`
                          : "SOLD OUT"
                        : n.title;

                      return (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => goToNotice(idx)}
                          className={`group relative overflow-hidden shrink-0 w-[235px] sm:w-[260px] px-4 py-3 rounded-2xl border text-left transition-all ${
                            isCurrent
                              ? "bg-white border-[#2E6F40] text-[#0F1F35] shadow-[0_10px_24px_rgba(46,111,64,0.14)] ring-1 ring-[#2E6F40]/25"
                              : "bg-white/90 border-slate-200 text-slate-600 hover:bg-white hover:border-[#2E6F40]/45 hover:text-[#0F1F35]"
                          }`}
                        >
                          <span
                            className={`absolute left-0 right-0 top-0 h-1 transition-colors ${
                              isCurrent
                                ? "bg-[#2E6F40]"
                                : "bg-transparent group-hover:bg-slate-200"
                            }`}
                          />

                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider tabular-nums ${
                                isCurrent
                                  ? "bg-[#2E6F40] text-white"
                                  : "bg-[#F3F8F5] text-[#2E6F40]"
                              }`}
                            >
                              {String(idx + 1).padStart(2, "0")} · {n.category}
                            </span>
                            {isCurrent && (
                              <span className="w-2 h-2 rounded-full bg-[#2E6F40] animate-pulse shrink-0" />
                            )}
                          </div>

                          <div className="text-xs sm:text-sm font-bold truncate mt-2 text-[#0F1F35]">
                            {chipTitle}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="h-[410px] sm:h-[430px] lg:h-[450px] rounded-2xl bg-white shadow-[0_8px_24px_rgba(15,31,53,0.05)] flex items-center justify-center text-sm lg:text-base text-slate-400">
                No official notices posted yet.
              </div>
            )}
          </div>
        </section>

        {/* Timed Mini / Mega Auction Release & Retention Desk */}
        {showPhaseBox && myTeam && (
          <section className="bg-white border-2 border-[#2E6F40]/40 rounded-2xl overflow-hidden shadow-[0_4px_24px_rgba(46,111,64,0.08)]">
            <div className="h-1.5 w-full bg-[#2E6F40]" />
            <div className="px-5 lg:px-7 py-4 bg-[#F3F8F5] border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#2E6F40]">
                  {auctionType === "mini"
                    ? "Mini Auction · Timed Player Release Desk"
                    : "Mega Auction · Timed 6-Player Retention Desk"}
                </span>
                <h2
                  className={`${oswald.className} text-xl lg:text-2xl font-bold uppercase tracking-wide text-[#1E3A5F]`}
                >
                  {auctionType === "mini"
                    ? "Release Players & Refund Purse"
                    : "Select Up to 6 Players to Retain"}
                </h2>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {phaseWindowOpen && (
                  <span className="px-3.5 py-1.5 rounded-xl bg-white border border-[#2E6F40]/30 text-xs font-bold tabular-nums text-[#1E3A5F]">
                    {phaseCountdown.days}d {phaseCountdown.hours}h{" "}
                    {phaseCountdown.minutes}m {phaseCountdown.seconds}s left
                  </span>
                )}
                {phaseUpcoming && (
                  <span className="px-3.5 py-1.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-bold tabular-nums text-amber-800">
                    Starts in {phaseCountdown.days}d {phaseCountdown.hours}h{" "}
                    {phaseCountdown.minutes}m {phaseCountdown.seconds}s
                  </span>
                )}
                <span
                  className={`px-3.5 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
                    phaseWindowOpen
                      ? hasSubmittedPhase
                        ? "bg-amber-500 text-white"
                        : "bg-[#2E6F40] text-white"
                      : "bg-slate-200 text-slate-600"
                  }`}
                >
                  {phaseUpcoming
                    ? "Scheduled"
                    : hasSubmittedPhase
                    ? isEditingPhase
                      ? "Editing..."
                      : "Submitted (Editable)"
                    : "Open"}
                </span>
              </div>
            </div>

            <div className="p-5 lg:p-7 space-y-5">
              {settings.auctionPhaseStartIso && settings.auctionPhaseEndIso && (
                <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 px-4 py-2.5 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Official Window:{" "}
                    <strong className="text-[#1E3A5F]">
                      {formatDateTime(settings.auctionPhaseStartIso)} –{" "}
                      {formatDateTime(settings.auctionPhaseEndIso)}
                    </strong>
                  </span>
                  {hasSubmittedPhase &&
                    !isPhaseConfirmed &&
                    phaseWindowOpen && (
                      <span className="font-semibold text-[#2E6F40]">
                        You can Edit before the timer ends or Confirm & Lock
                        now.
                      </span>
                    )}
                </div>
              )}

              {phasePoolPlayers.length > 0 ? (
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {phasePoolPlayers.map((p) => {
                    const checked = phaseIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={!canInteractPhase}
                        onClick={() => togglePhasePlayer(p.id)}
                        className={`p-4 rounded-xl border text-left flex items-center justify-between gap-3 transition ${
                          checked
                            ? auctionType === "mini"
                              ? "bg-red-50 border-red-300 text-red-900"
                              : "bg-[#F3F8F5] border-[#2E6F40] text-[#1E3A5F]"
                            : "bg-white border-slate-200 hover:bg-[#F8FAF9]"
                        } disabled:opacity-65`}
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-sm truncate">
                            {p.name}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {p.role} · {p.isOverseas ? "Overseas" : "Indian"} ·{" "}
                            {p.priceCr} Cr
                          </div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase shrink-0 border ${
                            checked
                              ? auctionType === "mini"
                                ? "bg-red-600 border-red-600 text-white"
                                : "bg-[#2E6F40] border-[#2E6F40] text-white"
                              : "bg-white border-slate-300 text-slate-600"
                          }`}
                        >
                          {auctionType === "mini"
                            ? checked
                              ? "Release"
                              : "Keep"
                            : checked
                            ? "Retain"
                            : "Pool"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm text-slate-400">
                  No players currently in your squad.
                </p>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-4 border-t border-slate-100">
                <div className="text-xs lg:text-sm text-slate-600">
                  {auctionType === "mini" ? (
                    <>
                      Releasing <strong>{phaseIds.length}</strong> players ·
                      Purse Refund:{" "}
                      <strong className="text-[#2E6F40]">
                        +{previewRefundCr} Cr
                      </strong>
                    </>
                  ) : (
                    <>
                      Retaining <strong>{phaseIds.length} / 6</strong> players ·
                      Releasing{" "}
                      <strong>
                        {Math.max(0, phasePoolPlayers.length - phaseIds.length)}
                      </strong>{" "}
                      to pool (+{previewRefundCr} Cr)
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {canInteractPhase && (
                    <button
                      type="button"
                      onClick={submitPhaseSelection}
                      className="h-11 px-6 rounded-xl bg-[#2E6F40] hover:bg-[#255a34] text-white text-xs font-bold uppercase tracking-wider transition"
                    >
                      {hasSubmittedPhase ? "Save Edit" : "Submit"}
                    </button>
                  )}

                  {canEditPhase && !isEditingPhase && (
                    <button
                      type="button"
                      onClick={() => setIsEditingPhase(true)}
                      className="h-11 px-6 rounded-xl bg-white border border-[#1E3A5F]/30 text-[#1E3A5F] hover:bg-[#F8FAF9] text-xs font-bold uppercase tracking-wider transition"
                    >
                      Edit
                    </button>
                  )}

                  {hasSubmittedPhase && !isPhaseConfirmed && phaseWindowOpen && (
                    <button
                      type="button"
                      onClick={confirmPhaseSelection}
                      className="h-11 px-6 rounded-xl bg-[#1E3A5F] hover:bg-[#152a45] text-white text-xs font-bold uppercase tracking-wider transition"
                    >
                      Confirm & Lock
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 lg:gap-6">
          {[
            {
              label: "Purse Remaining",
              value: `${myTeam ? myTeam.remainingPurse : 0} Cr`,
            },
            {
              label: "Squad Strength",
              value: `${myTeam ? myTeam.players.length : 0} / 25`,
            },
            {
              label: "Overseas Quota",
              value: `${overseasCount} / 8`,
            },
          ].map((stat) => (
            <div
              key={stat.label}
              className="bg-white border border-slate-200 rounded-2xl px-6 py-5 lg:py-6 shadow-[0_4px_20px_rgba(30,58,95,0.03)]"
            >
              <div className="text-xs lg:text-sm font-bold uppercase tracking-wider text-slate-500">
                {stat.label}
              </div>
              <div
                className={`${oswald.className} text-3xl lg:text-4xl font-bold text-[#1E3A5F] mt-1.5 tabular-nums`}
              >
                {stat.value}
              </div>
            </div>
          ))}
        </div>

        <nav
          aria-label="Owner sections"
          className={`grid gap-3 lg:gap-4 w-full shrink-0 ${
            visibleTabs.length >= 5
              ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-5"
              : visibleTabs.length === 4
              ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"
              : visibleTabs.length === 3
              ? "grid-cols-1 sm:grid-cols-3"
              : visibleTabs.length === 2
              ? "grid-cols-1 sm:grid-cols-2"
              : "grid-cols-1"
          }`}
        >
          {visibleTabs.map((item) => {
            const active = effectiveTab === item.id;
            const showLiveDot =
              (item.id === "trading" && tradeLive) ||
              (item.id === "unsold" &&
                (isUnsoldWindowOpen || myActiveTiebreakers.length > 0));

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setStatusMsg("");
                }}
                className={`group relative overflow-hidden rounded-2xl border px-5 lg:px-6 py-4 lg:py-5 text-left ${
                  active
                    ? "bg-gradient-to-r from-[#F3F8F5] via-white to-[#F3F8F5]/80 border-[#2E6F40] text-[#1E3A5F] shadow-[0_8px_24px_rgba(46,111,64,0.14)] ring-1 ring-[#2E6F40]/25"
                    : "bg-gradient-to-r from-[#F3F8F5]/65 via-white to-[#F3F8F5]/45 border-[#2E6F40]/35 text-[#1E3A5F] hover:border-[#2E6F40] hover:shadow-[0_6px_18px_rgba(46,111,64,0.09)]"
                }`}
              >
                <span
                  className={`absolute left-0 top-0 bottom-0 w-1.5 ${
                    active ? "bg-[#2E6F40]" : "bg-[#2E6F40]/70"
                  }`}
                />

                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-[#86EFAC]/30 to-transparent trade-shimmer-bar"
                />

                <div className="relative z-10 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`relative w-8 h-8 rounded-lg flex items-center justify-center border ${
                        active
                          ? "bg-[#F3F8F5] border-[#2E6F40]/40 text-[#2E6F40]"
                          : "bg-white border-[#2E6F40]/30 text-[#2E6F40]"
                      }`}
                    >
                      {renderTabIcon(item.id)}
                      {showLiveDot && (
                        <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#2E6F40] ring-2 ring-[#86EFAC]/60" />
                      )}
                    </span>
                    <span className="text-xs font-bold tracking-[0.18em] uppercase tabular-nums text-[#2E6F40]">
                      {item.code}
                    </span>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider border ${
                      myActiveTiebreakers.length > 0 && item.id === "unsold"
                        ? "bg-amber-500 border-amber-500 text-white"
                        : active
                        ? "bg-[#2E6F40] border-[#2E6F40] text-white"
                        : "bg-[#F3F8F5] border-[#2E6F40]/30 text-[#2E6F40]"
                    }`}
                  >
                    {item.subtitle}
                  </span>
                </div>

                <div className="relative z-10 mt-3 flex items-center justify-between gap-2">
                  <span
                    className={`${oswald.className} text-xl lg:text-2xl font-bold uppercase tracking-wide text-[#1E3A5F]`}
                  >
                    {item.label}
                  </span>
                  <svg
                    className={`w-4 h-4 ${
                      active ? "text-[#2E6F40]" : "text-slate-400"
                    }`}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M5 12h14" />
                    <path d="m12 5 7 7-7 7" />
                  </svg>
                </div>
              </button>
            );
          })}
        </nav>

        {statusMsg && (
          <div
            className={`px-5 py-4 rounded-2xl border text-sm lg:text-base font-semibold ${
              statusMsg.toLowerCase().includes("blocked") ||
              statusMsg.toLowerCase().includes("insufficient") ||
              statusMsg.toLowerCase().includes("exceed") ||
              statusMsg.toLowerCase().includes("cannot also") ||
              statusMsg.toLowerCase().includes("at least") ||
              statusMsg.toLowerCase().includes("full") ||
              statusMsg.toLowerCase().includes("permission denied")
                ? "bg-red-50 border-red-300 text-red-700"
                : "bg-[#F3F8F5] border-[#2E6F40]/30 text-[#2E6F40]"
            }`}
          >
            {statusMsg}
          </div>
        )}

        <section className="w-full min-h-[520px]">
          {effectiveTab === "squad" && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(30,58,95,0.03)]">
                <div className="px-5 lg:px-7 py-4 lg:py-5 bg-[#F3F8F5] border-b border-slate-200 flex items-center justify-between">
                  <div>
                    <h2
                      className={`${oswald.className} text-xl lg:text-2xl font-bold uppercase tracking-wide text-[#1E3A5F]`}
                    >
                      Franchise Squad Overview
                    </h2>
                    <p className="text-xs lg:text-sm text-slate-500 mt-0.5">
                      Real-time purse balance and squad composition
                    </p>
                  </div>
                  <span className="text-xs font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-white border border-[#2E6F40]/25 text-[#2E6F40]">
                    Live Sync
                  </span>
                </div>

                <div className="p-5 lg:p-7 space-y-6">
                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5 lg:gap-4">
                    <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 p-4">
                      <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Purse Left
                      </div>
                      <div className="text-xl lg:text-2xl font-bold text-[#2E6F40] mt-1">
                        {myTeam ? myTeam.remainingPurse : 0} Cr
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 p-4">
                      <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Total Spent
                      </div>
                      <div className="text-xl lg:text-2xl font-bold text-[#1E3A5F] mt-1">
                        {spentCr} Cr
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 p-4">
                      <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Squad Size
                      </div>
                      <div className="text-xl lg:text-2xl font-bold text-[#1E3A5F] mt-1">
                        {myTeam ? myTeam.players.length : 0}/25
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 p-4">
                      <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        IND / OS
                      </div>
                      <div className="text-xl lg:text-2xl font-bold text-[#1E3A5F] mt-1">
                        {indianCount} / {overseasCount}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 p-4 col-span-2 lg:col-span-1">
                      <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Top Buy
                      </div>
                      <div className="text-base font-bold text-[#1E3A5F] mt-1.5 truncate">
                        {topBuy ? `${topBuy.name} (${topBuy.priceCr} Cr)` : "—"}
                      </div>
                    </div>
                  </div>

                  <div className="pt-5 border-t border-slate-100">
                    <div className="flex items-center justify-between gap-2 mb-3.5">
                      <span className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">
                        Filter Squad by Role
                      </span>
                      {roleFilter !== "ALL" && (
                        <button
                          type="button"
                          onClick={() => setRoleFilter("ALL")}
                          className="text-xs font-bold uppercase tracking-wider text-[#2E6F40] hover:underline"
                        >
                          Reset Filter
                        </button>
                      )}
                    </div>

                    <div
                      role="tablist"
                      aria-label="Filter players by role"
                      className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 bg-[#F8FAF9] border border-slate-200 rounded-2xl p-2"
                    >
                      {(
                        [
                          {
                            id: "ALL" as const,
                            label: "All Players",
                            count: myTeam ? myTeam.players.length : 0,
                          },
                          ...ROLE_LIST.map((role) => ({
                            id: role,
                            label: role,
                            count: myTeam
                              ? myTeam.players.filter((p) => p.role === role)
                                  .length
                              : 0,
                          })),
                        ] as const
                      ).map((item) => {
                        const active = roleFilter === item.id;
                        const isLastOdd = item.id === "Wicketkeeper";
                        return (
                          <button
                            key={item.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() =>
                              setRoleFilter(
                                active && item.id !== "ALL" ? "ALL" : item.id
                              )
                            }
                            className={`relative flex items-center justify-between gap-2.5 px-4 py-3 rounded-xl border text-left transition-all duration-150 ${
                              isLastOdd ? "col-span-2 sm:col-span-1" : ""
                            } ${
                              active
                                ? "bg-white border-[#2E6F40] text-[#1E3A5F] shadow-[0_4px_14px_rgba(46,111,64,0.10)]"
                                : "bg-white/75 border-slate-200/80 text-slate-600 hover:bg-white hover:border-slate-300 hover:text-[#1E3A5F]"
                            }`}
                          >
                            <span
                              className={`text-xs lg:text-sm tracking-tight truncate ${
                                active ? "font-bold" : "font-semibold"
                              }`}
                            >
                              {item.label}
                            </span>
                            <span
                              className={`min-w-[26px] h-6 px-2 inline-flex items-center justify-center rounded-lg text-xs font-bold tabular-nums shrink-0 ${
                                active
                                  ? "bg-[#2E6F40] text-white"
                                  : item.count > 0
                                  ? "bg-[#F3F8F5] text-[#2E6F40] border border-[#2E6F40]/25"
                                  : "bg-slate-100 text-slate-400"
                              }`}
                            >
                              {item.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 lg:hidden">
                {filteredPlayers.map((p, idx) => (
                  <div
                    key={p.id}
                    className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-400">
                        #{String(idx + 1).padStart(2, "0")} · {p.role}
                      </div>
                      <div className="font-bold text-base text-[#1E3A5F] truncate mt-0.5">
                        {p.name}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {p.country} · {p.isOverseas ? "Overseas" : "Indian"}
                      </div>
                    </div>
                    <div className="text-lg font-bold text-[#2E6F40] shrink-0">
                      {p.priceCr} Cr
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden lg:block bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(30,58,95,0.03)]">
                <div className="px-7 py-5 bg-[#F8FAF9] border-b border-slate-200 flex items-center justify-between">
                  <h3
                    className={`${oswald.className} text-xl font-bold uppercase tracking-wide text-[#1E3A5F]`}
                  >
                    {roleFilter === "ALL"
                      ? "Official Squad Roster"
                      : `${roleFilter}s Roster`}
                  </h3>
                  <span className="px-3.5 py-1 rounded-full bg-[#F3F8F5] border border-[#2E6F40]/25 text-xs font-bold uppercase tracking-wider text-[#2E6F40]">
                    {filteredPlayers.length}{" "}
                    {filteredPlayers.length === 1 ? "Player" : "Players"}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-[#F3F8F5] text-[#1E3A5F] border-b border-slate-200 text-xs font-bold uppercase tracking-wider">
                      <tr>
                        <th className="px-6 py-4 w-16">#</th>
                        <th className="px-6 py-4">Player Name</th>
                        <th className="px-6 py-4">Role</th>
                        <th className="px-6 py-4">Country / Type</th>
                        <th className="px-6 py-4">Acquired On</th>
                        <th className="px-6 py-4 text-right">Sold Price</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPlayers.length > 0 ? (
                        filteredPlayers.map((p, idx) => (
                          <tr key={p.id} className="hover:bg-[#F8FAF9]">
                            <td className="px-6 py-4 font-bold text-slate-400">
                              {String(idx + 1).padStart(2, "0")}
                            </td>
                            <td className="px-6 py-4 font-bold text-[#1E3A5F]">
                              {p.name}
                            </td>
                            <td className="px-6 py-4">
                              <span className="px-3 py-1 rounded-md text-xs font-semibold bg-[#F8FAF9] border border-slate-200 text-[#1E3A5F]">
                                {p.role}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-slate-700">
                              {p.country} ·{" "}
                              <span className="font-semibold text-[#2E6F40]">
                                {p.isOverseas ? "Overseas" : "Indian"}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-xs text-slate-500">
                              {p.addedAt
                                ? new Date(p.addedAt).toLocaleString("en-IN", {
                                    day: "2-digit",
                                    month: "short",
                                    year: "numeric",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    hour12: true,
                                  })
                                : "—"}
                            </td>
                            <td className="px-6 py-4 text-right font-bold text-[#2E6F40]">
                              {p.priceCr} Cr
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td
                            colSpan={6}
                            className="px-6 py-14 text-center text-slate-400"
                          >
                            No players found for this filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {effectiveTab === "teams" && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(30,58,95,0.03)]">
                <div className="px-5 lg:px-7 py-4 lg:py-5 bg-[#F3F8F5] border-b border-slate-200 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                  <div>
                    <h2
                      className={`${oswald.className} text-xl lg:text-2xl font-bold uppercase tracking-wide text-[#1E3A5F]`}
                    >
                      Franchise Directory
                    </h2>
                    <p className="text-xs lg:text-sm text-slate-500 mt-0.5">
                      Select a franchise to inspect purse balances, full squad,
                      and recent Playing 11
                    </p>
                  </div>

                  {otherTeams.length > 0 && (
                    <div className="w-full md:w-72 shrink-0">
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                        Choose Team
                      </label>
                      <select
                        value={inspectedTeam?.id ?? ""}
                        onChange={(e) => {
                          setInspectTeamId(e.target.value);
                          setInspectRoleFilter("ALL");
                        }}
                        className="w-full h-10 px-3.5 border border-slate-300 rounded-xl text-sm font-semibold text-[#1E3A5F] bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      >
                        {otherTeams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.shortName ? `${t.shortName} — ` : ""}
                            {t.name} ({t.remainingPurse} Cr left)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {otherTeams.length > 0 ? (
                  <div className="p-5 lg:p-7 space-y-6">
                    <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
                      {otherTeams.map((t) => {
                        const active = inspectedTeam?.id === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              setInspectTeamId(t.id);
                              setInspectRoleFilter("ALL");
                            }}
                            className={`shrink-0 flex items-center gap-2.5 px-4 py-2.5 rounded-xl border text-left transition ${
                              active
                                ? "bg-[#F3F8F5] border-[#2E6F40] text-[#1E3A5F] shadow-xs"
                                : "bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:text-[#1E3A5F]"
                            }`}
                          >
                            <div className="w-7 h-7 rounded-full border border-slate-200 bg-[#1E3A5F] text-white overflow-hidden flex items-center justify-center shrink-0">
                              {t.logoUrl ? (
                                <img
                                  src={t.logoUrl}
                                  alt={t.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span
                                  className={`${oswald.className} text-[10px] font-bold`}
                                >
                                  {getTeamInitials(t.name, t.shortName)}
                                </span>
                              )}
                            </div>
                            <div>
                              <div className="text-xs font-bold leading-none">
                                {t.shortName || t.name}
                              </div>
                              <div className="text-[10px] text-[#2E6F40] font-semibold mt-0.5 tabular-nums">
                                {t.remainingPurse} Cr left
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {inspectedTeam && (
                      <>
                        <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-5 space-y-5">
                          <div className="flex flex-wrap items-center justify-between gap-4">
                            <div className="flex items-center gap-3.5 min-w-0">
                              <div className="w-14 h-14 rounded-full border-2 border-[#2E6F40]/30 bg-[#1E3A5F] text-white overflow-hidden flex items-center justify-center shrink-0">
                                {inspectedTeam.logoUrl ? (
                                  <img
                                    src={inspectedTeam.logoUrl}
                                    alt={inspectedTeam.name}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <span
                                    className={`${oswald.className} text-base font-bold`}
                                  >
                                    {getTeamInitials(
                                      inspectedTeam.name,
                                      inspectedTeam.shortName
                                    )}
                                  </span>
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <h3
                                    className={`${oswald.className} text-2xl font-bold uppercase text-[#1E3A5F] truncate`}
                                  >
                                    {inspectedTeam.name}
                                  </h3>
                                  {inspectedTeam.shortName && (
                                    <span className="px-2.5 py-0.5 rounded-md bg-white border border-[#2E6F40]/30 text-[11px] font-bold uppercase text-[#2E6F40]">
                                      {inspectedTeam.shortName}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-500 mt-0.5">
                                  Owner: {inspectedTeam.ownerName}
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
                            <div className="rounded-xl bg-white border border-slate-200 p-4">
                              <div className="text-[11px] font-bold uppercase text-slate-500">
                                Total Purse
                              </div>
                              <div className="text-xl font-bold text-[#1E3A5F] mt-1 tabular-nums">
                                {inspectedTeam.totalPurse} Cr
                              </div>
                            </div>
                            <div className="rounded-xl bg-white border border-slate-200 p-4">
                              <div className="text-[11px] font-bold uppercase text-slate-500">
                                Remaining Purse
                              </div>
                              <div className="text-xl font-bold text-[#2E6F40] mt-1 tabular-nums">
                                {inspectedTeam.remainingPurse} Cr
                              </div>
                            </div>
                            <div className="rounded-xl bg-white border border-slate-200 p-4">
                              <div className="text-[11px] font-bold uppercase text-slate-500">
                                Total Spent
                              </div>
                              <div className="text-xl font-bold text-[#1E3A5F] mt-1 tabular-nums">
                                {inspectedSpentCr} Cr
                              </div>
                            </div>
                            <div className="rounded-xl bg-white border border-slate-200 p-4">
                              <div className="text-[11px] font-bold uppercase text-slate-500">
                                Squad Size
                              </div>
                              <div className="text-xl font-bold text-[#1E3A5F] mt-1 tabular-nums">
                                {inspectedTeam.players.length} / 25
                              </div>
                            </div>
                            <div className="rounded-xl bg-white border border-slate-200 p-4 col-span-2 lg:col-span-1">
                              <div className="text-[11px] font-bold uppercase text-slate-500">
                                Overseas
                              </div>
                              <div className="text-xl font-bold text-[#1E3A5F] mt-1 tabular-nums">
                                {inspectedOverseasCount} / 8
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="grid lg:grid-cols-12 gap-6 items-start">
                          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden">
                            <div className="px-5 py-4 bg-[#F8FAF9] border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                              <h4
                                className={`${oswald.className} text-lg font-bold uppercase text-[#1E3A5F]`}
                              >
                                Players List ({inspectedPlayers.length})
                              </h4>
                              <div className="flex flex-wrap gap-1.5">
                                {(["ALL", ...ROLE_LIST] as const).map((r) => (
                                  <button
                                    key={r}
                                    type="button"
                                    onClick={() => setInspectRoleFilter(r)}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase border transition ${
                                      inspectRoleFilter === r
                                        ? "bg-[#2E6F40] border-[#2E6F40] text-white"
                                        : "bg-white border-slate-200 text-slate-600 hover:text-[#1E3A5F]"
                                    }`}
                                  >
                                    {r === "ALL" ? "All" : r}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {inspectedPlayers.length > 0 ? (
                              <div className="overflow-x-auto">
                                <table className="w-full text-sm text-left">
                                  <thead className="bg-[#F3F8F5] text-[#1E3A5F] border-b border-slate-200 text-xs font-bold uppercase">
                                    <tr>
                                      <th className="px-4 py-3 w-12">#</th>
                                      <th className="px-4 py-3">Player</th>
                                      <th className="px-4 py-3">Role</th>
                                      <th className="px-4 py-3">Type</th>
                                      <th className="px-4 py-3 text-right">
                                        Price
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {inspectedPlayers.map((p, idx) => (
                                      <tr
                                        key={p.id}
                                        className="hover:bg-[#F8FAF9]"
                                      >
                                        <td className="px-4 py-3 text-xs font-bold text-slate-400">
                                          {String(idx + 1).padStart(2, "0")}
                                        </td>
                                        <td className="px-4 py-3 font-bold text-[#1E3A5F]">
                                          {p.name}
                                        </td>
                                        <td className="px-4 py-3 text-xs text-slate-600">
                                          {p.role}
                                        </td>
                                        <td className="px-4 py-3 text-xs">
                                          <span
                                            className={`px-2 py-0.5 rounded font-bold uppercase ${
                                              p.isOverseas
                                                ? "bg-amber-50 text-amber-700 border border-amber-200"
                                                : "bg-[#F3F8F5] text-[#2E6F40]"
                                            }`}
                                          >
                                            {p.isOverseas ? "OS" : "IND"}
                                          </span>
                                        </td>
                                        <td className="px-4 py-3 text-right font-bold text-[#2E6F40] tabular-nums">
                                          {p.priceCr} Cr
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <div className="p-10 text-center text-sm text-slate-400">
                                No players in this franchise for the selected
                                filter.
                              </div>
                            )}
                          </div>

                          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden">
                            <div className="px-5 py-4 bg-[#F8FAF9] border-b border-slate-200 flex items-center justify-between gap-2">
                              <div>
                                <h4
                                  className={`${oswald.className} text-lg font-bold uppercase text-[#1E3A5F]`}
                                >
                                  Recent Playing 11
                                </h4>
                                <p className="text-[11px] text-slate-500">
                                  {inspectedP11?.submittedAt
                                    ? `Filed ${new Date(
                                        inspectedP11.submittedAt
                                      ).toLocaleString("en-IN", {
                                        day: "2-digit",
                                        month: "short",
                                        hour: "2-digit",
                                        minute: "2-digit",
                                        hour12: true,
                                      })}`
                                    : "Latest submitted match-day lineup"}
                                </p>
                              </div>
                              {inspectedP11Roster.length > 0 && (
                                <span className="px-2.5 py-0.5 rounded-full bg-[#F3F8F5] border border-[#2E6F40]/30 text-[11px] font-bold text-[#2E6F40]">
                                  {inspectedP11Roster.length} XI
                                </span>
                              )}
                            </div>

                            {inspectedP11 && inspectedP11Roster.length > 0 ? (
                              <div className="p-4 space-y-3">
                                <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
                                  <span className="px-2.5 py-1 rounded-lg bg-[#2E6F40] text-white">
                                    C:{" "}
                                    {inspectedP11.captainName ||
                                      inspectedTeam.players.find(
                                        (p) => p.id === inspectedP11.captainId
                                      )?.name ||
                                      "—"}
                                  </span>
                                  <span className="px-2.5 py-1 rounded-lg bg-[#F3F8F5] border border-[#2E6F40]/30 text-[#2E6F40]">
                                    VC:{" "}
                                    {inspectedP11.viceCaptainName ||
                                      inspectedTeam.players.find(
                                        (p) =>
                                          p.id === inspectedP11.viceCaptainId
                                      )?.name ||
                                      "—"}
                                  </span>
                                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-[#1E3A5F]">
                                    WK:{" "}
                                    {inspectedP11.wicketkeeperName ||
                                      inspectedTeam.players.find(
                                        (p) =>
                                          p.id === inspectedP11.wicketkeeperId
                                      )?.name ||
                                      "—"}
                                  </span>
                                </div>

                                <ol className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                                  {inspectedP11Roster.map((p, idx) => (
                                    <li
                                      key={`${p.id}-${idx}`}
                                      className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs bg-white"
                                    >
                                      <div className="min-w-0">
                                        <span className="font-bold text-slate-400 mr-2 tabular-nums">
                                          {String(idx + 1).padStart(2, "0")}.
                                        </span>
                                        <span className="font-bold text-[#1E3A5F]">
                                          {p.name}
                                        </span>
                                        <span className="text-slate-500 ml-1.5">
                                          · {p.role}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-1 shrink-0">
                                        {p.id === inspectedP11.captainId && (
                                          <span className="px-1.5 py-0.5 rounded bg-[#2E6F40] text-white text-[10px] font-bold">
                                            C
                                          </span>
                                        )}
                                        {p.id === inspectedP11.viceCaptainId && (
                                          <span className="px-1.5 py-0.5 rounded bg-[#F3F8F5] border border-[#2E6F40]/30 text-[#2E6F40] text-[10px] font-bold">
                                            VC
                                          </span>
                                        )}
                                        {p.id ===
                                          inspectedP11.wicketkeeperId && (
                                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[#1E3A5F] text-[10px] font-bold">
                                            WK
                                          </span>
                                        )}
                                        {p.isOverseas && (
                                          <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px] font-bold">
                                            OS
                                          </span>
                                        )}
                                      </div>
                                    </li>
                                  ))}
                                </ol>
                              </div>
                            ) : (
                              <div className="p-10 text-center text-sm text-slate-400">
                                No recent Playing 11 submitted by this team yet.
                              </div>
                            )}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="p-12 text-center text-sm text-slate-400">
                    No other franchises registered yet.
                  </div>
                )}
              </div>
            </div>
          )}

          {effectiveTab === "trading" && isTradeActive && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_24px_rgba(30,58,95,0.04)]">
                <div className="h-1.5 w-full bg-[#2E6F40]" />
                <div className="px-5 lg:px-7 py-4 bg-[#F8FAF9] border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <h2
                      className={`${oswald.className} text-xl lg:text-2xl font-bold uppercase tracking-wide text-[#1E3A5F]`}
                    >
                      Trading Control Room
                    </h2>
                    <span className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-[#F3F8F5] border border-[#2E6F40]/30 text-[#2E6F40]">
                      {tradingStatus}
                    </span>
                  </div>
                  <span className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-white border border-slate-200 text-[#1E3A5F]">
                    Purse Cap: {MAX_PURSE_CAP_CR} Cr Max
                  </span>
                </div>

                <div className="p-5 lg:p-7 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-[#2E6F40]">
                      {tradeExpired
                        ? "Window Closed"
                        : settings.tradeFrozen
                        ? "Trading Paused"
                        : tradeUpcoming
                        ? "Starts In"
                        : "Time Remaining"}
                    </div>
                    <p className="text-sm lg:text-base font-medium text-[#1E3A5F] mt-1">
                      {tradeExpired
                        ? `Closed on ${formatDateTime(settings.tradeEndIso)}.`
                        : settings.tradeFrozen
                        ? "Paused by admin."
                        : tradeUpcoming
                        ? `Opens on ${formatDateTime(settings.tradeStartIso)}.`
                        : `Closes on ${formatDateTime(settings.tradeEndIso)}.`}
                    </p>
                  </div>

                  <div className="grid grid-cols-4 gap-2.5 shrink-0">
                    {[
                      { label: "Days", value: tradeCountdown.days },
                      { label: "Hours", value: tradeCountdown.hours },
                      { label: "Mins", value: tradeCountdown.minutes },
                      { label: "Secs", value: tradeCountdown.seconds },
                    ].map((unit) => (
                      <div
                        key={unit.label}
                        className="rounded-xl bg-[#F8FAF9] border border-slate-200 px-3 py-3 text-center"
                      >
                        <div
                          className={`${oswald.className} text-2xl lg:text-3xl font-bold tabular-nums text-[#1E3A5F] leading-none`}
                        >
                          {unit.value}
                        </div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mt-1">
                          {unit.label}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <form
                onSubmit={sendTradeRequest}
                className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_24px_rgba(30,58,95,0.04)]"
              >
                <div className="h-1 w-full bg-[#2E6F40]" />
                <div className="px-5 lg:px-7 py-4 bg-[#F8FAF9] border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3
                      className={`${oswald.className} text-xl lg:text-2xl font-bold uppercase tracking-wide text-[#1E3A5F] leading-none`}
                    >
                      Send Official Trade Request
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      Formal transfer docket ·{" "}
                      <span className="font-semibold text-[#2E6F40] tabular-nums">
                        {TRADE_MODE_META[tradeMode].formula}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-bold tabular-nums">
                    <span className="px-3 py-1 rounded-lg bg-white border border-slate-200 text-[#1E3A5F]">
                      Purse: {myTeam?.remainingPurse ?? 0} / {myPurseCap} Cr
                    </span>
                    <span className="px-3 py-1 rounded-lg bg-[#F3F8F5] border border-[#2E6F40]/25 text-[#2E6F40]">
                      {myTeam?.players.length ?? 0}/25 Squad
                    </span>
                  </div>
                </div>

                {tradeLive && amIPermittedToTrade && tradePartners.length > 0 ? (
                  <div className="p-5 lg:p-7 space-y-6">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                      {TRADE_MODES.map((modeKey) => {
                        const meta = TRADE_MODE_META[modeKey];
                        const active = tradeMode === modeKey;
                        return (
                          <button
                            key={modeKey}
                            type="button"
                            onClick={() => {
                              setTradeMode(modeKey);
                              setMyCashCr("");
                              setTheirCashCr("");
                              if (
                                modeKey === "player_to_player" ||
                                modeKey === "player_and_money_to_player"
                              ) {
                                setTheirPlayerIds((prev) => prev.slice(0, 1));
                              }
                            }}
                            className={`group relative overflow-hidden rounded-xl border px-4 py-3 text-left transition-all flex flex-col justify-between min-h-[76px] ${
                              active
                                ? "bg-white border-[#2E6F40] text-[#1E3A5F] shadow-[0_6px_18px_rgba(46,111,64,0.10)] ring-1 ring-[#2E6F40]/20"
                                : "bg-[#F8FAF9] border-slate-200 text-slate-600 hover:bg-white hover:border-[#2E6F40]/40 hover:text-[#1E3A5F]"
                            }`}
                          >
                            <span
                              className={`absolute left-0 right-0 bottom-0 h-0.5 transition-colors ${
                                active ? "bg-[#2E6F40]" : "bg-transparent"
                              }`}
                            />
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-[10px] font-bold tracking-[0.18em] uppercase tabular-nums ${
                                  active ? "text-[#2E6F40]" : "text-slate-400"
                                }`}
                              >
                                {meta.code}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold tabular-nums border ${
                                  active
                                    ? "bg-[#F3F8F5] border-[#2E6F40]/30 text-[#2E6F40]"
                                    : "bg-white border-slate-200 text-slate-500"
                                }`}
                              >
                                {meta.formula}
                              </span>
                            </div>
                            <div className="text-xs lg:text-sm font-bold tracking-tight mt-2 truncate">
                              {meta.label}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid lg:grid-cols-12 gap-5 items-start">
                      <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-[#F8FAF9]/60 p-4 space-y-3.5">
                        <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#2E6F40]">
                            Your Offer · {myTeam?.shortName || myTeam?.name}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                            {myTeam?.remainingPurse ?? 0} / {myPurseCap} Cr
                          </span>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                            Player You Give
                          </label>
                          <select
                            required
                            value={myPlayerId}
                            onChange={(e) => setMyPlayerId(e.target.value)}
                            className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm text-[#1E3A5F] bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                          >
                            <option value="">Select player from squad</option>
                            {myTeam?.players.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} · {p.role} ({p.priceCr} Cr)
                              </option>
                            ))}
                          </select>
                        </div>

                        {modeNeedsMyCash && (
                          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                              <span>Purse Cash Offered (Cr)</span>
                              <span className="text-[#2E6F40] tabular-nums">
                                Max Allowed: {maxMyCashAllowed} Cr
                              </span>
                            </div>
                            <input
                              required
                              type="number"
                              inputMode="decimal"
                              step="0.01"
                              min="0.01"
                              max={maxMyCashAllowed}
                              value={myCashCr}
                              onChange={(e) => setMyCashCr(e.target.value)}
                              placeholder={`0.00 (up to ${maxMyCashAllowed} Cr)`}
                              className={`w-full h-11 px-3.5 border-2 rounded-xl text-sm font-semibold text-[#1E3A5F] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none transition ${
                                myCashError
                                  ? "border-red-400 bg-red-50/40 focus:ring-2 focus:ring-red-200"
                                  : "border-slate-300 bg-[#F8FAF9] focus:bg-white focus:border-[#2E6F40] focus:ring-2 focus:ring-[#2E6F40]/20"
                              }`}
                            />
                            {myCashError ? (
                              <p className="text-xs font-semibold text-red-600">
                                {myCashError}
                              </p>
                            ) : (
                              <p className="text-[11px] text-slate-500">
                                Both franchises must stay between 0 Cr and{" "}
                                {MAX_PURSE_CAP_CR} Cr after the trade.
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-[#F8FAF9]/60 p-4 space-y-3.5">
                        <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#1E3A5F]">
                            Target Franchise & Requested Players
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                            {partnerTeam
                              ? `${theirPlayerIds.length} Selected · ${partnerTeam.remainingPurse} / ${partnerPurseCap} Cr`
                              : "Select Team"}
                          </span>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                            Target Franchise
                          </label>
                          <select
                            required
                            value={partnerTeamId}
                            onChange={(e) => {
                              setPartnerTeamId(e.target.value);
                              setTheirPlayerIds([]);
                            }}
                            className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm text-[#1E3A5F] bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                          >
                            <option value="">Select franchise</option>
                            {tradePartners.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.shortName ? `${t.shortName} — ` : ""}
                                {t.name} ({t.remainingPurse} Cr left)
                              </option>
                            ))}
                          </select>
                        </div>

                        {partnerTeam ? (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-600">
                              <span>
                                {modeNeedsMultiTheir
                                  ? "Select Multiple Players (2 or more)"
                                  : "Select 1 Player"}
                              </span>
                              {theirPlayerIds.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setTheirPlayerIds([])}
                                  className="text-[#2E6F40] hover:underline"
                                >
                                  Clear
                                </button>
                              )}
                            </div>

                            <div className="grid sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto p-2 rounded-xl border border-slate-200 bg-white">
                              {partnerTeam.players.map((p) => {
                                const picked = theirPlayerIds.includes(p.id);
                                return (
                                  <button
                                    key={p.id}
                                    type="button"
                                    onClick={() =>
                                      toggleTheirPlayer(
                                        p.id,
                                        modeNeedsMultiTheir
                                      )
                                    }
                                    className={`px-3.5 py-2.5 rounded-lg border text-left flex items-center justify-between gap-2 transition ${
                                      picked
                                        ? "bg-[#F3F8F5] border-[#2E6F40] text-[#1E3A5F]"
                                        : "bg-[#F8FAF9] border-slate-200 text-slate-700 hover:border-slate-300"
                                    }`}
                                  >
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold truncate">
                                        {p.name}
                                      </div>
                                      <div className="text-[10px] text-slate-500">
                                        {p.role} · {p.priceCr} Cr
                                      </div>
                                    </div>
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                                        picked
                                          ? "bg-[#2E6F40] text-white"
                                          : "bg-white border border-slate-200 text-slate-500"
                                      }`}
                                    >
                                      {picked ? "Picked" : "Add"}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          <div className="rounded-xl border border-dashed border-slate-200 bg-white py-8 text-center text-xs text-slate-400">
                            Select a target franchise above to pick players.
                          </div>
                        )}

                        {modeNeedsTheirCash && (
                          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                              <span>Purse Cash Requested (Cr)</span>
                              <span className="text-[#2E6F40] tabular-nums">
                                Max Allowed: {maxTheirCashAllowed} Cr
                              </span>
                            </div>
                            <input
                              required
                              type="number"
                              inputMode="decimal"
                              step="0.01"
                              min="0.01"
                              max={maxTheirCashAllowed}
                              value={theirCashCr}
                              onChange={(e) => setTheirCashCr(e.target.value)}
                              placeholder={`0.00 (up to ${maxTheirCashAllowed} Cr)`}
                              className={`w-full h-11 px-3.5 border-2 rounded-xl text-sm font-semibold text-[#1E3A5F] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none transition ${
                                theirCashError
                                  ? "border-red-400 bg-red-50/40 focus:ring-2 focus:ring-red-200"
                                  : "border-slate-300 bg-[#F8FAF9] focus:bg-white focus:border-[#2E6F40] focus:ring-2 focus:ring-[#2E6F40]/20"
                              }`}
                            />
                            {theirCashError ? (
                              <p className="text-xs font-semibold text-red-600">
                                {theirCashError}
                              </p>
                            ) : (
                              <p className="text-[11px] text-slate-500">
                                Both franchises must stay between 0 Cr and{" "}
                                {MAX_PURSE_CAP_CR} Cr after the trade.
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] overflow-hidden">
                      <div className="px-4 py-3 bg-[#F3F8F5] border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold uppercase tracking-[0.14em] text-[#1E3A5F]">
                            Docket Summary:
                          </span>
                          <span className="font-semibold text-[#2E6F40]">
                            {[
                              selectedMyPlayer?.name || "My Player",
                              modeNeedsMyCash && myCashCr
                                ? `${myCashCr} Cr`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" + ")}
                          </span>
                          <span className="font-bold text-slate-400">→</span>
                          <span className="font-semibold text-[#1E3A5F]">
                            {partnerTeam?.shortName ||
                              partnerTeam?.name ||
                              "Target"}
                          </span>
                          <span>for</span>
                          <span className="font-semibold text-[#1E3A5F]">
                            {[
                              selectedTheirNames.length > 0
                                ? selectedTheirNames.join(" + ")
                                : "Requested Players",
                              modeNeedsTheirCash && theirCashCr
                                ? `${theirCashCr} Cr`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" + ")}
                          </span>
                        </div>
                        <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
                          {tradeMessage.length} / 300
                        </span>
                      </div>

                      <div className="p-4">
                        <label
                          htmlFor="trade-message-box"
                          className="block text-[11px] font-bold uppercase tracking-[0.14em] text-slate-600 mb-2"
                        >
                          Official Trade Note / Negotiation Message
                        </label>
                        <textarea
                          id="trade-message-box"
                          rows={4}
                          maxLength={300}
                          value={tradeMessage}
                          onChange={(e) => setTradeMessage(e.target.value)}
                          placeholder="Write your official trade terms, counter-offer reasoning, or purse notes for the opposing franchise owner..."
                          className="w-full min-h-[120px] px-4 py-3.5 border border-slate-300 rounded-xl text-sm text-[#1E3A5F] bg-white leading-relaxed resize-y focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1 border-t border-slate-100">
                      <span className="text-xs text-slate-500">
                        Counterparty receives options to Accept Deal, Reject Deal,
                        or Deal Back.
                      </span>
                      <button
                        type="submit"
                        disabled={Boolean(myCashError || theirCashError)}
                        className="h-11 px-7 bg-[#2E6F40] hover:bg-[#255a34] disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold uppercase tracking-wider transition shrink-0"
                      >
                        Send Trade Request
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-10 text-center text-sm text-slate-500">
                    Trading is currently locked or not permitted for your team.
                  </div>
                )}
              </form>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(30,58,95,0.03)]">
                <div className="px-5 lg:px-7 py-4 bg-[#F8FAF9] border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3
                      className={`${oswald.className} text-xl font-bold uppercase tracking-wide text-[#1E3A5F]`}
                    >
                      Trade Requests Desk
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Accept Deal, Reject Deal, or Deal Back with a custom
                      counter-offer
                    </p>
                  </div>

                  <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1 gap-1">
                    <button
                      type="button"
                      onClick={() => setTradeFilterView("incoming")}
                      className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition ${
                        tradeFilterView === "incoming"
                          ? "bg-[#2E6F40] text-white"
                          : "text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      Incoming ({incomingTrades.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTradeFilterView("sent")}
                      className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition ${
                        tradeFilterView === "sent"
                          ? "bg-[#2E6F40] text-white"
                          : "text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      Sent ({sentTrades.length})
                    </button>
                  </div>
                </div>

                <div className="p-5 lg:p-7 space-y-4">
                  {visibleProposals.length > 0 ? (
                    visibleProposals.map((proposal) => {
                      const isIncoming = proposal.toTeamId === myTeamId;
                      const isActionable =
                        isIncoming &&
                        (proposal.status === "pending" ||
                          proposal.status === "countered") &&
                        tradeLive;
                      const isCountering = counteringTradeId === proposal.id;
                      const counterpartyTeam = teams.find(
                        (t) => t.id === proposal.fromTeamId
                      );

                      const statusStyles: Record<TradeStatus, string> = {
                        pending:
                          "bg-[#F3F8F5] border-[#2E6F40]/30 text-[#2E6F40]",
                        countered:
                          "bg-amber-50 border-amber-300 text-amber-700",
                        accepted:
                          "bg-emerald-50 border-emerald-300 text-emerald-800",
                        rejected: "bg-red-50 border-red-200 text-red-700",
                      };

                      return (
                        <article
                          key={proposal.id}
                          className="rounded-2xl border border-slate-200 bg-[#F8FAF9] overflow-hidden"
                        >
                          <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <span
                                className={`${oswald.className} text-lg font-bold uppercase text-[#1E3A5F]`}
                              >
                                {proposal.fromTeamShort || proposal.fromTeamName}{" "}
                                →{" "}
                                {proposal.toTeamShort || proposal.toTeamName}
                              </span>
                              <span className="px-2.5 py-0.5 rounded-md bg-[#F8FAF9] border border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                                {TRADE_MODE_META[proposal.mode]?.label ??
                                  proposal.mode}
                              </span>
                              {proposal.historyCount > 1 && (
                                <span className="text-[11px] font-semibold text-slate-400">
                                  Round #{proposal.historyCount}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2.5">
                              <span className="text-xs text-slate-400">
                                {new Date(proposal.updatedAt).toLocaleString(
                                  "en-IN",
                                  {
                                    day: "2-digit",
                                    month: "short",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    hour12: true,
                                  }
                                )}
                              </span>
                              <span
                                className={`px-3 py-0.5 rounded-full border text-[11px] font-bold uppercase tracking-wider ${
                                  statusStyles[proposal.status]
                                }`}
                              >
                                {proposal.status}
                              </span>
                            </div>
                          </div>

                          <div className="p-5 space-y-4">
                            <div className="grid sm:grid-cols-2 gap-3.5">
                              <div className="rounded-xl bg-white border border-slate-200 p-3.5">
                                <div className="text-[11px] font-bold uppercase tracking-wider text-[#2E6F40]">
                                  {proposal.fromTeamName} Gives
                                </div>
                                <div className="text-sm font-bold text-[#1E3A5F] mt-1">
                                  {[
                                    ...proposal.fromPlayerNames,
                                    proposal.fromCashCr > 0
                                      ? `${proposal.fromCashCr} Cr`
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(" + ") || "—"}
                                </div>
                              </div>

                              <div className="rounded-xl bg-white border border-slate-200 p-3.5">
                                <div className="text-[11px] font-bold uppercase tracking-wider text-[#1E3A5F]">
                                  {proposal.toTeamName} Gives
                                </div>
                                <div className="text-sm font-bold text-[#1E3A5F] mt-1">
                                  {[
                                    ...proposal.toPlayerNames,
                                    proposal.toCashCr > 0
                                      ? `${proposal.toCashCr} Cr`
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(" + ") || "—"}
                                </div>
                              </div>
                            </div>

                            {proposal.message && (
                              <div className="rounded-xl bg-white border border-slate-100 px-4 py-2.5 text-sm text-slate-700">
                                <span className="font-bold text-[#1E3A5F]">
                                  Note:{" "}
                                </span>
                                {proposal.message}
                              </div>
                            )}

                            {isActionable && (
                              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                                <button
                                  type="button"
                                  onClick={() => acceptTradeProposal(proposal)}
                                  className="h-10 px-5 rounded-xl bg-[#2E6F40] hover:bg-[#255a34] text-white text-xs font-bold uppercase tracking-wider transition"
                                >
                                  Accept Deal
                                </button>
                                <button
                                  type="button"
                                  onClick={() => rejectTradeProposal(proposal)}
                                  className="h-10 px-5 rounded-xl bg-white border border-red-200 text-red-600 hover:bg-red-50 text-xs font-bold uppercase tracking-wider transition"
                                >
                                  Reject Deal
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    isCountering
                                      ? setCounteringTradeId(null)
                                      : openCounterEditor(proposal)
                                  }
                                  className="h-10 px-5 rounded-xl bg-white border border-[#1E3A5F]/25 text-[#1E3A5F] hover:bg-[#F3F8F5] text-xs font-bold uppercase tracking-wider transition"
                                >
                                  {isCountering
                                    ? "Cancel Deal Back"
                                    : "Deal Back"}
                                </button>
                              </div>
                            )}

                            {isCountering && (
                              <div className="rounded-2xl border border-[#2E6F40]/35 bg-white p-4 lg:p-5 space-y-4">
                                <div className="text-xs font-bold uppercase tracking-wider text-[#2E6F40]">
                                  Propose Counter Deal to{" "}
                                  {proposal.fromTeamName}
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-1.5 bg-[#F8FAF9] border border-slate-200 rounded-xl p-1">
                                  {TRADE_MODES.map((m) => (
                                    <button
                                      key={m}
                                      type="button"
                                      onClick={() => setCounterMode(m)}
                                      className={`px-3 py-2 rounded-lg text-xs font-bold transition ${
                                        counterMode === m
                                          ? "bg-white border border-[#2E6F40] text-[#1E3A5F] shadow-2xs"
                                          : "text-slate-500 hover:text-[#1E3A5F]"
                                      }`}
                                    >
                                      {TRADE_MODE_META[m].label}
                                    </button>
                                  ))}
                                </div>

                                <div className="grid md:grid-cols-2 gap-4">
                                  <div className="space-y-2.5">
                                    <select
                                      value={counterMyPlayerId}
                                      onChange={(e) =>
                                        setCounterMyPlayerId(e.target.value)
                                      }
                                      className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white"
                                    >
                                      <option value="">
                                        My player to offer back
                                      </option>
                                      {myTeam?.players.map((p) => (
                                        <option key={p.id} value={p.id}>
                                          {p.name} ({p.role}, {p.priceCr} Cr)
                                        </option>
                                      ))}
                                    </select>

                                    {counterNeedsMyCash && (
                                      <input
                                        type="number"
                                        inputMode="decimal"
                                        step="0.01"
                                        min="0.01"
                                        value={counterMyCashCr}
                                        onChange={(e) =>
                                          setCounterMyCashCr(e.target.value)
                                        }
                                        placeholder="My cash offer (Cr)"
                                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                      />
                                    )}
                                  </div>

                                  <div className="space-y-2">
                                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                      Requested from {proposal.fromTeamName} (
                                      {counterTheirPlayerIds.length} selected)
                                    </div>
                                    <div className="grid sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto p-2 rounded-xl border border-slate-200 bg-[#F8FAF9]">
                                      {counterpartyTeam?.players.map((p) => {
                                        const picked =
                                          counterTheirPlayerIds.includes(p.id);
                                        return (
                                          <button
                                            key={p.id}
                                            type="button"
                                            onClick={() =>
                                              toggleCounterTheirPlayer(
                                                p.id,
                                                counterNeedsMultiTheir
                                              )
                                            }
                                            className={`px-3 py-2 rounded-lg border text-left text-xs font-semibold flex items-center justify-between gap-2 ${
                                              picked
                                                ? "bg-[#F3F8F5] border-[#2E6F40] text-[#1E3A5F]"
                                                : "bg-white border-slate-200 text-slate-600"
                                            }`}
                                          >
                                            <span className="truncate">
                                              {p.name}
                                            </span>
                                            <span className="text-[10px] font-bold">
                                              {picked ? "✓" : "+"}
                                            </span>
                                          </button>
                                        );
                                      })}
                                    </div>

                                    {counterNeedsTheirCash && (
                                      <input
                                        type="number"
                                        inputMode="decimal"
                                        step="0.01"
                                        min="0.01"
                                        value={counterTheirCashCr}
                                        onChange={(e) =>
                                          setCounterTheirCashCr(e.target.value)
                                        }
                                        placeholder="Requested cash (Cr)"
                                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                      />
                                    )}
                                  </div>
                                </div>

                                <textarea
                                  rows={3}
                                  value={counterMessage}
                                  onChange={(e) =>
                                    setCounterMessage(e.target.value)
                                  }
                                  placeholder="Counter deal message..."
                                  className="w-full min-h-[88px] px-4 py-3 border border-slate-300 rounded-xl text-sm bg-white resize-y focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                                />

                                <button
                                  type="button"
                                  onClick={() => submitDealBack(proposal)}
                                  className="h-10 px-6 rounded-xl bg-[#2E6F40] hover:bg-[#255a34] text-white text-xs font-bold uppercase tracking-wider transition"
                                >
                                  Send Counter Deal
                                </button>
                              </div>
                            )}
                          </div>
                        </article>
                      );
                    })
                  ) : (
                    <div className="py-10 text-center text-sm text-slate-400">
                      No {tradeFilterView} trade requests yet.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {effectiveTab === "playing11" && isP11Active && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_24px_rgba(30,58,95,0.04)]">
                <div className="h-1.5 w-full bg-[#2E6F40]" />
                <div className="px-5 lg:px-7 py-4 bg-[#F8FAF9] border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 flex-wrap">
                    <h2
                      className={`${oswald.className} text-xl lg:text-2xl font-bold uppercase tracking-wide text-[#1E3A5F]`}
                    >
                      Official Playing 11 Submission
                    </h2>
                    <span className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-[#F3F8F5] border border-[#2E6F40]/30 text-[#2E6F40]">
                      {p11Status}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {savedSubmission && (
                      <span className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-[#2E6F40] text-white">
                        Lineup Filed
                      </span>
                    )}
                    {savedSubmission?.submittedAt && (
                      <span className="text-xs text-slate-500">
                        Filed{" "}
                        {new Date(savedSubmission.submittedAt).toLocaleString(
                          "en-IN",
                          {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                            hour12: true,
                          }
                        )}
                      </span>
                    )}
                  </div>
                </div>

                <div className="p-5 lg:p-7 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
                  <div className="space-y-3">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-[#2E6F40]">
                        {p11Live
                          ? "Time Remaining"
                          : p11Upcoming
                          ? "Starts In"
                          : "Submission Status"}
                      </div>
                      <p className="text-sm lg:text-base font-medium text-[#1E3A5F] mt-1">
                        {p11Live
                          ? `Select 11 players (max 4 OS) and assign C, VC, and WK before ${formatDateTime(p11EndIso)}.`
                          : "Submissions are currently closed."}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                      <span
                        className={`px-3 py-1 rounded-lg border tabular-nums ${
                          selectedIds.length === 11
                            ? "bg-[#F3F8F5] border-[#2E6F40]/35 text-[#2E6F40]"
                            : "bg-[#F8FAF9] border-slate-200 text-slate-600"
                        }`}
                      >
                        XI: {selectedIds.length}/11
                      </span>
                      <span
                        className={`px-3 py-1 rounded-lg border tabular-nums ${
                          xiOverseasCount <= 4
                            ? "bg-white border-slate-200 text-[#1E3A5F]"
                            : "bg-red-50 border-red-300 text-red-700"
                        }`}
                      >
                        OS: {xiOverseasCount}/4 · IND: {xiIndianCount}
                      </span>
                      <span
                        className={`px-3 py-1 rounded-lg border ${
                          captainId
                            ? "bg-[#F3F8F5] border-[#2E6F40]/35 text-[#2E6F40]"
                            : "bg-white border-slate-200 text-slate-400"
                        }`}
                      >
                        C: {captainId ? "Set" : "Pending"}
                      </span>
                      <span
                        className={`px-3 py-1 rounded-lg border ${
                          viceCaptainId
                            ? "bg-[#F3F8F5] border-[#2E6F40]/35 text-[#2E6F40]"
                            : "bg-white border-slate-200 text-slate-400"
                        }`}
                      >
                        VC: {viceCaptainId ? "Set" : "Pending"}
                      </span>
                      <span
                        className={`px-3 py-1 rounded-lg border ${
                          wicketkeeperId
                            ? "bg-[#F3F8F5] border-[#2E6F40]/35 text-[#2E6F40]"
                            : "bg-white border-slate-200 text-slate-400"
                        }`}
                      >
                        WK: {wicketkeeperId ? "Set" : "Pending"}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-2.5 shrink-0">
                    {[
                      { label: "Days", value: p11Countdown.days },
                      { label: "Hours", value: p11Countdown.hours },
                      { label: "Mins", value: p11Countdown.minutes },
                      { label: "Secs", value: p11Countdown.seconds },
                    ].map((unit) => (
                      <div
                        key={unit.label}
                        className="rounded-xl bg-[#F8FAF9] border border-slate-200 px-3 py-3 text-center"
                      >
                        <div
                          className={`${oswald.className} text-2xl lg:text-3xl font-bold tabular-nums text-[#1E3A5F] leading-none`}
                        >
                          {unit.value}
                        </div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mt-1">
                          {unit.label}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(30,58,95,0.03)]">
                  <div className="px-6 py-4 bg-[#F3F8F5] border-b border-slate-200 flex items-center justify-between gap-2">
                    <div>
                      <h3
                        className={`${oswald.className} text-lg font-bold uppercase tracking-wide text-[#1E3A5F]`}
                      >
                        Squad Selection Ledger
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Max 4 overseas players in Playing 11
                      </p>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-white border border-[#2E6F40]/25 text-xs font-bold tabular-nums text-[#2E6F40]">
                      {selectedIds.length} / 11
                    </span>
                  </div>

                  <div className="px-4 py-3 bg-[#F8FAF9] border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto">
                    {(["ALL", ...ROLE_LIST] as const).map((r) => {
                      const active = p11RoleFilter === r;
                      return (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setP11RoleFilter(r)}
                          className={`shrink-0 px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider border transition ${
                            active
                              ? "bg-[#2E6F40] border-[#2E6F40] text-white"
                              : "bg-white border-slate-200 text-slate-600 hover:text-[#1E3A5F]"
                          }`}
                        >
                          {r === "ALL" ? "All" : r}
                        </button>
                      );
                    })}
                  </div>

                  <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
                    {p11PickerPlayers.map((p) => {
                      const picked = selectedIds.includes(p.id);
                      const osBlocked =
                        !picked && p.isOverseas && xiOverseasCount >= 4;
                      const fullBlocked = !picked && selectedIds.length >= 11;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          disabled={!p11Live || osBlocked || fullBlocked}
                          onClick={() => toggleSelectForXI(p.id)}
                          className={`w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left transition ${
                            picked
                              ? "bg-[#F3F8F5]"
                              : "bg-white hover:bg-[#F8FAF9]"
                          } disabled:opacity-55`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-sm lg:text-base text-[#1E3A5F] truncate">
                                {p.name}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                  p.isOverseas
                                    ? "bg-amber-50 border border-amber-200 text-amber-700"
                                    : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                {p.isOverseas ? "OS" : "IND"}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              {p.role} · {p.country} · {p.priceCr} Cr
                            </div>
                          </div>
                          <span
                            className={`px-3.5 h-8 inline-flex items-center rounded-lg text-xs font-bold uppercase tracking-wider border shrink-0 ${
                              picked
                                ? "bg-[#2E6F40] border-[#2E6F40] text-white"
                                : "bg-white border-slate-300 text-slate-600"
                            }`}
                          >
                            {picked ? "Selected" : "Add"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(30,58,95,0.03)]">
                  <div className="px-6 py-4 bg-[#F8FAF9] border-b border-slate-200 flex items-center justify-between gap-2">
                    <div>
                      <h3
                        className={`${oswald.className} text-lg font-bold uppercase tracking-wide text-[#1E3A5F]`}
                      >
                        Official Match-Day Lineup Sheet
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Captain and Vice-Captain must differ; Wicketkeeper can
                        overlap with either
                      </p>
                    </div>
                    {p11Live && selectedIds.length > 0 && (
                      <button
                        type="button"
                        onClick={clearPlaying11}
                        className="text-xs font-bold uppercase tracking-wider text-red-600 hover:underline"
                      >
                        Clear XI
                      </button>
                    )}
                  </div>

                  <div className="p-5 space-y-4">
                    <div className="grid sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                          Captain (C)
                        </label>
                        <select
                          disabled={!p11Live}
                          value={captainId}
                          onChange={(e) => handleCaptainChange(e.target.value)}
                          className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-medium text-[#1E3A5F] bg-white"
                        >
                          <option value="">Select C</option>
                          {selectedIds.map((id) => {
                            const p = myTeam?.players.find((pl) => pl.id === id);
                            return p ? (
                              <option key={id} value={id}>
                                {p.name}
                              </option>
                            ) : null;
                          })}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                          Vice-Captain (VC)
                        </label>
                        <select
                          disabled={!p11Live}
                          value={viceCaptainId}
                          onChange={(e) =>
                            handleViceCaptainChange(e.target.value)
                          }
                          className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-medium text-[#1E3A5F] bg-white"
                        >
                          <option value="">Select VC</option>
                          {selectedIds.map((id) => {
                            const p = myTeam?.players.find((pl) => pl.id === id);
                            if (!p) return null;
                            const isCaptain = id === captainId;
                            return (
                              <option key={id} value={id} disabled={isCaptain}>
                                {p.name}
                                {isCaptain ? " (Captain)" : ""}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                          Wicketkeeper (WK)
                        </label>
                        <select
                          disabled={!p11Live}
                          value={wicketkeeperId}
                          onChange={(e) => setWicketkeeperId(e.target.value)}
                          className="w-full h-10 px-3 border border-slate-300 rounded-xl text-xs font-medium text-[#1E3A5F] bg-white"
                        >
                          <option value="">Select WK</option>
                          {selectedIds.map((id) => {
                            const p = myTeam?.players.find((pl) => pl.id === id);
                            return p ? (
                              <option key={id} value={id}>
                                {p.name}
                              </option>
                            ) : null;
                          })}
                        </select>
                      </div>
                    </div>

                    {selectedIds.length > 0 ? (
                      <ol className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                        {selectedIds.map((id, idx) => {
                          const p = myTeam?.players.find((pl) => pl.id === id);
                          if (!p) return null;
                          return (
                            <li
                              key={id}
                              className="px-4 py-3 flex items-center justify-between gap-3 text-sm bg-white"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="w-7 h-7 rounded-lg text-xs font-bold tabular-nums flex items-center justify-center bg-[#F3F8F5] text-[#2E6F40] border border-[#2E6F40]/20 shrink-0">
                                  {String(idx + 1).padStart(2, "0")}
                                </span>
                                <div className="min-w-0">
                                  <span className="font-semibold text-[#1E3A5F] truncate block">
                                    {p.name}
                                  </span>
                                  <span className="text-xs text-slate-500">
                                    {p.role} · {p.isOverseas ? "OS" : "IND"}
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                {id === captainId && (
                                  <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-[#2E6F40] text-white">
                                    C
                                  </span>
                                )}
                                {id === viceCaptainId && (
                                  <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-[#F3F8F5] border border-[#2E6F40]/30 text-[#2E6F40]">
                                    VC
                                  </span>
                                )}
                                {id === wicketkeeperId && (
                                  <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-slate-100 text-[#1E3A5F]">
                                    WK
                                  </span>
                                )}

                                {p11Live && (
                                  <div
                                    role="group"
                                    aria-label={`Reorder ${p.name}`}
                                    className="inline-flex items-center rounded-lg border border-slate-200 bg-[#F8FAF9] overflow-hidden"
                                  >
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={() => movePlayerInOrder(idx, -1)}
                                      aria-label={`Move ${p.name} up`}
                                      className="w-7 h-7 inline-flex items-center justify-center text-[#1E3A5F] hover:bg-[#F3F8F5] hover:text-[#2E6F40] disabled:opacity-30 transition"
                                    >
                                      <svg
                                        className="w-3.5 h-3.5"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="2.4"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                      >
                                        <path d="m18 15-6-6-6 6" />
                                      </svg>
                                    </button>
                                    <span className="w-px h-4 bg-slate-200" />
                                    <button
                                      type="button"
                                      disabled={idx === selectedIds.length - 1}
                                      onClick={() => movePlayerInOrder(idx, 1)}
                                      aria-label={`Move ${p.name} down`}
                                      className="w-7 h-7 inline-flex items-center justify-center text-[#1E3A5F] hover:bg-[#F3F8F5] hover:text-[#2E6F40] disabled:opacity-30 transition"
                                    >
                                      <svg
                                        className="w-3.5 h-3.5"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="2.4"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                      >
                                        <path d="m6 9 6 6 6-6" />
                                      </svg>
                                    </button>
                                  </div>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    ) : (
                      <div className="rounded-xl border border-dashed border-slate-200 bg-[#F8FAF9] py-12 text-center text-sm text-slate-400">
                        Select 11 players from the squad ledger to build your
                        official match-day lineup.
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={!p11Live}
                      onClick={submitPlaying11}
                      className="w-full h-12 bg-[#2E6F40] hover:bg-[#255a34] disabled:bg-slate-300 text-white rounded-xl text-xs lg:text-sm font-bold uppercase tracking-wider transition"
                    >
                      {savedSubmission
                        ? "Update Official Playing 11"
                        : "Submit Official Playing 11"}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* UNSOLD PLAYERS REQUEST WINDOW */}
          {effectiveTab === "unsold" && showUnsoldTab && (
            <div className="space-y-6">
              {/* Live 15-Second Tie-Breaker Shootout Box */}
              {myActiveTiebreakers.length > 0 && (
                <div className="space-y-4">
                  {myActiveTiebreakers.map((tb) => {
                    const secsLeft = Math.max(
                      0,
                      Math.ceil((tb.endsAt - (nowTs ?? Date.now())) / 1000)
                    );
                    const myExistingBid = tb.bids?.[myTeamId]?.amountCr;
                    const inputVal =
                      tieBidInputs[tb.playerId] ??
                      (typeof myExistingBid === "number"
                        ? String(myExistingBid)
                        : "");
                    const allContenderBids = Object.values(tb.bids || {}).sort(
                      (a, b) => b.amountCr - a.amountCr
                    );

                    return (
                      <div
                        key={tb.playerId}
                        className="rounded-2xl border-2 border-amber-400 bg-white overflow-hidden shadow-[0_10px_28px_rgba(217,119,6,0.14)]"
                      >
                        <div className="px-5 lg:px-7 py-4 bg-[#0F1F35] text-white flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <span className="px-2.5 py-0.5 rounded bg-amber-500 text-[#0F1F35] text-[10px] font-bold uppercase tracking-wider">
                              Tie-Breaker Shootout · Round {tb.round}
                            </span>
                            <h3
                              className={`${oswald.className} text-2xl font-bold uppercase tracking-wide mt-1`}
                            >
                              {tb.playerName} (Tied at {tb.tiedAmountCr} Cr)
                            </h3>
                          </div>

                          <div className="text-right">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                              Timer
                            </div>
                            <div
                              className={`${oswald.className} text-4xl font-bold text-white tabular-nums leading-none`}
                            >
                              {secsLeft}s
                            </div>
                          </div>
                        </div>

                        <div className="p-5 lg:p-7 bg-amber-50/50 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                            <span>
                              Contenders:{" "}
                              <strong className="text-[#1E3A5F]">
                                {tb.contenderTeams
                                  .map((c) => c.teamShortName || c.teamName)
                                  .join(" vs ")}
                              </strong>
                            </span>
                            <span>
                              Your Purse Left:{" "}
                              <strong className="text-[#2E6F40] tabular-nums">
                                {myTeam?.remainingPurse ?? 0} Cr
                              </strong>
                            </span>
                          </div>

                          {typeof myExistingBid === "number" && (
                            <div className="rounded-xl bg-[#F3F8F5] border border-[#2E6F40]/30 px-4 py-2 text-xs font-bold text-[#2E6F40]">
                              Your Round {tb.round} Bid Submitted:{" "}
                              {myExistingBid} Cr
                            </div>
                          )}

                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                            <div className="relative flex-1">
                              <input
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                min={tb.basePriceCr}
                                max={myTeam?.remainingPurse ?? MAX_PURSE_CAP_CR}
                                value={inputVal}
                                onChange={(e) =>
                                  setTieBidInputs((prev) => ({
                                    ...prev,
                                    [tb.playerId]: e.target.value,
                                  }))
                                }
                                placeholder={`Enter tie-breaker amount in Cr (Min ${tb.basePriceCr} Cr)`}
                                className="w-full h-12 px-4 pr-10 border border-slate-300 rounded-xl text-sm font-bold text-[#1E3A5F] bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                              />
                              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                                Cr
                              </span>
                            </div>

                            <button
                              type="button"
                              disabled={
                                submittingTieId === tb.playerId || secsLeft <= 0
                              }
                              onClick={() => submitTiebreakerBid(tb)}
                              className="h-12 px-6 rounded-xl bg-[#2E6F40] hover:bg-[#255a34] disabled:bg-slate-300 text-white text-xs font-bold uppercase tracking-wider transition shrink-0"
                            >
                              {submittingTieId === tb.playerId
                                ? "Submitting..."
                                : typeof myExistingBid === "number"
                                ? "Update Tie Bid"
                                : "Submit Tie Bid"}
                            </button>
                          </div>

                          {allContenderBids.length > 0 && (
                            <div className="text-[11px] text-slate-500">
                              Bids received this round:{" "}
                              {allContenderBids.length} /{" "}
                              {tb.contenderTeams.length}. If tied again after
                              15s, another 15s round starts automatically.
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_24px_rgba(30,58,95,0.04)]">
                <div
                  className={`h-1.5 w-full ${
                    isUnsoldWindowOpen ? "bg-[#2E6F40]" : "bg-[#1E3A5F]"
                  }`}
                />
                <div className="px-5 lg:px-7 py-4 bg-[#F8FAF9] border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 flex-wrap">
                    <h2
                      className={`${oswald.className} text-xl lg:text-2xl font-bold uppercase tracking-wide text-[#1E3A5F]`}
                    >
                      Unsold Players Pool
                    </h2>
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border ${
                        isUnsoldWindowOpen
                          ? "bg-[#F3F8F5] border-[#2E6F40]/30 text-[#2E6F40]"
                          : "bg-slate-100 border-slate-200 text-slate-600"
                      }`}
                    >
                      {isUnsoldWindowOpen
                        ? "OPEN (Accepting Requests)"
                        : "CLOSED"}
                    </span>
                  </div>
                  <div className="text-xs font-bold text-[#1E3A5F] tabular-nums">
                    Purse Left:{" "}
                    <span className="text-[#2E6F40]">
                      {myTeam ? myTeam.remainingPurse : 0} Cr
                    </span>
                  </div>
                </div>

                <div className="p-5 lg:p-7 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs lg:text-sm text-slate-600">
                      {isUnsoldWindowOpen
                        ? "Enter your bid amount (Cr) equal to or above the Base Price and send a request. Highest bidder wins when Admin stops & finalizes the window."
                        : "Unsold Players request window is currently closed. Final awarded results are shown below."}
                    </p>
                    <div className="inline-flex rounded-xl bg-[#F8FAF9] border border-slate-200 p-1 gap-1">
                      {(
                        [
                          { id: "ALL", label: `All (${unsoldPlayers.length})` },
                          {
                            id: "unsold",
                            label: `Open (${unsoldOpenCount})`,
                          },
                          {
                            id: "sold",
                            label: `Awarded (${unsoldSoldCount})`,
                          },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setUnsoldFilter(f.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase transition ${
                            unsoldFilter === f.id
                              ? "bg-[#2E6F40] text-white"
                              : "text-slate-600 hover:bg-white"
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredUnsoldPlayers.length > 0 ? (
                    <div className="grid md:grid-cols-2 gap-4">
                      {filteredUnsoldPlayers.map((player) => {
                        const myReq = unsoldRequests.find(
                          (r) =>
                            r.playerId === player.id && r.teamId === myTeamId
                        );
                        const bidInputVal =
                          unsoldBidInputs[player.id] ??
                          String(myReq?.bidAmountCr ?? player.basePriceCr);
                        const isWinner =
                          player.status === "sold" &&
                          player.soldToTeamId === myTeamId;
                        const activeTieForPlayer = unsoldTiebreakers.find(
                          (tb) =>
                            tb.playerId === player.id && tb.status === "active"
                        );

                        return (
                          <div
                            key={player.id}
                            className={`rounded-2xl border p-5 space-y-4 transition ${
                              isWinner
                                ? "bg-[#F3F8F5] border-[#2E6F40]"
                                : activeTieForPlayer
                                ? "bg-amber-50/40 border-amber-400"
                                : "bg-white border-slate-200"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <h3
                                  className={`${oswald.className} text-xl font-bold uppercase text-[#1E3A5F] truncate`}
                                >
                                  {player.name}
                                </h3>
                                <div className="flex items-center gap-2 flex-wrap mt-1">
                                  <span className="px-2 py-0.5 rounded bg-[#F8FAF9] border border-slate-200 text-[11px] font-semibold text-[#1E3A5F]">
                                    {player.role}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase ${
                                      player.isOverseas
                                        ? "bg-amber-50 border border-amber-200 text-amber-700"
                                        : "bg-[#F3F8F5] text-[#2E6F40]"
                                    }`}
                                  >
                                    {player.country} ·{" "}
                                    {player.isOverseas ? "OS" : "IND"}
                                  </span>
                                </div>
                              </div>

                              <div className="text-right shrink-0">
                                <div className="text-[10px] font-bold uppercase text-slate-400">
                                  Base Price
                                </div>
                                <div
                                  className={`${oswald.className} text-xl font-bold text-[#1E3A5F] tabular-nums`}
                                >
                                  {player.basePriceCr} Cr
                                </div>
                              </div>
                            </div>

                            {player.status === "sold" ? (
                              <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-2 text-xs">
                                <span className="font-bold text-[#2E6F40]">
                                  {isWinner
                                    ? `WON by Your Team (${player.soldPriceCr} Cr)`
                                    : `Sold to ${player.soldToTeamName} (${player.soldPriceCr} Cr)`}
                                </span>
                                {myReq && (
                                  <span className="px-2.5 py-0.5 rounded-full bg-white border border-slate-200 text-[11px] font-bold text-slate-600 tabular-nums">
                                    Your Bid: {myReq.bidAmountCr} Cr
                                  </span>
                                )}
                              </div>
                            ) : activeTieForPlayer ? (
                              <div className="pt-3 border-t border-amber-200 text-xs font-bold text-amber-900">
                                Tie-Breaker Round {activeTieForPlayer.round} in
                                progress (15s timer)
                              </div>
                            ) : (
                              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                                {myReq && (
                                  <div className="flex items-center justify-between text-xs bg-[#F3F8F5] border border-[#2E6F40]/25 rounded-lg px-3 py-1.5">
                                    <span className="font-semibold text-[#2E6F40]">
                                      Your Current Request:
                                    </span>
                                    <span className="font-bold text-[#1E3A5F] tabular-nums">
                                      {myReq.bidAmountCr} Cr
                                    </span>
                                  </div>
                                )}

                                {isUnsoldWindowOpen ? (
                                  <div className="flex items-center gap-2">
                                    <div className="relative flex-1">
                                      <input
                                        type="number"
                                        inputMode="decimal"
                                        step="0.01"
                                        min={player.basePriceCr}
                                        max={myTeam?.remainingPurse ?? 200}
                                        value={bidInputVal}
                                        onChange={(e) =>
                                          setUnsoldBidInputs((prev) => ({
                                            ...prev,
                                            [player.id]: e.target.value,
                                          }))
                                        }
                                        placeholder={`Min ${player.basePriceCr} Cr`}
                                        className="w-full h-11 px-3.5 pr-10 border border-slate-300 rounded-xl text-sm font-bold text-[#1E3A5F] bg-[#F8FAF9] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                                      />
                                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                                        Cr
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      disabled={
                                        submittingUnsoldId === player.id
                                      }
                                      onClick={() =>
                                        sendUnsoldBidRequest(player)
                                      }
                                      className="h-11 px-5 rounded-xl bg-[#2E6F40] hover:bg-[#255a34] disabled:opacity-60 text-white text-xs font-bold uppercase tracking-wider transition shrink-0"
                                    >
                                      {submittingUnsoldId === player.id
                                        ? "Sending..."
                                        : myReq
                                        ? "Update Bid"
                                        : "Send Request"}
                                    </button>
                                  </div>
                                ) : (
                                  <p className="text-xs text-slate-400">
                                    Waiting for Admin to open the request
                                    window.
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="py-12 text-center border-2 border-dashed border-slate-200 rounded-xl bg-[#F8FAF9] text-sm text-slate-400">
                      No unsold players available for this filter.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </main>

      {lightboxNotice?.imageUrl && (
        <div
          onClick={() => setLightboxNotice(null)}
          className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs p-4 sm:p-8 flex items-center justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 max-w-5xl w-full max-h-[90dvh] overflow-hidden flex flex-col shadow-2xl"
          >
            <div className="px-5 py-4 bg-[#F8FAF9] border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-bold uppercase tracking-wider text-[#2E6F40]">
                  {lightboxNotice.category}
                </div>
                <h3
                  className={`${oswald.className} text-xl font-bold text-[#1E3A5F] truncate`}
                >
                  {lightboxNotice.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setLightboxNotice(null)}
                className="px-4 h-9 rounded-xl bg-white border border-slate-300 text-xs font-bold uppercase tracking-wider text-[#1E3A5F] hover:bg-slate-50"
              >
                Close
              </button>
            </div>
            <div className="p-4 sm:p-6 bg-white overflow-auto flex items-center justify-center flex-1">
              <img
                src={lightboxNotice.imageUrl}
                alt={lightboxNotice.title}
                className="max-w-full max-h-[72dvh] object-contain rounded-xl"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}