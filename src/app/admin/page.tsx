"use client";
/* eslint-disable react-hooks/purity */
import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Oswald } from "next/font/google";
import { onAuthStateChanged, signOut } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  addDoc,
  updateDoc,
  setDoc,
  deleteDoc,
  orderBy,
  query,
  writeBatch,
  runTransaction,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import {
  Team,
  Player,
  PlayerRole,
  AuctionSettings,
  Playing11Submission,
} from "@/types/auction";
import { ALL_COUNTRIES, isOverseasCountry } from "@/lib/countries";

const oswald = Oswald({
  subsets: ["latin"],
  weight: ["600", "700"],
});

type AdminTab =
  | "teams"
  | "players"
  | "unsold"
  | "trading"
  | "playing11"
  | "notices";
type AuctionType = "super_mega" | "mini" | "mega";
type PhaseSubmissionStatus = "submitted" | "confirmed";

type TeamWithBrand = Team & {
  shortName?: string;
  logoUrl?: string;
  retainedCount?: number;
  rtmUsedCount?: number;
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
  auctionPhaseNoticeId?: string;
  auctionPhaseAutoCleanedEndIso?: string;
  allowedTradeTeamIds?: string[];
  tradeFrozen?: boolean;
  tradeConfirmed?: boolean;
  tradeAutoCleanedEndIso?: string;
  p11StartIso?: string;
  p11EndIso?: string;
  p11Confirmed?: boolean;
  p11Frozen?: boolean;
  p11AutoCleanedEndIso?: string;
  selectedPlaying11TeamId?: string;
  selectedPlaying11TeamName?: string;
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
  teamLogoUrl?: string;
  ownerName?: string;
  mode: "mini" | "mega";
  status?: PhaseSubmissionStatus;
  selectedIds?: string[];
  retainedPlayers: Player[];
  releasedPlayers: Player[];
  refundedCr: number;
  remainingPurseAfter: number;
  purseSettled?: boolean;
  submittedAt: number;
  confirmedAt?: number;
}

interface AuctionHistorySession {
  id: string;
  sessionKey: string;
  auctionName: string;
  mode: "mini" | "mega";
  reason: "stopped" | "expired";
  startIso: string;
  endIso: string;
  endedAt: number;
  teams: AuctionSubmissionRecord[];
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

interface Playing11HistorySession {
  id: string;
  sessionKey: string;
  startIso: string;
  endIso: string;
  savedAt: number;
  submissions: ExtendedPlaying11Submission[];
}

interface NoticeItem {
  id: string;
  kind?: "sold_player" | "standard";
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

const AUCTION_CYCLE_NOTICE_TITLES = new Set([
  "Super Mega Auction Reset — Fresh Start",
  "Mini Auction — Timed Release Window Open",
  "Mega Auction — Timed 6-Player Retention Window Open",
]);

const AUCTION_META: Record<
  AuctionType,
  { label: string; seasons: string; purseCr: number; desc: string }
> = {
  super_mega: {
    label: "Super Mega Auction",
    seasons: "Season 1",
    purseCr: 200,
    desc: "Resets every team to 0 players and 200 Cr purse.",
  },
  mini: {
    label: "Mini Auction",
    seasons: "Seasons 2, 3, 5, 6",
    purseCr: 200,
    desc: "Timed window to release players (refunds price to purse), edit, confirm & lock.",
  },
  mega: {
    label: "Mega Auction",
    seasons: "Seasons 4, 7",
    purseCr: 200,
    desc: "Timed window to retain up to 6 players; others release to pool, edit, confirm & lock.",
  },
};

const DEFAULT_SETTINGS: ExtendedSettings = {
  auctionType: "super_mega",
  auctionPhaseActive: false,
  auctionPhaseStopped: false,
  auctionPhaseStartIso: "",
  auctionPhaseEndIso: "",
  auctionPhaseAnnouncedAt: 0,
  auctionPhaseNoticeId: "",
  auctionPhaseAutoCleanedEndIso: "",
  auctionLink: "",
  tradeStartIso: "",
  tradeEndIso: "",
  playing11Requested: false,
  winnerTeamId: "",
  winnerTeamName: "",
  allowedTradeTeamIds: [],
  tradeFrozen: false,
  tradeConfirmed: false,
  tradeAutoCleanedEndIso: "",
  p11StartIso: "",
  p11EndIso: "",
  p11Confirmed: false,
  p11Frozen: false,
  p11AutoCleanedEndIso: "",
  selectedPlaying11TeamId: "",
  selectedPlaying11TeamName: "",
  unsoldWindowOpen: false,
  unsoldWindowUpdatedAt: 0,
};

const ROLE_LIST: PlayerRole[] = [
  "Batsman",
  "Bowler",
  "All-Rounder",
  "Wicketkeeper",
];

const TIEBREAKER_DURATION_MS = 15000;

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

export default function AdminPage() {
  const router = useRouter();
  const [tab, setTab] = useState<AdminTab>("teams");
  const [teams, setTeams] = useState<TeamWithBrand[]>([]);
  const [settings, setSettings] = useState<ExtendedSettings>(DEFAULT_SETTINGS);
  const [submissions, setSubmissions] = useState<ExtendedPlaying11Submission[]>(
    []
  );
  const [p11History, setP11History] = useState<Playing11HistorySession[]>([]);
  const [p11ViewMode, setP11ViewMode] = useState<"current" | "history">(
    "current"
  );
  const [auctionSubmissions, setAuctionSubmissions] = useState<
    AuctionSubmissionRecord[]
  >([]);
  const [auctionHistory, setAuctionHistory] = useState<AuctionHistorySession[]>(
    []
  );
  const [historyModeFilter, setHistoryModeFilter] = useState<
    "ALL" | "mini" | "mega"
  >("ALL");
  const [notices, setNotices] = useState<NoticeItem[]>([]);
  const [p11FilterTeamId, setP11FilterTeamId] = useState<string>("ALL");
  const [copiedTeamId, setCopiedTeamId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  // Unsold Players Window state
  const [unsoldPlayers, setUnsoldPlayers] = useState<UnsoldPlayerRecord[]>([]);
  const [unsoldRequests, setUnsoldRequests] = useState<UnsoldBidRequest[]>([]);
  const [unsoldTiebreakers, setUnsoldTiebreakers] = useState<UnsoldTiebreaker[]>(
    []
  );
  const [unsoldName, setUnsoldName] = useState("");
  const [unsoldRole, setUnsoldRole] = useState<PlayerRole>("Batsman");
  const [unsoldCountry, setUnsoldCountry] = useState("India");
  const [unsoldBasePrice, setUnsoldBasePrice] = useState("1");
  const [isFinalizingUnsold, setIsFinalizingUnsold] = useState(false);
  const [resolvingTieId, setResolvingTieId] = useState<string | null>(null);
  const [unsoldFilter, setUnsoldFilter] = useState<"ALL" | "unsold" | "sold">(
    "ALL"
  );
  const [unsoldRoleFilter, setUnsoldRoleFilter] = useState<PlayerRole | "ALL">(
    "ALL"
  );

  // Auction Cycle Controller state (unselected until admin clicks)
  const [pendingAuctionType, setPendingAuctionType] =
    useState<AuctionType | null>(null);
  const hasManuallyPickedTypeRef = useRef(false);
  const [phaseStartIso, setPhaseStartIso] = useState("");
  const [phaseEndIso, setPhaseEndIso] = useState("");
  const [isApplyingMode, setIsApplyingMode] = useState(false);
  const autoExpiredNoticeRef = useRef<string>("");
  const autoExpiredTradeNoticeRef = useRef<string>("");
  const autoExpiredP11NoticeRef = useRef<string>("");
  const resolvingTieGuardRef = useRef<Set<string>>(new Set());

  // Create Team form
  const [teamName, setTeamName] = useState("");
  const [teamShortName, setTeamShortName] = useState("");
  const [teamLogoUrl, setTeamLogoUrl] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [tUsername, setTUsername] = useState("");
  const [tPassword, setTPassword] = useState("");

  // Edit Team Credentials inline state
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [editUsername, setEditUsername] = useState("");
  const [editPassword, setEditPassword] = useState("");

  // Add Player form (independent team selector)
  const [selectedTeamId, setSelectedTeamId] = useState("");
  // Separate Stats Inspector team selector
  const [statsTeamId, setStatsTeamId] = useState("");
  const [pName, setPName] = useState("");
  const [pRole, setPRole] = useState<PlayerRole>("Batsman");
  const [pCountry, setPCountry] = useState("India");
  const [pPrice, setPPrice] = useState("");
  const [roleFilter, setRoleFilter] = useState<PlayerRole | "ALL">("ALL");

  // Notice Board form
  const [noticeCategory, setNoticeCategory] = useState<string>("Auction");
  const [customCategory, setCustomCategory] = useState("");
  const [noticeTitle, setNoticeTitle] = useState("");
  const [noticeStartDateTime, setNoticeStartDateTime] = useState("");
  const [noticeEndDateTime, setNoticeEndDateTime] = useState("");
  const [noticeLink, setNoticeLink] = useState("");
  const [noticeImageUrl, setNoticeImageUrl] = useState("");
  const [noticeMessage, setNoticeMessage] = useState("");

  const [statusMsg, setStatusMsg] = useState("");
  const [nowTs, setNowTs] = useState<number | null>(null);

  const activeAuctionType: AuctionType = settings.auctionType ?? "super_mega";
  const activeMeta = AUCTION_META[activeAuctionType];
  const validAuctionSubmissions = auctionSubmissions.filter((sub) =>
    teams.some((t) => t.id === sub.teamId)
  );
  const isUnsoldWindowOpen = Boolean(settings.unsoldWindowOpen);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut(auth);
    } catch {
      // Ignore Firebase signOut errors and still clear local session
    } finally {
      sessionStorage.clear();
      router.replace("/");
    }
  };

  useEffect(() => {
    const initClockTimer = setTimeout(() => setNowTs(Date.now()), 0);
    const clockTimer = setInterval(() => setNowTs(Date.now()), 1000);

    if (sessionStorage.getItem("role") !== "admin") {
      clearTimeout(initClockTimer);
      clearInterval(clockTimer);
      router.replace("/");
      return;
    }

    const unsubAuth = onAuthStateChanged(auth, (user) => {
      if (!user && sessionStorage.getItem("role") === "admin") {
        sessionStorage.clear();
        router.replace("/");
      }
    });

    const unsubTeams = onSnapshot(collection(db, "teams"), (snap) => {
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
          totalPurse: data.totalPurse ?? 200,
          remainingPurse: data.remainingPurse ?? 200,
          retainedCount: data.retainedCount ?? 0,
          rtmUsedCount: data.rtmUsedCount ?? 0,
          auctionSubmittedMode: data.auctionSubmittedMode ?? null,
          auctionSubmittedAt: data.auctionSubmittedAt ?? 0,
          players: Array.isArray(data.players) ? data.players : [],
        } as TeamWithBrand;
      });
      setTeams(list);
      const fallbackId = list[0]?.id ?? "";
      setSelectedTeamId((prev) =>
        list.some((t) => t.id === prev) ? prev : fallbackId
      );
      setStatsTeamId((prev) =>
        list.some((t) => t.id === prev) ? prev : fallbackId
      );
    });

    const unsubSettings = onSnapshot(doc(db, "settings", "global"), (snap) => {
      if (snap.exists()) {
        const merged = {
          ...DEFAULT_SETTINGS,
          ...(snap.data() as ExtendedSettings),
        };
        setSettings(merged);
        if (!hasManuallyPickedTypeRef.current) {
          setPendingAuctionType(null);
        }
        setPhaseStartIso(merged.auctionPhaseStartIso ?? "");
        setPhaseEndIso(merged.auctionPhaseEndIso ?? "");
        setNoticeLink((prev) => (prev ? prev : merged.auctionLink || ""));
      }
    });

    const unsubUnsoldPlayers = onSnapshot(
      query(collection(db, "unsoldPlayers"), orderBy("createdAt", "desc")),
      (snap) => {
        setUnsoldPlayers(
          snap.docs.map((d) => ({ id: d.id, ...d.data() } as UnsoldPlayerRecord))
        );
      }
    );

    const unsubUnsoldRequests = onSnapshot(
      query(collection(db, "unsoldRequests"), orderBy("bidAmountCr", "desc")),
      (snap) => {
        setUnsoldRequests(
          snap.docs.map((d) => ({ id: d.id, ...d.data() } as UnsoldBidRequest))
        );
      }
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
      }
    );

    const unsubP11 = onSnapshot(collection(db, "playing11"), (snap) => {
      const rows = snap.docs.map((d) => {
        const data = d.data() as Partial<ExtendedPlaying11Submission>;
        return {
          teamId: data.teamId ?? d.id,
          teamName: data.teamName ?? d.id,
          teamShortName: data.teamShortName ?? "",
          ownerName: data.ownerName ?? "",
          orderedPlayerIds: Array.isArray(data.orderedPlayerIds)
            ? data.orderedPlayerIds
            : [],
          orderedPlayers: Array.isArray(data.orderedPlayers)
            ? data.orderedPlayers
            : [],
          captainId: data.captainId ?? "",
          captainName: data.captainName ?? "",
          viceCaptainId: data.viceCaptainId ?? "",
          viceCaptainName: data.viceCaptainName ?? "",
          wicketkeeperId: data.wicketkeeperId ?? "",
          wicketkeeperName: data.wicketkeeperName ?? "",
          overseasCount: data.overseasCount,
          submittedAt: data.submittedAt ?? 0,
          updatedAt: data.updatedAt ?? data.submittedAt ?? 0,
        } as ExtendedPlaying11Submission;
      });
      rows.sort((a, b) => a.teamName.localeCompare(b.teamName));
      setSubmissions(rows);
    });

    const unsubP11History = onSnapshot(
      query(collection(db, "playing11History"), orderBy("savedAt", "desc")),
      (snap) => {
        setP11History(
          snap.docs.map(
            (d) => ({ id: d.id, ...d.data() } as Playing11HistorySession)
          )
        );
      }
    );

    const unsubAuctionSubs = onSnapshot(
      collection(db, "auctionSubmissions"),
      (snap) => {
        const rows = snap.docs.map((d) => d.data() as AuctionSubmissionRecord);
        rows.sort((a, b) => a.teamName.localeCompare(b.teamName));
        setAuctionSubmissions(rows);
      }
    );

    const unsubHistory = onSnapshot(
      query(collection(db, "auctionHistory"), orderBy("endedAt", "desc")),
      (snap) => {
        setAuctionHistory(
          snap.docs.map(
            (d) => ({ id: d.id, ...d.data() } as AuctionHistorySession)
          )
        );
      }
    );

    const unsubNotices = onSnapshot(
      query(collection(db, "notices"), orderBy("createdAt", "desc")),
      (snap) => {
        setNotices(
          snap.docs.map((d) => ({ id: d.id, ...d.data() } as NoticeItem))
        );
      }
    );

    return () => {
      clearTimeout(initClockTimer);
      clearInterval(clockTimer);
      unsubAuth();
      unsubTeams();
      unsubSettings();
      unsubUnsoldPlayers();
      unsubUnsoldRequests();
      unsubTiebreakers();
      unsubP11();
      unsubP11History();
      unsubAuctionSubs();
      unsubHistory();
      unsubNotices();
    };
  }, [router]);

  useEffect(() => {
    const startIso = settings.p11StartIso ?? "";
    const endIso = settings.p11EndIso ?? "";
    if (
      !settings.p11Confirmed ||
      !startIso ||
      !endIso ||
      submissions.length === 0
    ) {
      return;
    }
    const sessionKey = `p11_${startIso}_${endIso}`;
    void setDoc(
      doc(db, "playing11History", sessionKey),
      {
        sessionKey,
        startIso,
        endIso,
        savedAt: Date.now(),
        submissions,
      },
      { merge: true }
    );
  }, [
    settings.p11Confirmed,
    settings.p11StartIso,
    settings.p11EndIso,
    submissions,
  ]);

  const queueAuctionCycleNoticeDeletes = (
    batch: ReturnType<typeof writeBatch>,
    noticeId?: string
  ) => {
    const idsToDelete = new Set<string>();
    if (noticeId) idsToDelete.add(noticeId);
    for (const n of notices) {
      if (AUCTION_CYCLE_NOTICE_TITLES.has(n.title)) {
        idsToDelete.add(n.id);
      }
    }
    for (const id of idsToDelete) {
      batch.delete(doc(db, "notices", id));
    }
  };

  const buildSnapshotTeams = (
    records: AuctionSubmissionRecord[],
    settledPurseByTeam: Map<string, number>
  ): AuctionSubmissionRecord[] =>
    records.map((sub) => {
      const team = teams.find((t) => t.id === sub.teamId);
      return {
        ...sub,
        teamLogoUrl: sub.teamLogoUrl || team?.logoUrl || "",
        teamShortName: sub.teamShortName || team?.shortName || "",
        ownerName: sub.ownerName || team?.ownerName || "",
        status: "confirmed",
        purseSettled: true,
        remainingPurseAfter:
          settledPurseByTeam.get(sub.teamId) ?? sub.remainingPurseAfter,
      };
    });

  const phaseStartTs = settings.auctionPhaseStartIso
    ? new Date(settings.auctionPhaseStartIso).getTime()
    : 0;
  const phaseEndTs = settings.auctionPhaseEndIso
    ? new Date(settings.auctionPhaseEndIso).getTime()
    : 0;
  const hasPhaseWindow = Boolean(
    (activeAuctionType === "mini" || activeAuctionType === "mega") &&
      phaseStartTs &&
      phaseEndTs
  );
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
  const phaseLive = Boolean(
    hasPhaseWindow &&
      settings.auctionPhaseActive &&
      !settings.auctionPhaseStopped &&
      nowTs !== null &&
      nowTs >= phaseStartTs &&
      nowTs <= phaseEndTs
  );
  const phaseEndedOrStopped = Boolean(
    (activeAuctionType === "mini" || activeAuctionType === "mega") &&
      (settings.auctionPhaseStopped || phaseExpired)
  );
  const phaseCountdown = formatCountdown(
    phaseUpcoming
      ? phaseStartTs - (nowTs ?? 0)
      : phaseLive
      ? phaseEndTs - (nowTs ?? 0)
      : 0
  );

  useEffect(() => {
    if (!hasPhaseWindow || !phaseExpired || settings.auctionPhaseStopped) return;
    const endIsoKey = settings.auctionPhaseEndIso || "";
    if (
      settings.auctionPhaseAutoCleanedEndIso === endIsoKey &&
      !settings.auctionPhaseNoticeId
    ) {
      return;
    }
    const expireKey = `${activeAuctionType}:${endIsoKey}:${settings.auctionPhaseNoticeId || ""}`;
    if (autoExpiredNoticeRef.current === expireKey) return;
    autoExpiredNoticeRef.current = expireKey;

    const cleanupExpiredPhase = async () => {
      const now = Date.now();
      const batch = writeBatch(db);
      queueAuctionCycleNoticeDeletes(batch, settings.auctionPhaseNoticeId);
      batch.set(
        doc(db, "settings", "global"),
        {
          auctionPhaseActive: false,
          auctionPhaseNoticeId: "",
          auctionPhaseAutoCleanedEndIso: endIsoKey,
        },
        { merge: true }
      );

      const settledPurseByTeam = new Map<string, number>();

      for (const sub of validAuctionSubmissions) {
        const team = teams.find((t) => t.id === sub.teamId);
        let settledPurse = sub.remainingPurseAfter;
        if (!sub.purseSettled && sub.refundedCr > 0 && team) {
          settledPurse = Math.min(
            team.totalPurse,
            +(team.remainingPurse + sub.refundedCr).toFixed(2)
          );
          batch.update(doc(db, "teams", team.id), {
            players: sub.retainedPlayers,
            remainingPurse: settledPurse,
            auctionSubmittedMode: sub.mode,
          });
        }
        settledPurseByTeam.set(sub.teamId, settledPurse);
        batch.set(
          doc(db, "auctionSubmissions", sub.teamId),
          {
            status: "confirmed",
            purseSettled: true,
            remainingPurseAfter: settledPurse,
            confirmedAt: now,
          },
          { merge: true }
        );
      }

      if (validAuctionSubmissions.length > 0) {
        const mode: "mini" | "mega" =
          activeAuctionType === "mega" ? "mega" : "mini";
        const sessionKey = `${mode}_${settings.auctionPhaseStartIso || now}_${endIsoKey}`;
        const historyRef = doc(db, "auctionHistory", sessionKey);
        batch.set(historyRef, {
          sessionKey,
          auctionName: AUCTION_META[mode].label,
          mode,
          reason: "expired",
          startIso: settings.auctionPhaseStartIso || "",
          endIso: endIsoKey,
          endedAt: now,
          teams: buildSnapshotTeams(
            validAuctionSubmissions,
            settledPurseByTeam
          ),
        });
      }

      await batch.commit();
      setStatusMsg(
        `${activeMeta.label} timer ended — notice removed, lists locked, and session saved to History.`
      );
    };

    void cleanupExpiredPhase();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hasPhaseWindow,
    phaseExpired,
    settings.auctionPhaseStopped,
    settings.auctionPhaseNoticeId,
    settings.auctionPhaseStartIso,
    settings.auctionPhaseEndIso,
    settings.auctionPhaseAutoCleanedEndIso,
    activeAuctionType,
    activeMeta.label,
    validAuctionSubmissions,
    teams,
    notices,
  ]);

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

  useEffect(() => {
    if (!isTradeActive || !tradeExpired) return;
    const endKey = settings.tradeEndIso || "";
    if (settings.tradeAutoCleanedEndIso === endKey) return;
    const guardKey = `trade:${endKey}`;
    if (autoExpiredTradeNoticeRef.current === guardKey) return;
    autoExpiredTradeNoticeRef.current = guardKey;

    const cleanupExpiredTrade = async () => {
      await deleteDoc(doc(db, "notices", "trading_window_notice")).catch(
        () => {}
      );
      await setDoc(
        doc(db, "settings", "global"),
        { tradeAutoCleanedEndIso: endKey },
        { merge: true }
      );
    };

    void cleanupExpiredTrade();
  }, [
    isTradeActive,
    tradeExpired,
    settings.tradeEndIso,
    settings.tradeAutoCleanedEndIso,
  ]);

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
      !settings.p11Frozen
  );

  useEffect(() => {
    if (!isP11Active || !p11Expired) return;
    const endKey = p11EndIso || "";
    if (settings.p11AutoCleanedEndIso === endKey) return;
    const guardKey = `p11:${endKey}`;
    if (autoExpiredP11NoticeRef.current === guardKey) return;
    autoExpiredP11NoticeRef.current = guardKey;

    const cleanupExpiredP11 = async () => {
      await deleteDoc(doc(db, "notices", "playing11_window_notice")).catch(
        () => {}
      );
      await setDoc(
        doc(db, "settings", "global"),
        { p11AutoCleanedEndIso: endKey, playing11Requested: false },
        { merge: true }
      );
    };

    void cleanupExpiredP11();
  }, [isP11Active, p11Expired, p11EndIso, settings.p11AutoCleanedEndIso]);

  const resolveTiebreakerRound = async (tb: UnsoldTiebreaker) => {
    const guardKey = `${tb.playerId}:${tb.round}:${tb.endsAt}`;
    if (resolvingTieGuardRef.current.has(guardKey)) return;
    resolvingTieGuardRef.current.add(guardKey);
    setResolvingTieId(tb.playerId);

    const now = Date.now();
    const tbRef = doc(db, "unsoldTiebreakers", tb.playerId);
    const playerRef = doc(db, "unsoldPlayers", tb.playerId);

    try {
      const outcome = await runTransaction(db, async (tx) => {
        const tbSnap = await tx.get(tbRef);
        const playerSnap = await tx.get(playerRef);
        if (!tbSnap.exists() || !playerSnap.exists()) {
          return { type: "noop" as const };
        }

        const curTb = tbSnap.data() as UnsoldTiebreaker;
        if (curTb.status !== "active") {
          return { type: "noop" as const };
        }
        if (playerSnap.data().status === "sold") {
          return { type: "noop" as const };
        }

        const validBids = Object.values(curTb.bids || {}).filter(
          (b) =>
            curTb.contenderTeamIds.includes(b.teamId) &&
            Number(b.amountCr) > 0
        );

        if (validBids.length === 0) {
          return {
            type: "repeat_tie" as const,
            round: Number(curTb.round || 1) + 1,
            tiedAmountCr: curTb.tiedAmountCr,
            contenderTeamIds: curTb.contenderTeamIds,
            contenderTeams: curTb.contenderTeams,
          };
        }

        const maxAmt = Math.max(...validBids.map((b) => Number(b.amountCr)));
        const leaders = validBids.filter((b) => Number(b.amountCr) === maxAmt);

        if (leaders.length > 1) {
          const leaderIds = leaders.map((l) => l.teamId);
          const leaderMeta = curTb.contenderTeams.filter((c) =>
            leaderIds.includes(c.teamId)
          );
          return {
            type: "repeat_tie" as const,
            round: Number(curTb.round || 1) + 1,
            tiedAmountCr: maxAmt,
            contenderTeamIds: leaderIds,
            contenderTeams: leaderMeta,
          };
        }

        const winner = leaders[0];
        const teamRef = doc(db, "teams", winner.teamId);
        const teamSnap = await tx.get(teamRef);
        if (!teamSnap.exists()) {
          return { type: "noop" as const };
        }

        const teamData = teamSnap.data() as TeamWithBrand;
        const currentPlayers = Array.isArray(teamData.players)
          ? teamData.players
          : [];
        const currentPurse = Number(teamData.remainingPurse ?? 0);
        const totalPurse = Number(teamData.totalPurse ?? 200);
        const currentOverseas = currentPlayers.filter(
          (pl) => pl.isOverseas
        ).length;

        if (
          currentPlayers.length >= 25 ||
          (curTb.isOverseas && currentOverseas >= 8) ||
          winner.amountCr < curTb.basePriceCr ||
          winner.amountCr > currentPurse
        ) {
          return {
            type: "repeat_tie" as const,
            round: Number(curTb.round || 1) + 1,
            tiedAmountCr: maxAmt,
            contenderTeamIds: curTb.contenderTeamIds,
            contenderTeams: curTb.contenderTeams,
          };
        }

        const newPlayerEntry: Player = {
          id: `unsold_${curTb.playerId}_${now}`,
          name: curTb.playerName,
          role: curTb.role,
          country: curTb.country,
          isOverseas: curTb.isOverseas,
          priceCr: winner.amountCr,
          addedAt: now,
        };

        const updatedPlayers = [...currentPlayers, newPlayerEntry];
        const nextPurse = +(currentPurse - winner.amountCr).toFixed(2);

        tx.update(teamRef, {
          players: updatedPlayers,
          remainingPurse: nextPurse,
          totalPurse,
        });

        tx.update(playerRef, {
          status: "sold",
          soldToTeamId: winner.teamId,
          soldToTeamName: teamData.name || winner.teamName,
          soldToTeamShortName: teamData.shortName || "",
          soldPriceCr: winner.amountCr,
          soldAt: now,
        });

        tx.update(tbRef, {
          status: "resolved",
          winnerTeamId: winner.teamId,
          winnerTeamName: teamData.name || winner.teamName,
          winningAmountCr: winner.amountCr,
          resolvedAt: now,
        });

        return {
          type: "won" as const,
          teamId: winner.teamId,
          teamName: teamData.name || winner.teamName,
          shortName: teamData.shortName || "",
          logoUrl: teamData.logoUrl || "",
          amountCr: winner.amountCr,
          squadCount: updatedPlayers.length,
          overseasCount: updatedPlayers.filter((pl) => pl.isOverseas).length,
          remainingPurse: nextPurse,
        };
      });

      if (outcome.type === "repeat_tie") {
        await setDoc(
          tbRef,
          {
            round: outcome.round,
            tiedAmountCr: outcome.tiedAmountCr,
            contenderTeamIds: outcome.contenderTeamIds,
            contenderTeams: outcome.contenderTeams,
            status: "active",
            startedAt: now,
            endsAt: now + TIEBREAKER_DURATION_MS,
            bids: {},
          },
          { merge: true }
        );
        setStatusMsg(
          `Tie again on ${tb.playerName} (${outcome.tiedAmountCr} Cr)! Round ${outcome.round} — 15s timer restarted.`
        );
      } else if (outcome.type === "won") {
        const bidsForPlayer = unsoldRequests.filter(
          (r) => r.playerId === tb.playerId
        );
        for (const req of bidsForPlayer) {
          const isWinnerReq = req.teamId === outcome.teamId;
          await updateDoc(doc(db, "unsoldRequests", req.id), {
            status: isWinnerReq ? "won" : "lost",
            ...(isWinnerReq
              ? { bidAmountCr: outcome.amountCr, updatedAt: now }
              : {}),
          }).catch(() => {});
        }

        const teamLabel = outcome.shortName
          ? `${outcome.teamName} (${outcome.shortName})`
          : outcome.teamName;
        await setDoc(doc(db, "notices", `unsold_sold_${tb.playerId}`), {
          kind: "sold_player",
          category: "Sold Out",
          title: `SOLD OUT · ${tb.playerName} → ${teamLabel}`,
          scheduleText: formatDateTime(new Date(now).toISOString()),
          linkUrl: settings.auctionLink || "",
          imageUrl: "",
          playerName: tb.playerName,
          playerRole: tb.role,
          playerCountry: tb.country,
          isOverseas: tb.isOverseas,
          soldPriceCr: outcome.amountCr,
          squadNumber: outcome.squadCount,
          squadCount: outcome.squadCount,
          squadLimit: 25,
          overseasCount: outcome.overseasCount,
          overseasLimit: 8,
          teamId: outcome.teamId,
          teamName: outcome.teamName,
          teamShortName: outcome.shortName,
          teamLogoUrl: outcome.logoUrl,
          remainingPurseCr: outcome.remainingPurse,
          message: `${tb.playerName} awarded to ${teamLabel} in Tie-Breaker Round ${tb.round} (${outcome.amountCr} Cr). Remaining purse: ${outcome.remainingPurse} Cr.`,
          createdAt: now,
        });
        setStatusMsg(
          `Tie-Breaker resolved: ${tb.playerName} sold to ${teamLabel} for ${outcome.amountCr} Cr.`
        );
      }
    } finally {
      resolvingTieGuardRef.current.delete(guardKey);
      setResolvingTieId((prev) => (prev === tb.playerId ? null : prev));
    }
  };

  useEffect(() => {
    if (nowTs === null || unsoldTiebreakers.length === 0) return;
    for (const tb of unsoldTiebreakers) {
      if (tb.status === "active" && tb.endsAt > 0 && nowTs >= tb.endsAt) {
        void resolveTiebreakerRound(tb);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowTs, unsoldTiebreakers]);

  const handleTeamLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 4 * 1024 * 1024) {
      setStatusMsg("Please select a team logo smaller than 4 MB.");
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, size, size);

        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

        const compressed = canvas.toDataURL("image/jpeg", 0.85);
        setTeamLogoUrl(compressed);
        setStatusMsg("Team logo ready.");
      };
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const createTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg("");
    const cleanedShort = teamShortName.trim().toUpperCase();
    await addDoc(collection(db, "teams"), {
      name: teamName.trim(),
      shortName: cleanedShort,
      logoUrl: teamLogoUrl || "",
      ownerName: ownerName.trim(),
      username: tUsername.trim(),
      password: tPassword,
      totalPurse: 200,
      remainingPurse: 200,
      retainedCount: 0,
      rtmUsedCount: 0,
      auctionSubmittedMode: null,
      auctionSubmittedAt: 0,
      players: [],
    });
    setTeamName("");
    setTeamShortName("");
    setTeamLogoUrl("");
    setOwnerName("");
    setTUsername("");
    setTPassword("");
    setStatusMsg(
      `Team "${teamName.trim()}" (${cleanedShort || "—"}) created with a 200 Cr purse.`
    );
  };

  const startEditCredentials = (team: TeamWithBrand) => {
    setEditingTeamId(team.id);
    setEditUsername(team.username);
    setEditPassword(team.password);
    setStatusMsg("");
  };

  const saveCredentials = async (team: TeamWithBrand) => {
    const newUser = editUsername.trim();
    const newPass = editPassword;
    if (!newUser || !newPass) {
      setStatusMsg("Username and password cannot be empty.");
      return;
    }
    await updateDoc(doc(db, "teams", team.id), {
      username: newUser,
      password: newPass,
    });
    setEditingTeamId(null);
    setEditUsername("");
    setEditPassword("");
    setStatusMsg(`Updated login credentials for ${team.name}.`);
  };

  const deleteTeam = async (team: TeamWithBrand) => {
    const confirmed = window.confirm(
      `Delete team "${team.name}"? This will permanently remove the team, its login access, Playing 11, and auction submission.`
    );
    if (!confirmed) return;

    const batch = writeBatch(db);
    batch.delete(doc(db, "teams", team.id));
    batch.delete(doc(db, "auctionSubmissions", team.id));
    batch.delete(doc(db, "playing11", team.id));

    if (settings.winnerTeamId === team.id) {
      batch.set(
        doc(db, "settings", "global"),
        { winnerTeamId: "", winnerTeamName: "" },
        { merge: true }
      );
    }
    if (settings.selectedPlaying11TeamId === team.id) {
      batch.set(
        doc(db, "settings", "global"),
        { selectedPlaying11TeamId: "", selectedPlaying11TeamName: "" },
        { merge: true }
      );
    }

    await batch.commit();
    if (editingTeamId === team.id) {
      setEditingTeamId(null);
    }
    if (p11FilterTeamId === team.id) {
      setP11FilterTeamId("ALL");
    }
    setStatusMsg(
      `Deleted team "${team.name}" and cleaned up related records.`
    );
  };

  const editTeamPurse = async (team: TeamWithBrand) => {
    const input = prompt(
      `Edit Total Purse (Cr) for ${team.name}:`,
      String(team.totalPurse)
    );
    if (!input) return;
    const newTotal = parseFloat(input);
    if (isNaN(newTotal) || newTotal < 0) return;
    const spent = team.players.reduce((acc, p) => acc + p.priceCr, 0);
    await updateDoc(doc(db, "teams", team.id), {
      totalPurse: newTotal,
      remainingPurse: +(newTotal - spent).toFixed(2),
    });
    setStatusMsg(`Updated total purse for ${team.name} to ${newTotal} Cr.`);
  };

  // --- UNSOLD PLAYERS WINDOW ACTIONS ---
  const addUnsoldPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg("");
    const basePrice = parseFloat(unsoldBasePrice);
    if (!unsoldName.trim() || isNaN(basePrice) || basePrice < 0) {
      setStatusMsg("Enter a valid unsold player name and base price (Cr).");
      return;
    }

    const overseas = isOverseasCountry(unsoldCountry);
    await addDoc(collection(db, "unsoldPlayers"), {
      name: unsoldName.trim(),
      role: unsoldRole,
      country: unsoldCountry,
      isOverseas: overseas,
      basePriceCr: basePrice,
      status: "unsold",
      createdAt: Date.now(),
    });

    setUnsoldName("");
    setUnsoldBasePrice("1");
    setStatusMsg(
      `Added unsold player "${unsoldName.trim()}" with base price ${basePrice} Cr.`
    );
  };

  const deleteUnsoldPlayer = async (player: UnsoldPlayerRecord) => {
    const ok = window.confirm(
      `Delete unsold player "${player.name}" and any pending bid requests for this player?`
    );
    if (!ok) return;

    const batch = writeBatch(db);
    batch.delete(doc(db, "unsoldPlayers", player.id));
    batch.delete(doc(db, "unsoldTiebreakers", player.id));
    for (const req of unsoldRequests) {
      if (req.playerId === player.id) {
        batch.delete(doc(db, "unsoldRequests", req.id));
      }
    }
    await batch.commit();
    setStatusMsg(`Deleted unsold player "${player.name}".`);
  };

  const toggleUnsoldWindow = async (open: boolean) => {
    const now = Date.now();
    await saveSettings({
      unsoldWindowOpen: open,
      unsoldWindowUpdatedAt: now,
    });

    if (open) {
      await setDoc(doc(db, "notices", "unsold_window_notice"), {
        kind: "standard",
        category: "Unsold Window",
        title: "Unsold Players Request Window — OPEN",
        scheduleText: formatDateTime(new Date(now).toISOString()),
        linkUrl: settings.auctionLink || "",
        imageUrl: "",
        message:
          "Unsold Players request window is now OPEN. Team owners can submit bid requests (in Cr) for unsold players. Highest bidder wins when Admin closes the window.",
        createdAt: now,
      });
      setStatusMsg(
        "Unsold Players request window is now OPEN for all team owners."
      );
    } else {
      await deleteDoc(doc(db, "notices", "unsold_window_notice")).catch(
        () => {}
      );
      setStatusMsg("Unsold Players request window is now CLOSED.");
    }
  };

  const stopAndFinalizeUnsoldWindow = async () => {
    const pendingPlayers = unsoldPlayers.filter((p) => p.status === "unsold");
    if (pendingPlayers.length === 0 && !isUnsoldWindowOpen) {
      setStatusMsg("No unsold players to finalize.");
      return;
    }

    const ok = window.confirm(
      "Stop Unsold Requests and award each unsold player to the HIGHEST bidder? Tied highest bids will automatically start a 15-second Tie-Breaker shootout."
    );
    if (!ok) return;

    setIsFinalizingUnsold(true);
    setStatusMsg("");
    const now = Date.now();
    const awardedSummary: string[] = [];
    const tieSummary: string[] = [];
    const skippedSummary: string[] = [];

    try {
      await saveSettings({
        unsoldWindowOpen: false,
        unsoldWindowUpdatedAt: now,
      });
      await deleteDoc(doc(db, "notices", "unsold_window_notice")).catch(
        () => {}
      );

      for (const player of pendingPlayers) {
        const bidsForPlayer = unsoldRequests
          .filter((r) => r.playerId === player.id)
          .sort((a, b) => b.bidAmountCr - a.bidAmountCr);

        if (bidsForPlayer.length === 0) {
          continue;
        }

        const topBidAmount = bidsForPlayer[0].bidAmountCr;
        const tiedTopBids = bidsForPlayer.filter(
          (b) => b.bidAmountCr === topBidAmount
        );

        if (tiedTopBids.length > 1) {
          const contenderTeams = tiedTopBids.map((b) => {
            const teamObj = teams.find((t) => t.id === b.teamId);
            return {
              teamId: b.teamId,
              teamName: teamObj?.name || b.teamName,
              teamShortName: teamObj?.shortName || b.teamShortName || "",
            };
          });

          await setDoc(doc(db, "unsoldTiebreakers", player.id), {
            playerId: player.id,
            playerName: player.name,
            role: player.role,
            country: player.country,
            isOverseas: player.isOverseas,
            basePriceCr: player.basePriceCr,
            tiedAmountCr: topBidAmount,
            contenderTeamIds: contenderTeams.map((c) => c.teamId),
            contenderTeams,
            round: 1,
            status: "active",
            startedAt: now,
            endsAt: now + TIEBREAKER_DURATION_MS,
            bids: {},
          });

          tieSummary.push(
            `${player.name} (${contenderTeams
              .map((c) => c.teamShortName || c.teamName)
              .join(" vs ")} · 15s Round 1)`
          );
          continue;
        }

        let awarded = false;

        for (let i = 0; i < bidsForPlayer.length; i++) {
          const bid = bidsForPlayer[i];
          const teamRef = doc(db, "teams", bid.teamId);
          const playerRef = doc(db, "unsoldPlayers", player.id);

          try {
            const result = await runTransaction(db, async (tx) => {
              const teamSnap = await tx.get(teamRef);
              const playerSnap = await tx.get(playerRef);
              if (!teamSnap.exists() || !playerSnap.exists()) {
                return { ok: false, reason: "missing" as const };
              }

              const currentPlayerStatus = playerSnap.data().status;
              if (currentPlayerStatus === "sold") {
                return { ok: false, reason: "already_sold" as const };
              }

              const teamData = teamSnap.data() as TeamWithBrand;
              const currentPlayers = Array.isArray(teamData.players)
                ? teamData.players
                : [];
              const currentPurse = Number(teamData.remainingPurse ?? 0);
              const totalPurse = Number(teamData.totalPurse ?? 200);
              const currentOverseas = currentPlayers.filter(
                (pl) => pl.isOverseas
              ).length;

              if (currentPlayers.length >= 25) {
                return { ok: false, reason: "squad_full" as const };
              }
              if (player.isOverseas && currentOverseas >= 8) {
                return { ok: false, reason: "overseas_full" as const };
              }
              if (bid.bidAmountCr < player.basePriceCr) {
                return { ok: false, reason: "below_base" as const };
              }
              if (bid.bidAmountCr > currentPurse) {
                return { ok: false, reason: "low_purse" as const };
              }

              const newPlayerEntry: Player = {
                id: `unsold_${player.id}_${now}`,
                name: player.name,
                role: player.role,
                country: player.country,
                isOverseas: player.isOverseas,
                priceCr: bid.bidAmountCr,
                addedAt: now,
              };

              const updatedPlayers = [...currentPlayers, newPlayerEntry];
              const nextPurse = +(currentPurse - bid.bidAmountCr).toFixed(2);

              tx.update(teamRef, {
                players: updatedPlayers,
                remainingPurse: nextPurse,
                totalPurse,
              });

              tx.update(playerRef, {
                status: "sold",
                soldToTeamId: bid.teamId,
                soldToTeamName: teamData.name || bid.teamName,
                soldToTeamShortName: teamData.shortName || "",
                soldPriceCr: bid.bidAmountCr,
                soldAt: now,
              });

              return {
                ok: true as const,
                teamName: teamData.name || bid.teamName,
                shortName: teamData.shortName || "",
                logoUrl: teamData.logoUrl || "",
                squadCount: updatedPlayers.length,
                overseasCount: updatedPlayers.filter((pl) => pl.isOverseas)
                  .length,
                remainingPurse: nextPurse,
              };
            });

            if (result.ok) {
              awarded = true;
              awardedSummary.push(
                `${player.name} → ${result.teamName} (${bid.bidAmountCr} Cr)`
              );

              for (const b of bidsForPlayer) {
                await updateDoc(doc(db, "unsoldRequests", b.id), {
                  status: b.id === bid.id ? "won" : "lost",
                }).catch(() => {});
              }

              const teamLabel = result.shortName
                ? `${result.teamName} (${result.shortName})`
                : result.teamName;
              await setDoc(doc(db, "notices", `unsold_sold_${player.id}`), {
                kind: "sold_player",
                category: "Sold Out",
                title: `UNSOLD SOLD · ${player.name} → ${teamLabel}`,
                scheduleText: formatDateTime(new Date(now).toISOString()),
                linkUrl: settings.auctionLink || "",
                imageUrl: "",
                playerName: player.name,
                playerRole: player.role,
                playerCountry: player.country,
                isOverseas: player.isOverseas,
                soldPriceCr: bid.bidAmountCr,
                squadNumber: result.squadCount,
                squadCount: result.squadCount,
                squadLimit: 25,
                overseasCount: result.overseasCount,
                overseasLimit: 8,
                teamId: bid.teamId,
                teamName: result.teamName,
                teamShortName: result.shortName,
                teamLogoUrl: result.logoUrl,
                remainingPurseCr: result.remainingPurse,
                message: `${player.name} awarded to ${teamLabel} as highest unsold bid (${bid.bidAmountCr} Cr). Remaining purse: ${result.remainingPurse} Cr.`,
                createdAt: now,
              });
              break;
            }
          } catch {
            // Try next highest bidder if this transaction failed
          }
        }

        if (!awarded) {
          skippedSummary.push(player.name);
        }
      }

      const msgParts: string[] = [];
      if (awardedSummary.length > 0) {
        msgParts.push(`Awarded: ${awardedSummary.join(", ")}.`);
      }
      if (tieSummary.length > 0) {
        msgParts.push(`15s Tie-Breaker started: ${tieSummary.join(", ")}.`);
      }
      if (skippedSummary.length > 0) {
        msgParts.push(
          `Could not award (purse/squad limits): ${skippedSummary.join(", ")}.`
        );
      }
      if (msgParts.length === 0) {
        msgParts.push("Unsold window closed. No bids were awarded.");
      }
      setStatusMsg(msgParts.join(" "));
    } finally {
      setIsFinalizingUnsold(false);
    }
  };

  const applyAuctionTypeAndNotify = async () => {
    setStatusMsg("");
    if (phaseLive) {
      setStatusMsg(
        `${activeMeta.label} is currently LIVE. Stop or wait for the timer to end before changing schedule or restarting.`
      );
      return;
    }
    if (!pendingAuctionType) {
      setStatusMsg("Please select Super Mega, Mini, or Mega Auction first.");
      return;
    }
    setIsApplyingMode(true);
    try {
      const now = Date.now();
      const batch = writeBatch(db);

      queueAuctionCycleNoticeDeletes(batch, settings.auctionPhaseNoticeId);

      if (pendingAuctionType === "super_mega") {
        const ok = window.confirm(
          "SUPER MEGA AUCTION RESET: Every franchise will be reset to 0 players and 200 Cr purse, and previous retention/release submissions will be cleared. Continue?"
        );
        if (!ok) {
          setIsApplyingMode(false);
          return;
        }

        for (const t of teams) {
          batch.update(doc(db, "teams", t.id), {
            players: [],
            totalPurse: 200,
            remainingPurse: 200,
            retainedCount: 0,
            rtmUsedCount: 0,
            auctionSubmittedMode: null,
            auctionSubmittedAt: 0,
          });
          batch.delete(doc(db, "auctionSubmissions", t.id));
        }

        const noticeRef = doc(collection(db, "notices"));
        batch.set(noticeRef, {
          kind: "standard",
          category: "Auction",
          title: "Super Mega Auction Reset — Fresh Start",
          scheduleText: formatDateTime(new Date(now).toISOString()),
          linkUrl: settings.auctionLink || "",
          imageUrl: "",
          message:
            "We are starting the Super Mega Auction. All teams have been reset to 0 players and ₹200 Cr purse.",
          createdAt: now,
        });

        batch.set(
          doc(db, "settings", "global"),
          {
            auctionType: "super_mega",
            auctionPhaseActive: false,
            auctionPhaseStopped: false,
            auctionPhaseStartIso: "",
            auctionPhaseEndIso: "",
            auctionPhaseAnnouncedAt: now,
            auctionPhaseNoticeId: noticeRef.id,
            auctionPhaseAutoCleanedEndIso: "",
            winnerTeamId: "",
            winnerTeamName: "",
            selectedPlaying11TeamId: "",
            selectedPlaying11TeamName: "",
          },
          { merge: true }
        );

        await batch.commit();
        hasManuallyPickedTypeRef.current = false;
        setPendingAuctionType(null);
        setStatusMsg(
          "Super Mega Auction applied: all teams reset to 0 players and 200 Cr."
        );
        return;
      }

      if (!phaseStartIso || !phaseEndIso) {
        setStatusMsg(
          "Please select both Start Date & Time and End Date & Time before starting Mini or Mega Auction."
        );
        return;
      }
      const sMs = new Date(phaseStartIso).getTime();
      const eMs = new Date(phaseEndIso).getTime();
      if (isNaN(sMs) || isNaN(eMs) || eMs <= sMs) {
        setStatusMsg("End Date & Time must be after Start Date & Time.");
        return;
      }

      const ok = window.confirm(
        `${AUCTION_META[pendingAuctionType].label.toUpperCase()}: Open timed window (${formatDateTime(phaseStartIso)} – ${formatDateTime(phaseEndIso)}) and notify all owners on the Notice Board?`
      );
      if (!ok) return;

      for (const t of teams) {
        batch.update(doc(db, "teams", t.id), {
          auctionSubmittedMode: null,
          auctionSubmittedAt: 0,
        });
        batch.delete(doc(db, "auctionSubmissions", t.id));
      }

      const noticeRef = doc(collection(db, "notices"));
      batch.set(noticeRef, {
        kind: "standard",
        category: "Auction",
        title:
          pendingAuctionType === "mini"
            ? "Mini Auction — Timed Release Window Open"
            : "Mega Auction — Timed 6-Player Retention Window Open",
        scheduleText: `${formatDateTime(phaseStartIso)} – ${formatDateTime(phaseEndIso)}`,
        linkUrl: settings.auctionLink || "",
        imageUrl: "",
        message:
          pendingAuctionType === "mini"
            ? `We are conducting a Mini Auction from ${formatDateTime(phaseStartIso)} to ${formatDateTime(phaseEndIso)}. Release players to refund their price to your purse, then Submit, Edit (before timer ends), and Confirm.`
            : `We are conducting a Mega Auction from ${formatDateTime(phaseStartIso)} to ${formatDateTime(phaseEndIso)}. Select up to 6 players to retain (others release to pool), then Submit, Edit (before timer ends), and Confirm.`,
        createdAt: now,
      });

      batch.set(
        doc(db, "settings", "global"),
        {
          auctionType: pendingAuctionType,
          auctionPhaseActive: true,
          auctionPhaseStopped: false,
          auctionPhaseStartIso: phaseStartIso,
          auctionPhaseEndIso: phaseEndIso,
          auctionPhaseAnnouncedAt: now,
          auctionPhaseNoticeId: noticeRef.id,
          auctionPhaseAutoCleanedEndIso: "",
        },
        { merge: true }
      );

      autoExpiredNoticeRef.current = "";
      await batch.commit();
      setStatusMsg(
        `${AUCTION_META[pendingAuctionType].label} timer scheduled and announced to all owners.`
      );
    } finally {
      setIsApplyingMode(false);
    }
  };

  const stopAuctionPhase = async () => {
    const confirmed = window.confirm(
      "Stop the auction phase timer now? The auction notice will be removed automatically, owners will be locked, and this session will be saved to History."
    );
    if (!confirmed) return;

    const now = Date.now();
    const batch = writeBatch(db);
    queueAuctionCycleNoticeDeletes(batch, settings.auctionPhaseNoticeId);
    batch.set(
      doc(db, "settings", "global"),
      {
        auctionPhaseStopped: true,
        auctionPhaseActive: false,
        auctionPhaseNoticeId: "",
        auctionPhaseAutoCleanedEndIso: settings.auctionPhaseEndIso || "",
      },
      { merge: true }
    );

    const settledPurseByTeam = new Map<string, number>();

    for (const sub of validAuctionSubmissions) {
      const team = teams.find((t) => t.id === sub.teamId);
      let settledPurse = sub.remainingPurseAfter;
      if (!sub.purseSettled && sub.refundedCr > 0 && team) {
        settledPurse = Math.min(
          team.totalPurse,
          +(team.remainingPurse + sub.refundedCr).toFixed(2)
        );
        batch.update(doc(db, "teams", team.id), {
          players: sub.retainedPlayers,
          remainingPurse: settledPurse,
          auctionSubmittedMode: sub.mode,
        });
      }
      settledPurseByTeam.set(sub.teamId, settledPurse);
      batch.set(
        doc(db, "auctionSubmissions", sub.teamId),
        {
          status: "confirmed",
          purseSettled: true,
          remainingPurseAfter: settledPurse,
          confirmedAt: now,
        },
        { merge: true }
      );
    }

    if (validAuctionSubmissions.length > 0) {
      const mode: "mini" | "mega" =
        activeAuctionType === "mega" ? "mega" : "mini";
      const sessionKey = `${mode}_${settings.auctionPhaseStartIso || now}_${now}`;
      const historyRef = doc(db, "auctionHistory", sessionKey);
      batch.set(historyRef, {
        sessionKey,
        auctionName: AUCTION_META[mode].label,
        mode,
        reason: "stopped",
        startIso: settings.auctionPhaseStartIso || "",
        endIso: settings.auctionPhaseEndIso || new Date(now).toISOString(),
        endedAt: now,
        teams: buildSnapshotTeams(validAuctionSubmissions, settledPurseByTeam),
      });
    }

    await batch.commit();
    setStatusMsg(
      "Auction phase stopped. Notice removed automatically and session saved to History."
    );
  };

  const clearAuctionPhaseData = async () => {
    const ok = window.confirm(
      "Clear the old auction window dates and all current auction submissions?"
    );
    if (!ok) return;

    const batch = writeBatch(db);
    for (const sub of auctionSubmissions) {
      batch.delete(doc(db, "auctionSubmissions", sub.teamId));
    }
    queueAuctionCycleNoticeDeletes(batch, settings.auctionPhaseNoticeId);
    batch.set(
      doc(db, "settings", "global"),
      {
        auctionPhaseActive: false,
        auctionPhaseStopped: false,
        auctionPhaseStartIso: "",
        auctionPhaseEndIso: "",
        auctionPhaseNoticeId: "",
        auctionPhaseAutoCleanedEndIso: "",
      },
      { merge: true }
    );
    await batch.commit();
    setPhaseStartIso("");
    setPhaseEndIso("");
    hasManuallyPickedTypeRef.current = false;
    setPendingAuctionType(null);
    setStatusMsg("Cleared old auction window and submissions.");
  };

  const deleteHistorySession = async (sessionId: string) => {
    const ok = window.confirm("Delete this archived auction history session?");
    if (!ok) return;
    await deleteDoc(doc(db, "auctionHistory", sessionId));
    setStatusMsg("Archived auction session removed.");
  };

  const deleteP11HistorySession = async (sessionId: string) => {
    const ok = window.confirm("Delete this archived Playing 11 session?");
    if (!ok) return;
    await deleteDoc(doc(db, "playing11History", sessionId));
    setStatusMsg("Archived Playing 11 session removed.");
  };

  const deletePlaying11Submission = async (
    sub: ExtendedPlaying11Submission
  ) => {
    const ok = window.confirm(
      `Delete Playing 11 submission for "${sub.teamName}" from Current Window?`
    );
    if (!ok) return;
    await deleteDoc(doc(db, "playing11", sub.teamId));
    if (settings.selectedPlaying11TeamId === sub.teamId) {
      await saveSettings({
        selectedPlaying11TeamId: "",
        selectedPlaying11TeamName: "",
      });
    }
    if (settings.winnerTeamId === sub.teamId) {
      await saveSettings({
        winnerTeamId: "",
        winnerTeamName: "",
      });
    }
    if (p11FilterTeamId === sub.teamId) {
      setP11FilterTeamId("ALL");
    }
    setStatusMsg(`Deleted Playing 11 submission for ${sub.teamName}.`);
  };

  const clearCurrentPlaying11Window = async () => {
    if (submissions.length === 0) return;
    const ok = window.confirm(
      `Remove all ${submissions.length} Playing 11 submissions in Current Window?`
    );
    if (!ok) return;
    const batch = writeBatch(db);
    for (const sub of submissions) {
      batch.delete(doc(db, "playing11", sub.teamId));
    }
    await batch.commit();
    setP11FilterTeamId("ALL");
    if (settings.selectedPlaying11TeamId || settings.winnerTeamId) {
      await saveSettings({
        selectedPlaying11TeamId: "",
        selectedPlaying11TeamName: "",
        winnerTeamId: "",
        winnerTeamName: "",
      });
    }
    setStatusMsg("Cleared all Current Window Playing 11 submissions.");
  };

  const unlockTeamSubmission = async (
    teamId: string,
    teamNameLabel: string
  ) => {
    await updateDoc(doc(db, "teams", teamId), {
      auctionSubmittedMode: null,
      auctionSubmittedAt: 0,
    });
    setStatusMsg(`Unlocked ${teamNameLabel} for re-submission.`);
  };

  const addPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg("");
    const team = teams.find((t) => t.id === selectedTeamId);
    if (!team) {
      setStatusMsg("Create and select a team first.");
      return;
    }

    const price = parseFloat(pPrice);
    if (isNaN(price) || price < 0) {
      setStatusMsg("Enter a valid price in Cr.");
      return;
    }

    if (team.players.length >= 25) {
      setStatusMsg(`${team.name} already has the maximum 25 players.`);
      return;
    }

    const overseas = isOverseasCountry(pCountry);
    const currentOverseas = team.players.filter((p) => p.isOverseas).length;
    if (overseas && currentOverseas >= 8) {
      setStatusMsg(`${team.name} already has the maximum 8 overseas players.`);
      return;
    }

    if (price > team.remainingPurse) {
      setStatusMsg(
        `Insufficient purse. ${team.name} only has ${team.remainingPurse} Cr left.`
      );
      return;
    }

    const now = Date.now();
    const newPlayer: Player = {
      id: `${now}`,
      name: pName.trim(),
      role: pRole,
      country: pCountry,
      isOverseas: overseas,
      priceCr: price,
      addedAt: now,
    };

    const updatedPlayers = [...team.players, newPlayer];
    const nextRemainingPurse = +(team.remainingPurse - price).toFixed(2);
    await updateDoc(doc(db, "teams", team.id), {
      players: updatedPlayers,
      remainingPurse: nextRemainingPurse,
    });

    const teamLabel = team.shortName
      ? `${team.name} (${team.shortName})`
      : team.name;
    await setDoc(doc(db, "notices", "latest_sold_player"), {
      kind: "sold_player",
      category: "Sold Out",
      title: `SOLD OUT · ${newPlayer.name} → ${teamLabel}`,
      scheduleText: formatDateTime(new Date(now).toISOString()),
      linkUrl: settings.auctionLink || "",
      imageUrl: "",
      playerName: newPlayer.name,
      playerRole: newPlayer.role,
      playerCountry: newPlayer.country,
      isOverseas: overseas,
      soldPriceCr: price,
      squadNumber: updatedPlayers.length,
      squadCount: updatedPlayers.length,
      squadLimit: 25,
      overseasCount: updatedPlayers.filter((p) => p.isOverseas).length,
      overseasLimit: 8,
      teamId: team.id,
      teamName: team.name,
      teamShortName: team.shortName || "",
      teamLogoUrl: team.logoUrl || "",
      remainingPurseCr: nextRemainingPurse,
      message: `${newPlayer.name} (${newPlayer.role} · ${
        overseas ? "Overseas" : "Indian"
      }) sold to ${teamLabel} for ${price} Cr. Remaining purse: ${nextRemainingPurse} Cr.`,
      createdAt: now,
    });

    setStatsTeamId(team.id);
    setPName("");
    setPPrice("");
    setStatusMsg(
      `Added ${newPlayer.name} (${price} Cr) to ${team.name} and updated the Notice Board.`
    );
  };

  const removePlayer = async (
    team: TeamWithBrand,
    playerId: string,
    playerName: string,
    priceCr: number
  ) => {
    const confirmed = window.confirm(
      `Remove "${playerName}" from ${team.name}? ${priceCr} Cr will be refunded to the team's remaining purse.`
    );
    if (!confirmed) return;

    const updatedPlayers = team.players.filter((p) => p.id !== playerId);
    const refundedPurse = Math.min(
      team.totalPurse,
      +(team.remainingPurse + priceCr).toFixed(2)
    );

    await updateDoc(doc(db, "teams", team.id), {
      players: updatedPlayers,
      remainingPurse: refundedPurse,
    });

    setStatusMsg(
      `Removed ${playerName} from ${team.name}. Refunded ${priceCr} Cr. Purse left: ${refundedPurse} Cr.`
    );
  };

  const saveSettings = async (partial: Partial<ExtendedSettings>) => {
    const next = { ...settings, ...partial };
    setSettings(next);
    await setDoc(doc(db, "settings", "global"), next, { merge: true });
    setStatusMsg("Settings saved.");
  };

  const allowedTradeIds = settings.allowedTradeTeamIds ?? [];

  const toggleTeamTradePermission = (teamId: string) => {
    const exists = allowedTradeIds.includes(teamId);
    const nextIds = exists
      ? allowedTradeIds.filter((id) => id !== teamId)
      : [...allowedTradeIds, teamId];
    setSettings((prev) => ({ ...prev, allowedTradeTeamIds: nextIds }));
  };

  const allowAllTeamsToTrade = () => {
    setSettings((prev) => ({
      ...prev,
      allowedTradeTeamIds: teams.map((t) => t.id),
    }));
  };

  const revokeAllTeamsTrade = () => {
    setSettings((prev) => ({ ...prev, allowedTradeTeamIds: [] }));
  };

  const confirmTradingWindow = async () => {
    setStatusMsg("");
    if (!settings.tradeStartIso || !settings.tradeEndIso) {
      setStatusMsg(
        "Please select both Start Date & Time and End Date & Time first."
      );
      return;
    }
    const startMs = new Date(settings.tradeStartIso).getTime();
    const endMs = new Date(settings.tradeEndIso).getTime();
    if (isNaN(startMs) || isNaN(endMs) || endMs <= startMs) {
      setStatusMsg("End Date & Time must be after Start Date & Time.");
      return;
    }
    if (allowedTradeIds.length === 0) {
      setStatusMsg(
        "Please select at least one team allowed to trade before confirming."
      );
      return;
    }
    const now = Date.now();
    autoExpiredTradeNoticeRef.current = "";
    await saveSettings({
      tradeStartIso: settings.tradeStartIso,
      tradeEndIso: settings.tradeEndIso,
      allowedTradeTeamIds: allowedTradeIds,
      tradeConfirmed: true,
      tradeFrozen: false,
      tradeAutoCleanedEndIso: "",
    });

    await setDoc(doc(db, "notices", "trading_window_notice"), {
      kind: "standard",
      category: "Trading",
      title: "Trading Control Room — Official Trade Window Open",
      scheduleText: `${formatDateTime(settings.tradeStartIso)} – ${formatDateTime(settings.tradeEndIso)}`,
      linkUrl: settings.auctionLink || "",
      imageUrl: "",
      message: `Trading Control Room is scheduled from ${formatDateTime(settings.tradeStartIso)} to ${formatDateTime(settings.tradeEndIso)}. ${allowedTradeIds.length} of ${teams.length} franchises are permitted to send, accept, reject, or counter trade proposals.`,
      createdAt: now,
    });

    setStatusMsg(
      "Trading window confirmed, timer started, and Notice Board announced."
    );
  };

  const toggleFreezeTrading = async () => {
    const nextFrozen = !settings.tradeFrozen;
    await saveSettings({ tradeFrozen: nextFrozen });
    setStatusMsg(
      nextFrozen
        ? "Trading window frozen. All trades are paused."
        : "Trading window resumed and live."
    );
  };

  const deleteTradingWindow = async () => {
    const confirmed = window.confirm(
      "Delete this trading window? This will clear the schedule, timer, team permissions, and remove its Notice Board bulletin."
    );
    if (!confirmed) return;
    await deleteDoc(doc(db, "notices", "trading_window_notice")).catch(
      () => {}
    );
    await saveSettings({
      tradeStartIso: "",
      tradeEndIso: "",
      allowedTradeTeamIds: [],
      tradeConfirmed: false,
      tradeFrozen: false,
      tradeAutoCleanedEndIso: "",
    });
    setStatusMsg("Trading window and its Notice Board bulletin deleted.");
  };

  const confirmP11Window = async () => {
    setStatusMsg("");
    const startIso = settings.p11StartIso ?? "";
    const endIso = settings.p11EndIso ?? "";
    if (!startIso || !endIso) {
      setStatusMsg(
        "Please select both Start Date & Time and End / Auto-Freeze Date & Time first."
      );
      return;
    }
    const startMs = new Date(startIso).getTime();
    const endMs = new Date(endIso).getTime();
    if (isNaN(startMs) || isNaN(endMs) || endMs <= startMs) {
      setStatusMsg("End Date & Time must be after Start Date & Time.");
      return;
    }
    const currentNow = Date.now();
    const withinWindow = currentNow >= startMs && currentNow <= endMs;

    const sessionKey = `p11_${startIso}_${endIso}`;
    await setDoc(
      doc(db, "playing11History", sessionKey),
      {
        sessionKey,
        startIso,
        endIso,
        savedAt: currentNow,
        submissions,
      },
      { merge: true }
    );

    autoExpiredP11NoticeRef.current = "";
    await saveSettings({
      p11StartIso: startIso,
      p11EndIso: endIso,
      p11Confirmed: true,
      p11Frozen: false,
      playing11Requested: withinWindow,
      p11AutoCleanedEndIso: "",
    });

    await setDoc(doc(db, "notices", "playing11_window_notice"), {
      kind: "standard",
      category: "Playing 11",
      title: "Playing 11 Control Room — Match-Day Submission Window",
      scheduleText: `${formatDateTime(startIso)} – ${formatDateTime(endIso)}`,
      linkUrl: settings.auctionLink || "",
      imageUrl: "",
      message: `Playing 11 submission window is scheduled from ${formatDateTime(startIso)} to ${formatDateTime(endIso)}. Franchise owners must select 11 players (max 4 overseas) and assign Captain, Vice-Captain, and Wicketkeeper before the deadline.`,
      createdAt: currentNow,
    });

    setStatusMsg(
      withinWindow
        ? "Playing 11 window confirmed, archived, announced on Notice Board, and active now."
        : "Playing 11 window confirmed, archived, announced on Notice Board, and scheduled."
    );
  };

  const toggleFreezeP11 = async () => {
    const nextFrozen = !settings.p11Frozen;
    await saveSettings({
      p11Frozen: nextFrozen,
      playing11Requested: nextFrozen ? false : true,
    });
    setStatusMsg(
      nextFrozen
        ? "Playing 11 submissions frozen."
        : "Playing 11 submissions resumed."
    );
  };

  const deleteP11Window = async () => {
    const confirmed = window.confirm(
      "Delete this Playing 11 window? This will clear its schedule, timer, request status, and remove its Notice Board bulletin (past sessions stay in History)."
    );
    if (!confirmed) return;
    await deleteDoc(doc(db, "notices", "playing11_window_notice")).catch(
      () => {}
    );
    await saveSettings({
      p11StartIso: "",
      p11EndIso: "",
      p11Confirmed: false,
      p11Frozen: false,
      playing11Requested: false,
      p11AutoCleanedEndIso: "",
    });
    setStatusMsg("Playing 11 window and its Notice Board bulletin deleted.");
  };

  const sendP11RequestToTeams = async () => {
    if (!p11Live) {
      setStatusMsg(
        "Send Request to Teams is only available during the scheduled active window."
      );
      return;
    }
    await saveSettings({ playing11Requested: true });
    setStatusMsg("Playing 11 request sent and open for all teams.");
  };

  const resolveRolePlayerName = (
    explicitName: string | undefined,
    playerId: string | undefined,
    roster: EnrichedOrderedPlayer[],
    team?: TeamWithBrand
  ) => {
    if (explicitName && explicitName.trim()) return explicitName.trim();
    if (!playerId) return "Not Set";
    const fromRoster = roster.find((p) => p.id === playerId)?.name;
    if (fromRoster) return fromRoster;
    const fromTeam = team?.players.find((p) => p.id === playerId)?.name;
    if (fromTeam) return fromTeam;
    return "Not Set";
  };

  const getSubmissionRoster = (sub: ExtendedPlaying11Submission) => {
    const team = teams.find((t) => t.id === sub.teamId);
    const squadPlayers: EnrichedOrderedPlayer[] =
      sub.orderedPlayers && sub.orderedPlayers.length > 0
        ? sub.orderedPlayers
        : sub.orderedPlayerIds.map((pid) => {
            const matched = team?.players.find((pl) => pl.id === pid);
            if (matched) return matched;
            return {
              id: pid,
              name: `Player (${pid})`,
              role: "Squad Player",
              country: "",
              isOverseas: false,
              priceCr: 0,
            };
          });

    const overseasCount =
      typeof sub.overseasCount === "number"
        ? sub.overseasCount
        : squadPlayers.filter((p) => p.isOverseas).length;

    const captainLabel = resolveRolePlayerName(
      sub.captainName,
      sub.captainId,
      squadPlayers,
      team
    );
    const viceCaptainLabel = resolveRolePlayerName(
      sub.viceCaptainName,
      sub.viceCaptainId,
      squadPlayers,
      team
    );
    const wkLabel = resolveRolePlayerName(
      sub.wicketkeeperName,
      sub.wicketkeeperId,
      squadPlayers,
      team
    );

    return {
      team,
      squadPlayers,
      overseasCount,
      captainLabel,
      viceCaptainLabel,
      wkLabel,
    };
  };

  const copyPlaying11Text = async (sub: ExtendedPlaying11Submission) => {
    const {
      team,
      squadPlayers,
      overseasCount,
      captainLabel,
      viceCaptainLabel,
      wkLabel,
    } = getSubmissionRoster(sub);
    const shortCode = sub.teamShortName || team?.shortName;
    const header = `${sub.teamName}${shortCode ? ` (${shortCode})` : ""} — Playing 11`;
    const meta = `Captain: ${captainLabel} | Vice-Captain: ${viceCaptainLabel} | Wicketkeeper: ${wkLabel} | Overseas: ${overseasCount}/4`;
    const lines = squadPlayers.map((p, idx) => {
      const tags: string[] = [];
      if (p.id === sub.captainId) tags.push("C");
      if (p.id === sub.viceCaptainId) tags.push("VC");
      if (p.id === sub.wicketkeeperId) tags.push("WK");
      if (p.isOverseas) tags.push("Overseas");
      const tagSuffix = tags.length > 0 ? ` [${tags.join(", ")}]` : "";
      return `${String(idx + 1).padStart(2, "0")}. ${p.name} — ${p.role}${tagSuffix}`;
    });

    const formattedText = [header, meta, "", ...lines].join("\n");

    try {
      await navigator.clipboard.writeText(formattedText);
      setCopiedTeamId(sub.teamId);
      setStatusMsg(
        `Copied ${sub.teamName} Playing 11 with roles to clipboard.`
      );
      setTimeout(() => {
        setCopiedTeamId((prev) => (prev === sub.teamId ? null : prev));
      }, 2000);
    } catch {
      setStatusMsg("Could not copy to clipboard. Check browser permissions.");
    }
  };

  const selectPerfectPlaying11 = async (sub: ExtendedPlaying11Submission) => {
    const isAlreadySelected = settings.selectedPlaying11TeamId === sub.teamId;
    if (isAlreadySelected) {
      await saveSettings({
        selectedPlaying11TeamId: "",
        selectedPlaying11TeamName: "",
      });
      setStatusMsg(`Cleared selected Playing 11 (${sub.teamName}).`);
      return;
    }
    await saveSettings({
      selectedPlaying11TeamId: sub.teamId,
      selectedPlaying11TeamName: sub.teamName,
    });
    setStatusMsg(`Selected ${sub.teamName} as the official Playing 11.`);
  };

  const shareOnWhatsApp = () => {
    if (!settings.auctionLink) return;
    const text = encodeURIComponent(
      `Join the Cricket Auction Hub Live: ${settings.auctionLink}`
    );
    window.open(`https://wa.me/?text=${text}`, "_blank");
  };

  const announceWinner = async (team: TeamWithBrand) => {
    await saveSettings({ winnerTeamId: team.id, winnerTeamName: team.name });
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 4 * 1024 * 1024) {
      setStatusMsg("Please select an image smaller than 4 MB.");
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, size, size);

        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

        const compressed = canvas.toDataURL("image/jpeg", 0.85);
        setNoticeImageUrl(compressed);
        setStatusMsg("Banner image ready to publish.");
      };
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const publishNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg("");

    const finalCategory =
      noticeCategory === "Other"
        ? customCategory.trim() || "General"
        : noticeCategory;

    const startFormatted = formatDateTime(noticeStartDateTime);
    const endFormatted = formatDateTime(noticeEndDateTime);
    const scheduleText =
      startFormatted && endFormatted
        ? `${startFormatted} – ${endFormatted}`
        : startFormatted || endFormatted || "";

    await addDoc(collection(db, "notices"), {
      kind: "standard",
      category: finalCategory,
      title: noticeTitle.trim(),
      scheduleText,
      linkUrl: noticeLink.trim(),
      imageUrl: noticeImageUrl || "",
      message: noticeMessage.trim(),
      createdAt: Date.now(),
    });

    setCustomCategory("");
    setNoticeTitle("");
    setNoticeStartDateTime("");
    setNoticeEndDateTime("");
    setNoticeImageUrl("");
    setNoticeMessage("");
    setStatusMsg(`Notice published under "${finalCategory}".`);
  };

  const removeNotice = async (id: string) => {
    await deleteDoc(doc(db, "notices", id));
    setStatusMsg("Notice removed.");
  };

  const totalPlayersSold = teams.reduce((sum, t) => sum + t.players.length, 0);
  const statsTeam = teams.find((t) => t.id === statsTeamId) ?? teams[0];

  const statsSpentCr = statsTeam
    ? +statsTeam.players.reduce((sum, p) => sum + p.priceCr, 0).toFixed(2)
    : 0;
  const statsOverseasCount = statsTeam
    ? statsTeam.players.filter((p) => p.isOverseas).length
    : 0;
  const statsIndianCount = statsTeam
    ? statsTeam.players.length - statsOverseasCount
    : 0;
  const statsTopBuy =
    statsTeam && statsTeam.players.length > 0
      ? [...statsTeam.players].sort((a, b) => b.priceCr - a.priceCr)[0]
      : null;

  const filteredPlayers = statsTeam
    ? roleFilter === "ALL"
      ? statsTeam.players
      : statsTeam.players.filter((p) => p.role === roleFilter)
    : [];

  const filteredUnsoldPlayers = unsoldPlayers.filter((p) => {
    const matchesStatus = unsoldFilter === "ALL" || p.status === unsoldFilter;
    const matchesRole =
      unsoldRoleFilter === "ALL" || p.role === unsoldRoleFilter;
    return matchesStatus && matchesRole;
  });

  const activeTiebreakers = unsoldTiebreakers.filter(
    (tb) => tb.status === "active"
  );

  const unsoldPendingCount = unsoldPlayers.filter(
    (p) => p.status === "unsold"
  ).length;
  const unsoldSoldCount = unsoldPlayers.filter(
    (p) => p.status === "sold"
  ).length;
  const unsoldOverseasCount = unsoldPlayers.filter(
    (p) => p.status === "unsold" && p.isOverseas
  ).length;

  const tradingStatus = !isTradeActive
    ? "Draft"
    : tradeExpired
    ? "Ended / Frozen"
    : settings.tradeFrozen
    ? "Frozen"
    : tradeUpcoming
    ? "Scheduled"
    : "Live Now";

  const countdownTargetMs = tradeUpcoming
    ? tradeStartTs - (nowTs ?? 0)
    : tradeLive
    ? tradeEndTs - (nowTs ?? 0)
    : 0;
  const countdown = formatCountdown(countdownTargetMs);

  const p11Status = !isP11Active
    ? "Draft"
    : p11Expired
    ? "Ended / Frozen"
    : settings.p11Frozen
    ? "Frozen"
    : p11Upcoming
    ? "Scheduled"
    : "Live Now";

  const p11CountdownTargetMs = p11Upcoming
    ? p11StartTs - (nowTs ?? 0)
    : p11Live
    ? p11EndTs - (nowTs ?? 0)
    : 0;
  const p11Countdown = formatCountdown(p11CountdownTargetMs);

  const visibleSubmissions =
    p11FilterTeamId === "ALL"
      ? submissions
      : submissions.filter((sub) => sub.teamId === p11FilterTeamId);

  const selectedPerfectSubmission = submissions.find(
    (s) => s.teamId === settings.selectedPlaying11TeamId
  );

  const filteredHistory =
    historyModeFilter === "ALL"
      ? auctionHistory
      : auctionHistory.filter((h) => h.mode === historyModeFilter);

  const renderPlaying11Card = (sub: ExtendedPlaying11Submission) => {
    const isWinner = settings.winnerTeamId === sub.teamId;
    const isPerfectXI = settings.selectedPlaying11TeamId === sub.teamId;
    const isCopied = copiedTeamId === sub.teamId;
    const {
      team,
      squadPlayers,
      overseasCount,
      captainLabel,
      viceCaptainLabel,
      wkLabel,
    } = getSubmissionRoster(sub);

    return (
      <div
        key={sub.teamId}
        className={`bg-white border rounded-2xl overflow-hidden flex flex-col transition-shadow ${
          isWinner || isPerfectXI
            ? "border-[#2E6F40] shadow-[0_10px_28px_rgba(46,111,64,0.12)]"
            : "border-slate-200 shadow-[0_4px_18px_rgba(15,31,53,0.04)] hover:shadow-[0_8px_24px_rgba(15,31,53,0.07)]"
        }`}
      >
        <div
          className={`px-5 py-4 border-b space-y-3 ${
            isWinner
              ? "bg-[#0F1F35] border-[#0F1F35] text-white"
              : "bg-[#F8FAF9] border-slate-200 text-[#0F1F35]"
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`w-11 h-11 rounded-full overflow-hidden flex items-center justify-center shrink-0 border ${
                isWinner
                  ? "border-emerald-400/50 bg-white/10 text-white"
                  : "border-slate-200 bg-[#0F1F35] text-white"
              }`}
            >
              {team?.logoUrl ? (
                <img
                  src={team.logoUrl}
                  alt={sub.teamName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span
                  className={`${oswald.className} text-xs font-bold tracking-wider`}
                >
                  {getTeamInitials(
                    sub.teamName,
                    sub.teamShortName || team?.shortName
                  )}
                </span>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h3
                  className={`${oswald.className} text-lg font-bold uppercase tracking-wide leading-tight break-words`}
                >
                  {sub.teamName}
                </h3>
                {(sub.teamShortName || team?.shortName) && (
                  <span
                    className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded ${
                      isWinner
                        ? "bg-[#2E6F40] text-white"
                        : "bg-white border border-slate-200 text-[#0F1F35]"
                    }`}
                  >
                    {sub.teamShortName || team?.shortName}
                  </span>
                )}
              </div>
              <p
                className={`text-xs mt-0.5 ${
                  isWinner ? "text-emerald-200" : "text-slate-500"
                }`}
              >
                {squadPlayers.length} Players · {overseasCount} Overseas
                {sub.ownerName || team?.ownerName
                  ? ` · ${sub.ownerName || team?.ownerName}`
                  : ""}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`px-2.5 py-1 rounded-lg font-semibold ${
                isWinner
                  ? "bg-white/15 text-white"
                  : "bg-white border border-slate-200 text-[#0F1F35]"
              }`}
            >
              Captain: {captainLabel}
            </span>
            <span
              className={`px-2.5 py-1 rounded-lg font-semibold ${
                isWinner
                  ? "bg-emerald-500/20 text-emerald-200"
                  : "bg-[#F3F8F5] text-[#2E6F40]"
              }`}
            >
              VC: {viceCaptainLabel}
            </span>
            <span
              className={`px-2.5 py-1 rounded-lg font-semibold ${
                isWinner
                  ? "bg-white/10 text-slate-100"
                  : "bg-white border border-slate-200 text-slate-600"
              }`}
            >
              WK: {wkLabel}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
            <button
              type="button"
              onClick={() => copyPlaying11Text(sub)}
              className={`h-9 px-3 rounded-xl border text-xs font-semibold transition ${
                isCopied
                  ? "bg-[#2E6F40] border-[#2E6F40] text-white"
                  : isWinner
                  ? "bg-white/10 border-white/25 text-white hover:bg-white/20"
                  : "bg-white border-slate-300 text-[#0F1F35] hover:bg-slate-50"
              }`}
            >
              {isCopied ? "Copied" : "Copy XI"}
            </button>

            <button
              type="button"
              onClick={() => selectPerfectPlaying11(sub)}
              className={`h-9 px-3 rounded-xl border text-xs font-semibold transition ${
                isPerfectXI
                  ? "bg-[#0F1F35] border-[#0F1F35] text-white"
                  : isWinner
                  ? "bg-white border-white text-[#0F1F35] hover:bg-slate-100"
                  : "bg-white border-slate-300 text-[#0F1F35] hover:bg-slate-50"
              }`}
            >
              {isPerfectXI ? "Selected" : "Select XI"}
            </button>

            <button
              type="button"
              disabled={isWinner}
              onClick={() => team && announceWinner(team)}
              className={`h-9 px-3 rounded-xl text-xs font-semibold transition ${
                isWinner
                  ? "bg-[#2E6F40] text-white cursor-default"
                  : "bg-[#2E6F40] hover:bg-[#255a34] text-white"
              }`}
            >
              {isWinner ? "Winner" : "Set Winner"}
            </button>

            <button
              type="button"
              onClick={() => deletePlaying11Submission(sub)}
              className="h-9 px-3 rounded-xl border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 text-xs font-semibold transition"
            >
              Delete
            </button>
          </div>
        </div>

        <ol className="divide-y divide-slate-100 flex-1 bg-white">
          {squadPlayers.map((p, idx) => {
            const isCap = p.id === sub.captainId;
            const isVc = p.id === sub.viceCaptainId;
            const isWk = p.id === sub.wicketkeeperId;
            const badges: string[] = [];
            if (isCap) badges.push("C");
            if (isVc) badges.push("VC");
            if (isWk) badges.push("WK");
            if (p.isOverseas) badges.push("Overseas");

            return (
              <li
                key={`${sub.teamId}-${p.id}-${idx}`}
                className="px-5 py-2.5 flex items-center justify-between gap-2 text-sm hover:bg-[#F8FAF9]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-6 h-6 rounded-md text-[11px] font-bold tabular-nums flex items-center justify-center shrink-0 bg-[#F3F8F5] text-[#2E6F40]">
                    {String(idx + 1).padStart(2, "0")}
                  </span>
                  <div className="min-w-0">
                    <span className="font-semibold text-[#0F1F35] truncate block leading-tight">
                      {p.name}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {p.role}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {badges.map((b) => (
                    <span
                      key={b}
                      className={`px-2 py-0.5 text-[10px] font-semibold rounded-md ${
                        b === "C" || b === "VC"
                          ? "bg-[#0F1F35] text-white"
                          : "bg-[#F3F8F5] text-[#2E6F40]"
                      }`}
                    >
                      {b}
                    </span>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>

        <div className="px-5 py-2.5 bg-[#F8FAF9] border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
          <span>
            {sub.submittedAt
              ? `Filed ${new Date(sub.submittedAt).toLocaleString("en-IN", {
                  day: "2-digit",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: true,
                })}`
              : "Verified XI"}
          </span>
          <span className="font-semibold text-[#0F1F35]">
            {isWinner ? "Winner" : isPerfectXI ? "Selected XI" : "Submitted"}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-dvh w-full bg-[#F8FAFC] text-[#0F1F35] flex flex-col">
      <div className="h-1 w-full flex shrink-0">
        <div className="flex-1 bg-[#2E6F40]" />
        <div className="flex-1 bg-[#0F1F35]" />
        <div className="flex-1 bg-[#2E6F40]" />
      </div>

      <header className="w-full bg-white border-b border-slate-200 sticky top-0 z-20 shrink-0">
        <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div
              className={`${oswald.className} text-xl sm:text-2xl lg:text-3xl font-bold tracking-wide uppercase select-none leading-none`}
            >
              <span className="text-[#0F1F35]">CRICKET </span>
              <span className="text-[#2E6F40]">AUCTION </span>
              <span className="text-[#0F1F35]">HUB</span>
            </div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mt-1">
              Admin Dashboard · {activeMeta.label} ({activeMeta.seasons})
            </p>
          </div>

          <button
            type="button"
            disabled={signingOut}
            onClick={handleSignOut}
            className="px-4 py-2 text-xs font-bold uppercase tracking-wider text-[#2E6F40] border border-[#2E6F40]/30 bg-white rounded-xl hover:bg-[#F3F8F5] transition shrink-0 disabled:opacity-60"
          >
            {signingOut ? "Signing Out..." : "Sign Out"}
          </button>
        </div>
      </header>

      <main className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-6 lg:py-8 space-y-6 flex-1">
        {/* Auction Cycle Controller */}
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
          <div className="px-6 py-4 bg-[#F8FAF9] border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#2E6F40]">
                Auction Cycle Controller
              </span>
              <h2
                className={`${oswald.className} text-xl font-bold uppercase tracking-wide text-[#0F1F35]`}
              >
                Select Auction Type & Window Timer
              </h2>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-3 py-1 rounded-full bg-[#F3F8F5] border border-[#2E6F40]/30 text-[11px] font-bold uppercase text-[#2E6F40]">
                {phaseLive
                  ? `${activeMeta.label} · Live`
                  : phaseEndedOrStopped
                  ? `${activeMeta.label} · Ended`
                  : `Active: ${activeMeta.label}`}
              </span>
              {phaseLive && (
                <button
                  type="button"
                  onClick={stopAuctionPhase}
                  className="px-3.5 h-8 rounded-lg text-[11px] font-bold uppercase tracking-wider bg-red-600 hover:bg-red-700 text-white transition"
                >
                  Stop Window
                </button>
              )}
              {hasPhaseWindow && !phaseLive && (
                <button
                  type="button"
                  onClick={clearAuctionPhaseData}
                  className="px-3.5 h-8 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 transition"
                >
                  Clear Window
                </button>
              )}
            </div>
          </div>

          <div className="p-5 lg:p-6 space-y-4">
            <div className="grid sm:grid-cols-3 gap-3">
              {(["super_mega", "mini", "mega"] as AuctionType[]).map(
                (typeKey) => {
                  const m = AUCTION_META[typeKey];
                  const selected = pendingAuctionType === typeKey;
                  return (
                    <button
                      key={typeKey}
                      type="button"
                      disabled={phaseLive}
                      onClick={() => {
                        hasManuallyPickedTypeRef.current = true;
                        setPendingAuctionType((prev) =>
                          prev === typeKey ? null : typeKey
                        );
                      }}
                      className={`rounded-xl border p-4 text-left transition ${
                        selected
                          ? "bg-[#F3F8F5] border-[#2E6F40] ring-1 ring-[#2E6F40]/25"
                          : "bg-white border-slate-200 hover:border-slate-300"
                      } disabled:opacity-65 disabled:cursor-not-allowed`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`${oswald.className} text-base font-bold uppercase text-[#0F1F35]`}
                        >
                          {m.label}
                        </span>
                        <span className="text-[10px] font-bold text-[#2E6F40]">
                          {m.seasons}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1">{m.desc}</p>
                    </button>
                  );
                }
              )}
            </div>

            {(pendingAuctionType === "mini" ||
              pendingAuctionType === "mega") && (
              <div className="rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 space-y-2">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1.5">
                      Start Date & Time *
                    </label>
                    <input
                      type="datetime-local"
                      disabled={phaseLive}
                      value={phaseStartIso}
                      onChange={(e) => setPhaseStartIso(e.target.value)}
                      className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1.5">
                      End Date & Time *
                    </label>
                    <input
                      type="datetime-local"
                      disabled={phaseLive}
                      value={phaseEndIso}
                      onChange={(e) => setPhaseEndIso(e.target.value)}
                      className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                    />
                  </div>
                </div>
                {phaseLive && (
                  <p className="text-[11px] font-semibold text-amber-700">
                    Schedule editing is locked while {activeMeta.label} is live.
                    Stop or wait for the timer to end to reschedule.
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="space-y-0.5">
                <div className="text-xs text-slate-500">
                  Submissions received:{" "}
                  <strong className="text-[#0F1F35]">
                    {validAuctionSubmissions.length} / {teams.length}
                  </strong>{" "}
                  teams · Saved Sessions:{" "}
                  <strong className="text-[#2E6F40]">
                    {auctionHistory.length}
                  </strong>
                </div>
                {hasPhaseWindow && (
                  <div className="text-[11px] text-slate-500">
                    Window: {formatDateTime(settings.auctionPhaseStartIso || "")}{" "}
                    – {formatDateTime(settings.auctionPhaseEndIso || "")}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {hasPhaseWindow && !settings.auctionPhaseStopped && (
                  <span className="px-3 py-1.5 rounded-xl bg-[#F8FAF9] border border-slate-200 text-xs font-bold tabular-nums text-[#0F1F35]">
                    {phaseExpired
                      ? "Ended"
                      : phaseUpcoming
                      ? "Starts"
                      : "Left"}
                    : {phaseCountdown.days}d {phaseCountdown.hours}h{" "}
                    {phaseCountdown.minutes}m {phaseCountdown.seconds}s
                  </span>
                )}

                <button
                  type="button"
                  disabled={isApplyingMode || phaseLive || !pendingAuctionType}
                  onClick={applyAuctionTypeAndNotify}
                  className="h-10 px-6 rounded-xl bg-[#2E6F40] hover:bg-[#255a34] disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-bold uppercase tracking-wider transition shrink-0"
                >
                  {phaseLive
                    ? "Timer Live (Stop to Restart)"
                    : isApplyingMode
                    ? "Applying..."
                    : !pendingAuctionType
                    ? "Select Auction Type"
                    : pendingAuctionType === "super_mega"
                    ? "Reset All Teams (0 Players / 200 Cr)"
                    : "Announce & Start Timer"}
                </button>
              </div>
            </div>

            {validAuctionSubmissions.length > 0 && !phaseEndedOrStopped && (
              <div className="pt-4 border-t border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#0F1F35]">
                    Live Team Submission Status (Full Lists Unlock After End / Stop)
                  </span>
                  <span className="px-2.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                    Timer running
                  </span>
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {validAuctionSubmissions.map((sub) => (
                    <div
                      key={sub.teamId}
                      className="rounded-xl border border-slate-200 bg-[#F8FAF9] px-4 py-3 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-bold text-[#0F1F35] truncate">
                        {sub.teamName}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-bold uppercase text-[#2E6F40]">
                        {sub.status || "submitted"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {auctionHistory.length > 0 && (
              <div className="pt-5 border-t border-slate-200 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3
                      className={`${oswald.className} text-lg font-bold uppercase tracking-wide text-[#0F1F35]`}
                    >
                      Final Team-Wise Release & Retention History
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Every completed or stopped Mini & Mega Auction session
                      with auction name, schedule, team logo, and rosters
                    </p>
                  </div>

                  <div className="inline-flex rounded-xl bg-[#F8FAF9] border border-slate-200 p-1 gap-1">
                    {(["ALL", "mini", "mega"] as const).map((modeFilter) => (
                      <button
                        key={modeFilter}
                        type="button"
                        onClick={() => setHistoryModeFilter(modeFilter)}
                        className={`px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase transition ${
                          historyModeFilter === modeFilter
                            ? "bg-[#2E6F40] text-white"
                            : "text-slate-600 hover:bg-white"
                        }`}
                      >
                        {modeFilter === "ALL"
                          ? `All (${auctionHistory.length})`
                          : modeFilter === "mini"
                          ? "Mini"
                          : "Mega"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-5">
                  {filteredHistory.map((session, sIdx) => (
                    <section
                      key={session.id}
                      className="rounded-2xl border border-slate-200 bg-[#F8FAF9] overflow-hidden"
                    >
                      <div className="px-5 py-3.5 bg-[#0F1F35] text-white flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 rounded bg-[#2E6F40] text-[10px] font-bold uppercase">
                              Session #{auctionHistory.length - sIdx}
                            </span>
                            <h4
                              className={`${oswald.className} text-lg font-bold uppercase tracking-wide`}
                            >
                              {session.auctionName}
                            </h4>
                            <span className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold uppercase text-emerald-300">
                              {session.reason === "stopped"
                                ? "Stopped by Admin"
                                : "Timer Ended"}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-300 mt-1">
                            {session.startIso
                              ? `${formatDateTime(session.startIso)} – `
                              : ""}
                            {formatDateTime(session.endIso)} · Recorded:{" "}
                            {new Date(session.endedAt).toLocaleString("en-IN")}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => deleteHistorySession(session.id)}
                          className="px-3 h-8 rounded-lg bg-white/10 hover:bg-red-600 text-white text-[10px] font-bold uppercase transition"
                        >
                          Remove Session
                        </button>
                      </div>

                      <div className="p-4 grid md:grid-cols-2 gap-4">
                        {session.teams.map((sub) => {
                          const liveTeam = teams.find(
                            (t) => t.id === sub.teamId
                          );
                          const logo = sub.teamLogoUrl || liveTeam?.logoUrl;
                          const shortCode =
                            sub.teamShortName || liveTeam?.shortName;

                          return (
                            <article
                              key={`${session.id}-${sub.teamId}`}
                              className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                            >
                              <div className="px-4 py-3 bg-[#F8FAF9] border-b border-slate-200 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="w-10 h-10 rounded-full border border-slate-200 bg-[#0F1F35] text-white overflow-hidden flex items-center justify-center shrink-0">
                                    {logo ? (
                                      <img
                                        src={logo}
                                        alt={sub.teamName}
                                        className="w-full h-full object-cover"
                                      />
                                    ) : (
                                      <span
                                        className={`${oswald.className} text-xs font-bold`}
                                      >
                                        {getTeamInitials(
                                          sub.teamName,
                                          shortCode
                                        )}
                                      </span>
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="font-bold text-sm text-[#0F1F35] truncate">
                                      {sub.teamName}
                                      {shortCode ? ` (${shortCode})` : ""}
                                    </div>
                                    <div className="text-[11px] text-slate-500">
                                      {sub.ownerName ? `${sub.ownerName} · ` : ""}
                                      Refund: +{sub.refundedCr} Cr · Purse:{" "}
                                      {sub.remainingPurseAfter} Cr
                                    </div>
                                  </div>
                                </div>
                                {sub.teamId &&
                                  teams.some((t) => t.id === sub.teamId) && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        unlockTeamSubmission(
                                          sub.teamId,
                                          sub.teamName
                                        )
                                      }
                                      className="px-2.5 h-7 rounded-lg border border-slate-300 bg-white text-[10px] font-bold uppercase text-slate-600 hover:text-[#0F1F35] shrink-0"
                                    >
                                      Unlock
                                    </button>
                                  )}
                              </div>

                              <div className="p-4 grid sm:grid-cols-2 gap-3 text-xs">
                                <div>
                                  <div className="font-bold uppercase text-[#2E6F40] mb-1">
                                    Retained ({sub.retainedPlayers.length})
                                  </div>
                                  {sub.retainedPlayers.length > 0 ? (
                                    <ul className="space-y-1 text-[#0F1F35]">
                                      {sub.retainedPlayers.map((p) => (
                                        <li key={p.id}>
                                          {p.name} ({p.priceCr} Cr)
                                        </li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <span className="text-slate-400">None</span>
                                  )}
                                </div>
                                <div>
                                  <div className="font-bold uppercase text-red-600 mb-1">
                                    Released ({sub.releasedPlayers.length})
                                  </div>
                                  {sub.releasedPlayers.length > 0 ? (
                                    <ul className="space-y-1 text-[#0F1F35]">
                                      {sub.releasedPlayers.map((p) => (
                                        <li key={p.id}>
                                          {p.name} (+{p.priceCr} Cr)
                                        </li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <span className="text-slate-400">None</span>
                                  )}
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Top Dashboard Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-5">
          <div className="bg-white border border-slate-200 rounded-2xl px-6 py-4 shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Teams
            </div>
            <div
              className={`${oswald.className} text-2xl lg:text-3xl font-bold text-[#0F1F35] mt-1 truncate`}
            >
              {teams.length}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl px-6 py-4 shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Players Sold
            </div>
            <div
              className={`${oswald.className} text-2xl lg:text-3xl font-bold text-[#0F1F35] mt-1 truncate`}
            >
              {totalPlayersSold}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl px-6 py-4 shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Unsold Pool
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                  isUnsoldWindowOpen
                    ? "bg-[#F3F8F5] text-[#2E6F40] border border-[#2E6F40]/30"
                    : "bg-slate-100 text-slate-500"
                }`}
              >
                {isUnsoldWindowOpen ? "Open" : "Closed"}
              </span>
            </div>
            <div className="flex items-center gap-4 mt-1.5 flex-wrap">
              <div className="flex items-baseline gap-1.5">
                <span
                  className={`${oswald.className} text-2xl lg:text-3xl font-bold text-amber-600 tabular-nums`}
                >
                  {unsoldPendingCount}
                </span>
                <span className="text-[11px] font-bold uppercase text-slate-500">
                  Unsold
                </span>
              </div>
              <span className="h-5 w-px bg-slate-200" />
              <div className="flex items-baseline gap-1.5">
                <span
                  className={`${oswald.className} text-2xl lg:text-3xl font-bold text-[#2E6F40] tabular-nums`}
                >
                  {unsoldSoldCount}
                </span>
                <span className="text-[11px] font-bold uppercase text-slate-500">
                  Sold Out
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Navigation Bar (Unsold Players placed right after 02 Add Player) */}
        <nav
          aria-label="Admin sections"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 w-full shrink-0"
        >
          {(
            [
              { id: "teams", code: "01", label: "Teams & Purses" },
              { id: "players", code: "02", label: "Add Player" },
              { id: "unsold", code: "03", label: "Unsold Players" },
              { id: "trading", code: "04", label: "Trading Window" },
              { id: "playing11", code: "05", label: "Playing 11" },
              { id: "notices", code: "06", label: "Notice Board" },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setStatusMsg("");
                }}
                className={`group relative text-left px-4 py-3.5 rounded-xl border transition-all duration-150 overflow-hidden ${
                  active
                    ? "bg-white border-[#2E6F40] text-[#0F1F35] shadow-[0_6px_20px_rgba(46,111,64,0.10)]"
                    : "bg-white/80 border-slate-200 text-slate-600 hover:bg-white hover:border-slate-300 hover:text-[#0F1F35]"
                }`}
              >
                <span
                  className={`block h-0.5 w-full absolute left-0 bottom-0 transition-all ${
                    active
                      ? "bg-[#2E6F40]"
                      : "bg-transparent group-hover:bg-slate-200"
                  }`}
                />
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[10px] font-bold tracking-[0.18em] uppercase ${
                      active ? "text-[#2E6F40]" : "text-slate-400"
                    }`}
                  >
                    {item.code}
                  </span>
                  <span
                    className={`w-1.5 h-1.5 rounded-full transition ${
                      active
                        ? "bg-[#2E6F40]"
                        : "bg-slate-200 group-hover:bg-slate-300"
                    }`}
                  />
                </div>
                <div className="mt-1 text-sm font-bold tracking-tight whitespace-nowrap">
                  {item.label}
                </div>
              </button>
            );
          })}
        </nav>

        {statusMsg && (
          <div className="px-4 py-3 rounded-xl bg-[#F3F8F5] border border-[#2E6F40]/30 text-[#2E6F40] text-sm font-semibold">
            {statusMsg}
          </div>
        )}

        <section className="w-full min-h-[540px]">
          {/* 01: TEAMS & PURSES */}
          {tab === "teams" && (
            <div className="grid lg:grid-cols-12 gap-6 items-start min-h-[540px]">
              <form
                onSubmit={createTeam}
                className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(15,31,53,0.03)]"
              >
                <div className="px-6 py-4 bg-[#0F1F35] text-white">
                  <h2
                    className={`${oswald.className} text-xl font-bold uppercase tracking-wide`}
                  >
                    Create Team
                  </h2>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    Default purse is 200 Cr (editable per team)
                  </p>
                </div>

                <div className="p-6 space-y-4">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2">
                      Team Logo (Circle)
                    </label>
                    <div className="flex items-center gap-4 p-3.5 rounded-xl border border-dashed border-slate-300 bg-[#F8FAF9]">
                      <div className="w-16 h-16 rounded-full border-2 border-[#2E6F40]/30 bg-white overflow-hidden flex items-center justify-center shrink-0 shadow-xs">
                        {teamLogoUrl ? (
                          <img
                            src={teamLogoUrl}
                            alt="Team logo preview"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span
                            className={`${oswald.className} text-sm font-bold tracking-wider text-[#0F1F35]`}
                          >
                            {getTeamInitials(teamName, teamShortName)}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="px-3 py-1.5 bg-[#2E6F40] hover:bg-[#255a34] text-white text-[10px] font-bold uppercase tracking-wider rounded-lg cursor-pointer transition">
                            {teamLogoUrl ? "Change Logo" : "Upload Logo"}
                            <input
                              type="file"
                              accept="image/*"
                              onChange={handleTeamLogoUpload}
                              className="sr-only"
                            />
                          </label>
                          {teamLogoUrl && (
                            <button
                              type="button"
                              onClick={() => setTeamLogoUrl("")}
                              className="px-2.5 py-1.5 bg-white border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 hover:bg-red-50 text-[10px] font-bold uppercase tracking-wider rounded-lg transition"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                        <p className="text-[10px] text-slate-500">
                          PNG, JPG or WebP · Auto-cropped to circle
                        </p>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                      Team Full Name
                    </label>
                    <input
                      required
                      placeholder="e.g., Royal Challengers Bengaluru"
                      value={teamName}
                      onChange={(e) => setTeamName(e.target.value)}
                      className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                    />
                  </div>

                  <div className="grid grid-cols-5 gap-3">
                    <div className="col-span-2">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Short Name
                      </label>
                      <input
                        required
                        maxLength={5}
                        placeholder="e.g., RCB"
                        value={teamShortName}
                        onChange={(e) =>
                          setTeamShortName(e.target.value.toUpperCase())
                        }
                        className="w-full h-11 px-3 border border-slate-300 rounded-xl text-sm font-bold uppercase tracking-wider bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      />
                    </div>
                    <div className="col-span-3">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Owner Name
                      </label>
                      <input
                        required
                        placeholder="Enter owner name"
                        value={ownerName}
                        onChange={(e) => setOwnerName(e.target.value)}
                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 space-y-4">
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Owner Login Username
                      </label>
                      <input
                        required
                        placeholder="Assign username"
                        value={tUsername}
                        onChange={(e) => setTUsername(e.target.value)}
                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Owner Login Password
                      </label>
                      <input
                        required
                        placeholder="Assign password"
                        value={tPassword}
                        onChange={(e) => setTPassword(e.target.value)}
                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="w-full h-11 bg-[#2E6F40] hover:bg-[#255a34] text-white rounded-xl text-xs font-bold uppercase tracking-wider transition mt-2"
                  >
                    Create Team
                  </button>
                </div>
              </form>

              <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
                <div className="px-6 py-4 bg-[#0F1F35] text-white flex items-center justify-between gap-4">
                  <div>
                    <h2
                      className={`${oswald.className} text-xl font-bold uppercase tracking-wide`}
                    >
                      Registered Teams
                    </h2>
                    <p className="text-[11px] text-slate-300 mt-0.5">
                      Edit login credentials, adjust purses, unlock submissions,
                      or delete teams
                    </p>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-bold uppercase tracking-wider text-emerald-300 shrink-0">
                    {teams.length} {teams.length === 1 ? "Team" : "Teams"}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left min-w-[820px]">
                    <thead className="bg-[#F3F8F5] text-[#0F1F35] border-b border-slate-200 text-[10px] font-bold uppercase tracking-[0.14em]">
                      <tr>
                        <th className="px-6 py-3.5">Team / Owner</th>
                        <th className="px-5 py-3.5">Credentials</th>
                        <th className="px-5 py-3.5">Purse Balance</th>
                        <th className="px-5 py-3.5">Squad & Status</th>
                        <th className="px-6 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {teams.map((t) => {
                        const os = t.players.filter((p) => p.isOverseas).length;
                        const bat = t.players.filter(
                          (p) => p.role === "Batsman"
                        ).length;
                        const bowl = t.players.filter(
                          (p) => p.role === "Bowler"
                        ).length;
                        const ar = t.players.filter(
                          (p) => p.role === "All-Rounder"
                        ).length;
                        const wk = t.players.filter(
                          (p) => p.role === "Wicketkeeper"
                        ).length;
                        const pursePct =
                          t.totalPurse > 0
                            ? Math.min(
                                100,
                                Math.max(
                                  0,
                                  (t.remainingPurse / t.totalPurse) * 100
                                )
                              )
                            : 0;
                        const isEditing = editingTeamId === t.id;

                        return (
                          <tr
                            key={t.id}
                            className="hover:bg-[#F8FAF9] transition align-middle"
                          >
                            <td className="px-6 py-4">
                              <div className="flex items-center gap-3.5">
                                <div className="w-11 h-11 rounded-full border border-slate-200 bg-[#0F1F35] text-white overflow-hidden flex items-center justify-center shrink-0">
                                  {t.logoUrl ? (
                                    <img
                                      src={t.logoUrl}
                                      alt={t.name}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <span
                                      className={`${oswald.className} text-xs font-bold tracking-wider`}
                                    >
                                      {getTeamInitials(t.name, t.shortName)}
                                    </span>
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-bold text-[#0F1F35] leading-tight">
                                      {t.name}
                                    </span>
                                    {t.shortName && (
                                      <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] rounded-md bg-[#F4F6FA] border border-[#0F1F35]/15 text-[#0F1F35]">
                                        {t.shortName}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-xs text-slate-500 mt-0.5">
                                    Owner: {t.ownerName}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="px-5 py-4 text-xs text-slate-600 min-w-[185px]">
                              {isEditing ? (
                                <div className="space-y-2">
                                  <div>
                                    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-0.5">
                                      Username
                                    </label>
                                    <input
                                      type="text"
                                      value={editUsername}
                                      onChange={(e) =>
                                        setEditUsername(e.target.value)
                                      }
                                      className="w-full h-8 px-2.5 border border-[#2E6F40]/50 rounded-lg text-xs bg-white text-[#0F1F35] focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-0.5">
                                      Password
                                    </label>
                                    <input
                                      type="text"
                                      value={editPassword}
                                      onChange={(e) =>
                                        setEditPassword(e.target.value)
                                      }
                                      className="w-full h-8 px-2.5 border border-[#2E6F40]/50 rounded-lg text-xs bg-white text-[#0F1F35] focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20"
                                    />
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div>
                                    User:{" "}
                                    <strong className="text-[#0F1F35]">
                                      {t.username}
                                    </strong>
                                  </div>
                                  <div className="mt-0.5">
                                    Pass:{" "}
                                    <strong className="text-[#0F1F35]">
                                      {t.password}
                                    </strong>
                                  </div>
                                </>
                              )}
                            </td>

                            <td className="px-5 py-4 min-w-[140px]">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="font-bold text-[#2E6F40]">
                                  {t.remainingPurse} Cr
                                </span>
                                <span className="text-[11px] text-slate-400">
                                  / {t.totalPurse} Cr
                                </span>
                              </div>
                              <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#2E6F40]"
                                  style={{ width: `${pursePct}%` }}
                                />
                              </div>
                            </td>

                            <td className="px-5 py-4 text-xs">
                              <div className="font-bold text-[#0F1F35]">
                                {t.players.length}/25 Total · {os}/8 Overseas
                              </div>
                              <div className="flex flex-wrap gap-1 mt-1.5">
                                {[
                                  { k: "BAT", v: bat },
                                  { k: "BOWL", v: bowl },
                                  { k: "AR", v: ar },
                                  { k: "WK", v: wk },
                                ].map((r) => (
                                  <span
                                    key={r.k}
                                    className="px-1.5 py-0.5 text-[10px] font-bold bg-[#F3F8F5] border border-[#2E6F40]/20 text-[#2E6F40] rounded"
                                  >
                                    {r.k} {r.v}
                                  </span>
                                ))}
                                {t.auctionSubmittedMode && (
                                  <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase bg-amber-50 border border-amber-300 text-amber-800 rounded">
                                    Locked ({t.auctionSubmittedMode})
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="px-6 py-4 text-right">
                              {isEditing ? (
                                <div className="inline-flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => saveCredentials(t)}
                                    className="px-3.5 h-8 bg-[#2E6F40] hover:bg-[#255a34] text-white rounded-lg text-[11px] font-semibold tracking-wide transition shadow-xs whitespace-nowrap"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingTeamId(null)}
                                    className="px-3.5 h-8 border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 rounded-lg text-[11px] font-semibold tracking-wide transition whitespace-nowrap"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => startEditCredentials(t)}
                                    className="px-3 h-8 border border-slate-200 bg-white text-[#0F1F35] hover:border-[#0F1F35]/40 hover:bg-[#F4F6FA] rounded-lg text-[11px] font-semibold transition whitespace-nowrap"
                                  >
                                    Edit Login
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => editTeamPurse(t)}
                                    className="px-3 h-8 border border-[#2E6F40]/30 bg-[#F3F8F5] text-[#2E6F40] hover:bg-[#2E6F40] hover:text-white hover:border-[#2E6F40] rounded-lg text-[11px] font-semibold transition whitespace-nowrap"
                                  >
                                    Edit Purse
                                  </button>
                                  {t.auctionSubmittedMode && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        unlockTeamSubmission(t.id, t.name)
                                      }
                                      className="px-3 h-8 border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 rounded-lg text-[11px] font-semibold transition whitespace-nowrap"
                                    >
                                      Unlock
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => deleteTeam(t)}
                                    className="px-3 h-8 border border-transparent bg-transparent text-slate-400 hover:text-red-600 hover:bg-red-50 hover:border-red-200 rounded-lg text-[11px] font-semibold transition whitespace-nowrap"
                                  >
                                    Delete
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {teams.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-6 py-16 text-center">
                            <p
                              className={`${oswald.className} text-lg font-bold uppercase tracking-wide text-slate-500`}
                            >
                              No Teams Registered Yet
                            </p>
                            <p className="text-xs text-slate-400 mt-1">
                              Use the Create Team form on the left to add your
                              first franchise.
                            </p>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 02: ADD PLAYER */}
          {tab === "players" && (
            <div className="space-y-6 min-h-[540px]">
              <form
                onSubmit={addPlayer}
                className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(15,31,53,0.03)]"
              >
                <div className="px-6 py-4 bg-[#0F1F35] text-white flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2
                      className={`${oswald.className} text-xl font-bold uppercase tracking-wide`}
                    >
                      Add Purchased Player
                    </h2>
                    <p className="text-[11px] text-slate-300 mt-0.5">
                      Enforces max 25 squad players, max 8 overseas & purse
                      balance checks
                    </p>
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-[0.16em] px-2.5 py-1 rounded bg-white/10 border border-white/15 text-emerald-300">
                    Auction Entry
                  </span>
                </div>

                <div className="p-6 sm:p-7 space-y-5">
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Select Team
                      </label>
                      <select
                        value={selectedTeamId}
                        onChange={(e) => setSelectedTeamId(e.target.value)}
                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      >
                        {teams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.shortName ? `${t.shortName} — ` : ""}
                            {t.name} ({t.players.length}/25, {t.remainingPurse}{" "}
                            Cr left)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Player Name
                      </label>
                      <input
                        required
                        value={pName}
                        onChange={(e) => setPName(e.target.value)}
                        placeholder="Enter player name"
                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Role
                      </label>
                      <select
                        value={pRole}
                        onChange={(e) => setPRole(e.target.value as PlayerRole)}
                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      >
                        <option value="Batsman">Batsman</option>
                        <option value="Bowler">Bowler</option>
                        <option value="All-Rounder">All-Rounder</option>
                        <option value="Wicketkeeper">Wicketkeeper</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Country
                      </label>
                      <select
                        value={pCountry}
                        onChange={(e) => setPCountry(e.target.value)}
                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      >
                        {ALL_COUNTRIES.map((c) => (
                          <option key={c} value={c}>
                            {c} {c !== "India" ? "(Overseas)" : "(Indian)"}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Sold Price (Cr)
                      </label>
                      <input
                        required
                        type="number"
                        step="0.01"
                        min="0"
                        value={pPrice}
                        onChange={(e) => setPPrice(e.target.value)}
                        placeholder="e.g., 12.5"
                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">
                      Classification:{" "}
                      <strong className="text-[#0F1F35]">
                        {isOverseasCountry(pCountry) ? "Overseas" : "Indian"}
                      </strong>
                    </span>
                    <button
                      type="submit"
                      className="w-full sm:w-auto px-7 h-11 bg-[#2E6F40] hover:bg-[#255a34] text-white rounded-xl text-xs font-bold uppercase tracking-wider transition"
                    >
                      Add Player to Team
                    </button>
                  </div>
                </div>
              </form>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
                <div className="px-6 py-4 bg-[#F3F8F5] border-b border-slate-200 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    {statsTeam && (
                      <div className="w-11 h-11 rounded-full border border-slate-200 bg-[#0F1F35] text-white overflow-hidden flex items-center justify-center shrink-0">
                        {statsTeam.logoUrl ? (
                          <img
                            src={statsTeam.logoUrl}
                            alt={statsTeam.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span
                            className={`${oswald.className} text-xs font-bold tracking-wider`}
                          >
                            {getTeamInitials(
                              statsTeam.name,
                              statsTeam.shortName
                            )}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="min-w-0">
                      <h3
                        className={`${oswald.className} text-lg sm:text-xl font-bold uppercase tracking-wide text-[#0F1F35] truncate`}
                      >
                        Team Stats Inspector
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                        {statsTeam
                          ? `${statsTeam.shortName ? `${statsTeam.shortName} · ` : ""}Owner: ${statsTeam.ownerName}`
                          : "Select a team to inspect stats"}
                      </p>
                    </div>
                  </div>

                  <div className="w-full md:w-72 shrink-0">
                    <label className="block text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500 mb-1">
                      Select Team (Stats)
                    </label>
                    <select
                      value={statsTeamId}
                      onChange={(e) => {
                        setStatsTeamId(e.target.value);
                        setRoleFilter("ALL");
                      }}
                      className="w-full h-10 px-3.5 border border-slate-300 rounded-xl text-sm font-semibold text-[#0F1F35] bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                    >
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.shortName ? `${t.shortName} — ` : ""}
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {statsTeam ? (
                  <div className="p-6 space-y-6">
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                      <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 p-3.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Purse Left
                        </div>
                        <div className="text-lg font-bold text-[#2E6F40] mt-0.5">
                          {statsTeam.remainingPurse} Cr
                        </div>
                      </div>
                      <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 p-3.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Total Spent
                        </div>
                        <div className="text-lg font-bold text-[#0F1F35] mt-0.5">
                          {statsSpentCr} Cr
                        </div>
                      </div>
                      <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 p-3.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Squad Size
                        </div>
                        <div className="text-lg font-bold text-[#0F1F35] mt-0.5">
                          {statsTeam.players.length}/25
                        </div>
                      </div>
                      <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 p-3.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          IND / Overseas
                        </div>
                        <div className="text-lg font-bold text-[#0F1F35] mt-0.5">
                          {statsIndianCount} / {statsOverseasCount}
                        </div>
                      </div>
                      <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 p-3.5 col-span-2 sm:col-span-1">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Top Buy
                        </div>
                        <div className="text-sm font-bold text-[#0F1F35] mt-1 truncate">
                          {statsTopBuy
                            ? `${statsTopBuy.name} (${statsTopBuy.priceCr} Cr)`
                            : "—"}
                        </div>
                      </div>
                    </div>

                    <div className="pt-4 border-t border-slate-100">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                        <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
                          Filter Squad by Role
                        </span>
                        {roleFilter !== "ALL" && (
                          <button
                            type="button"
                            onClick={() => setRoleFilter("ALL")}
                            className="text-[11px] font-bold uppercase tracking-wider text-[#2E6F40] hover:underline"
                          >
                            Reset Filter
                          </button>
                        )}
                      </div>

                      <div
                        role="tablist"
                        aria-label="Filter players by role"
                        className="inline-flex flex-wrap w-full sm:w-auto items-stretch bg-[#F8FAF9] border border-slate-200 rounded-xl p-1 gap-1"
                      >
                        {(
                          [
                            {
                              id: "ALL" as const,
                              label: "All Players",
                              count: statsTeam.players.length,
                            },
                            ...ROLE_LIST.map((role) => ({
                              id: role,
                              label: role,
                              count: statsTeam.players.filter(
                                (p) => p.role === role
                              ).length,
                            })),
                          ] as const
                        ).map((item) => {
                          const active = roleFilter === item.id;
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
                              className={`relative flex-1 sm:flex-initial inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg text-xs font-semibold transition-all duration-150 whitespace-nowrap ${
                                active
                                  ? "bg-white text-[#0F1F35] shadow-[0_2px_8px_rgba(15,31,53,0.08)] ring-1 ring-slate-200/80"
                                  : "text-slate-500 hover:text-[#0F1F35] hover:bg-white/60"
                              }`}
                            >
                              {active && (
                                <span className="absolute left-3 right-3 bottom-0 h-[2.5px] rounded-t-full bg-[#2E6F40]" />
                              )}
                              <span
                                className={
                                  active ? "font-bold tracking-tight" : ""
                                }
                              >
                                {item.label}
                              </span>
                              <span
                                className={`min-w-[20px] h-5 px-1.5 inline-flex items-center justify-center rounded-md text-[10px] font-bold tabular-nums transition-colors ${
                                  active
                                    ? "bg-[#0F1F35] text-white"
                                    : item.count > 0
                                    ? "bg-[#F3F8F5] text-[#2E6F40] border border-[#2E6F40]/20"
                                    : "bg-slate-200/70 text-slate-400"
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
                ) : (
                  <div className="p-12 text-center text-sm text-slate-400">
                    Create a team in tab 01 first.
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
                <div className="px-6 py-4 bg-[#0F1F35] text-white flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3
                      className={`${oswald.className} text-lg sm:text-xl font-bold uppercase tracking-wide`}
                    >
                      {statsTeam
                        ? `${statsTeam.name} — ${
                            roleFilter === "ALL"
                              ? "Full Squad"
                              : `${roleFilter}s`
                          }`
                        : "Squad Roster"}
                    </h3>
                    <p className="text-[11px] text-slate-300 mt-0.5">
                      Removing a player automatically refunds their sold price to
                      Purse Left
                    </p>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-bold uppercase tracking-wider text-emerald-300 shrink-0">
                    {filteredPlayers.length}{" "}
                    {filteredPlayers.length === 1 ? "Player" : "Players"}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left min-w-[820px]">
                    <thead className="bg-[#F3F8F5] text-[#0F1F35] border-b border-slate-200 text-[10px] font-bold uppercase tracking-[0.14em]">
                      <tr>
                        <th className="px-6 py-3.5 w-14">#</th>
                        <th className="px-5 py-3.5">Player Name</th>
                        <th className="px-5 py-3.5">Role</th>
                        <th className="px-5 py-3.5">Country / Type</th>
                        <th className="px-5 py-3.5">Added On</th>
                        <th className="px-5 py-3.5 text-right">Sold Price</th>
                        <th className="px-6 py-3.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPlayers.length > 0 ? (
                        filteredPlayers.map((p, idx) => (
                          <tr
                            key={p.id}
                            className="hover:bg-[#F8FAF9] transition"
                          >
                            <td className="px-6 py-3.5 text-xs font-bold text-slate-400">
                              {String(idx + 1).padStart(2, "0")}
                            </td>
                            <td className="px-5 py-3.5 font-bold text-[#0F1F35]">
                              {p.name}
                            </td>
                            <td className="px-5 py-3.5">
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-[#F4F6FA] border border-[#0F1F35]/15 text-[#0F1F35]">
                                {p.role}
                              </span>
                            </td>
                            <td className="px-5 py-3.5 text-slate-700">
                              <div className="flex items-center gap-2">
                                <span>{p.country}</span>
                                <span
                                  className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded border ${
                                    p.isOverseas
                                      ? "bg-[#F3F8F5] border-[#2E6F40]/25 text-[#2E6F40]"
                                      : "bg-slate-100 border-slate-200 text-slate-600"
                                  }`}
                                >
                                  {p.isOverseas ? "Overseas" : "Indian"}
                                </span>
                              </div>
                            </td>
                            <td className="px-5 py-3.5 text-xs text-slate-500 whitespace-nowrap">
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
                            <td className="px-5 py-3.5 text-right font-bold text-[#2E6F40] whitespace-nowrap">
                              {p.priceCr} Cr
                            </td>
                            <td className="px-6 py-3.5 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  statsTeam &&
                                  removePlayer(
                                    statsTeam,
                                    p.id,
                                    p.name,
                                    p.priceCr
                                  )
                                }
                                className="px-3 h-8 border border-slate-200 bg-white text-slate-500 hover:text-red-600 hover:bg-red-50 hover:border-red-200 rounded-lg text-[11px] font-semibold transition whitespace-nowrap"
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={7} className="px-6 py-14 text-center">
                            <p
                              className={`${oswald.className} text-base font-bold uppercase tracking-wide text-slate-500`}
                            >
                              {roleFilter !== "ALL"
                                ? `No ${roleFilter}s in this team yet`
                                : statsTeam
                                ? "No Players Added Yet"
                                : "No Team Selected"}
                            </p>
                            <p className="text-xs text-slate-400 mt-1">
                              {roleFilter !== "ALL"
                                ? "Select All Players above to view the full squad."
                                : statsTeam
                                ? "Add a purchased player using the form above to see them listed here."
                                : "Create or select a team to view its squad roster."}
                            </p>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 03: UNSOLD PLAYERS */}
          {tab === "unsold" && (
            <div className="space-y-6 min-h-[540px]">
              {/* Live 15s Tie-Breaker Shootouts */}
              {activeTiebreakers.length > 0 && (
                <div className="space-y-3">
                  {activeTiebreakers.map((tb) => {
                    const secsLeft = Math.max(
                      0,
                      Math.ceil((tb.endsAt - (nowTs ?? Date.now())) / 1000)
                    );
                    const submittedBids = Object.values(tb.bids || {}).sort(
                      (a, b) => b.amountCr - a.amountCr
                    );
                    const leader = submittedBids[0];

                    return (
                      <div
                        key={tb.playerId}
                        className="rounded-2xl border-2 border-amber-400 bg-white overflow-hidden shadow-[0_10px_28px_rgba(217,119,6,0.12)]"
                      >
                        <div className="px-5 py-3.5 bg-[#0F1F35] text-white flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="px-2.5 py-0.5 rounded bg-amber-500 text-[#0F1F35] text-[10px] font-bold uppercase tracking-wider">
                              Live Tie-Breaker · Round {tb.round}
                            </span>
                            <h3
                              className={`${oswald.className} text-xl font-bold uppercase tracking-wide`}
                            >
                              {tb.playerName} (Tied at {tb.tiedAmountCr} Cr)
                            </h3>
                          </div>

                          <div className="flex items-center gap-3">
                            <span
                              className={`${oswald.className} text-2xl font-bold text-amber-300 tabular-nums`}
                            >
                              {secsLeft}s Left
                            </span>
                            <button
                              type="button"
                              disabled={resolvingTieId === tb.playerId}
                              onClick={() => resolveTiebreakerRound(tb)}
                              className="h-9 px-4 rounded-xl bg-[#2E6F40] hover:bg-[#255a34] disabled:opacity-60 text-white text-xs font-bold uppercase tracking-wider transition"
                            >
                              {resolvingTieId === tb.playerId
                                ? "Confirming..."
                                : "Confirm Winner Now"}
                            </button>
                          </div>
                        </div>

                        <div className="p-4 sm:p-5 bg-amber-50/50 space-y-3">
                          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                            {tb.contenderTeams.map((c) => {
                              const b = tb.bids?.[c.teamId];
                              return (
                                <div
                                  key={c.teamId}
                                  className="rounded-xl border border-amber-200 bg-white px-4 py-3 flex items-center justify-between gap-2 text-xs"
                                >
                                  <span className="font-bold text-[#0F1F35] truncate">
                                    {c.teamName}
                                    {c.teamShortName
                                      ? ` (${c.teamShortName})`
                                      : ""}
                                  </span>
                                  <span className="font-bold text-[#2E6F40] tabular-nums shrink-0">
                                    {b
                                      ? `Bet ${b.amountCr} Cr`
                                      : "Waiting..."}
                                  </span>
                                </div>
                              );
                            })}
                          </div>

                          <div className="text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                            <span>
                              {leader
                                ? `Current highest tie-breaker bet: ${leader.teamName} (${leader.amountCr} Cr). Auto-confirms at 0s; ties repeat another 15s.`
                                : "Waiting for tied franchises to enter their 15s tie-breaker amounts."}
                            </span>
                            <span className="font-semibold text-amber-800">
                              {submittedBids.length} /{" "}
                              {tb.contenderTeams.length} submitted
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Official Control Room Banner */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_24px_rgba(15,31,53,0.05)]">
                <div
                  className={`h-1.5 w-full ${
                    isUnsoldWindowOpen ? "bg-[#2E6F40]" : "bg-[#0F1F35]"
                  }`}
                />
                <div className="px-4 py-4 sm:px-6 sm:py-5 bg-[#0F1F35] text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-300">
                        Control Room · Unsold Auction
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                          isUnsoldWindowOpen
                            ? "bg-[#2E6F40]/30 border-emerald-400/50 text-emerald-200"
                            : "bg-white/10 border-white/20 text-slate-200"
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isUnsoldWindowOpen
                              ? "bg-emerald-400 animate-pulse"
                              : "bg-slate-400"
                          }`}
                        />
                        {isUnsoldWindowOpen ? "LIVE · ACCEPTING BIDS" : "CLOSED"}
                      </span>
                    </div>
                    <h2
                      className={`${oswald.className} text-2xl sm:text-3xl font-bold uppercase tracking-wide leading-none`}
                    >
                      Unsold Players Pool
                    </h2>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 w-full sm:w-auto">
                    {!isUnsoldWindowOpen ? (
                      <button
                        type="button"
                        onClick={() => toggleUnsoldWindow(true)}
                        className="w-full sm:w-auto px-5 h-10 rounded-xl bg-[#2E6F40] hover:bg-[#255a34] text-white text-xs font-bold uppercase tracking-wider transition shadow-xs"
                      >
                        Open Unsold Window
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isFinalizingUnsold}
                        onClick={stopAndFinalizeUnsoldWindow}
                        className="w-full sm:w-auto px-5 h-10 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold uppercase tracking-wider transition shadow-xs"
                      >
                        {isFinalizingUnsold
                          ? "Finalizing..."
                          : "Stop & Award Highest Bids"}
                      </button>
                    )}

                    {!isUnsoldWindowOpen && unsoldPendingCount > 0 && (
                      <button
                        type="button"
                        disabled={isFinalizingUnsold}
                        onClick={stopAndFinalizeUnsoldWindow}
                        className="w-full sm:w-auto px-4 h-10 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 disabled:opacity-60 text-white text-xs font-bold uppercase tracking-wider transition"
                      >
                        {isFinalizingUnsold
                          ? "Finalizing..."
                          : "Finalize Pending Bids"}
                      </button>
                    )}
                  </div>
                </div>

                {/* Summary Counters */}
                <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 bg-[#F8FAF9]">
                  <div className="px-4 py-3.5 sm:px-6 sm:py-4">
                    <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">
                      Unsold Players
                    </div>
                    <div
                      className={`${oswald.className} text-3xl font-bold text-amber-600 mt-1 tabular-nums`}
                    >
                      {unsoldPendingCount}
                    </div>
                  </div>
                  <div className="px-4 py-3.5 sm:px-6 sm:py-4">
                    <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">
                      Sold Out Players
                    </div>
                    <div
                      className={`${oswald.className} text-3xl font-bold text-[#2E6F40] mt-1 tabular-nums`}
                    >
                      {unsoldSoldCount}
                    </div>
                  </div>
                  <div className="px-4 py-3.5 sm:px-6 sm:py-4">
                    <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">
                      Total Bid Requests
                    </div>
                    <div
                      className={`${oswald.className} text-3xl font-bold text-[#0F1F35] mt-1 tabular-nums`}
                    >
                      {unsoldRequests.length}
                    </div>
                  </div>
                  <div className="px-4 py-3.5 sm:px-6 sm:py-4">
                    <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">
                      Overseas Open
                    </div>
                    <div
                      className={`${oswald.className} text-3xl font-bold text-[#0F1F35] mt-1 tabular-nums`}
                    >
                      {unsoldOverseasCount}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid lg:grid-cols-12 gap-6 items-start">
                {/* Left Column: Add Unsold Player Form */}
                <form
                  onSubmit={addUnsoldPlayer}
                  className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(15,31,53,0.03)] lg:sticky lg:top-24"
                >
                  <div className="px-5 py-4 sm:px-6 bg-[#0F1F35] text-white flex items-center justify-between gap-2">
                    <div>
                      <h3
                        className={`${oswald.className} text-xl font-bold uppercase tracking-wide`}
                      >
                        Add Unsold Player
                      </h3>
                      <p className="text-[11px] text-slate-300 mt-0.5">
                        Enter player details & base price (Cr)
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded bg-white/10 border border-white/15 text-[10px] font-bold uppercase tracking-wider text-emerald-300 shrink-0">
                      New Entry
                    </span>
                  </div>

                  <div className="p-4 sm:p-6 space-y-4">
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Player Name *
                      </label>
                      <input
                        required
                        value={unsoldName}
                        onChange={(e) => setUnsoldName(e.target.value)}
                        placeholder="e.g., Glenn Maxwell"
                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                          Role *
                        </label>
                        <select
                          value={unsoldRole}
                          onChange={(e) =>
                            setUnsoldRole(e.target.value as PlayerRole)
                          }
                          className="w-full h-11 px-3 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                        >
                          <option value="Batsman">Batsman</option>
                          <option value="Bowler">Bowler</option>
                          <option value="All-Rounder">All-Rounder</option>
                          <option value="Wicketkeeper">Wicketkeeper</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                          Base Price (Cr) *
                        </label>
                        <input
                          required
                          type="number"
                          step="0.01"
                          min="0"
                          value={unsoldBasePrice}
                          onChange={(e) => setUnsoldBasePrice(e.target.value)}
                          placeholder="e.g., 2.0"
                          className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm font-semibold bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Country *
                      </label>
                      <select
                        value={unsoldCountry}
                        onChange={(e) => setUnsoldCountry(e.target.value)}
                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      >
                        {ALL_COUNTRIES.map((c) => (
                          <option key={c} value={c}>
                            {c} {c !== "India" ? "(Overseas)" : "(Indian)"}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="rounded-xl bg-[#F3F8F5] border border-[#2E6F40]/20 px-4 py-3 flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-600">
                        Category
                      </span>
                      <span className="font-bold uppercase tracking-wider text-[#2E6F40]">
                        {isOverseasCountry(unsoldCountry)
                          ? "Overseas Player"
                          : "Indian Player"}
                      </span>
                    </div>

                    <button
                      type="submit"
                      className="w-full h-11 bg-[#2E6F40] hover:bg-[#255a34] text-white rounded-xl text-xs font-bold uppercase tracking-wider transition shadow-xs"
                    >
                      + Add to Unsold Pool
                    </button>
                  </div>
                </form>

                {/* Right Column: Unsold Players & Incoming Requests */}
                <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
                  <div className="px-4 py-4 sm:px-6 bg-[#F3F8F5] border-b border-slate-200 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <h3
                          className={`${oswald.className} text-xl font-bold uppercase tracking-wide text-[#0F1F35]`}
                        >
                          Pool Roster & Team Bid Requests
                        </h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Highest bidder wins automatically when you stop &
                          finalize
                        </p>
                      </div>

                      <div className="grid grid-cols-3 sm:inline-flex rounded-xl bg-white border border-slate-200 p-1 gap-1 w-full sm:w-auto">
                        {(
                          [
                            { id: "ALL", label: `All (${unsoldPlayers.length})` },
                            {
                              id: "unsold",
                              label: `Unsold (${unsoldPendingCount})`,
                            },
                            {
                              id: "sold",
                              label: `Sold Out (${unsoldSoldCount})`,
                            },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setUnsoldFilter(f.id)}
                            className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-[10px] sm:text-[11px] font-bold uppercase transition truncate ${
                              unsoldFilter === f.id
                                ? "bg-[#2E6F40] text-white"
                                : "text-slate-600 hover:bg-[#F8FAF9]"
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                      {(["ALL", ...ROLE_LIST] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setUnsoldRoleFilter(r)}
                          className={`shrink-0 px-3 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider border transition ${
                            unsoldRoleFilter === r
                              ? "bg-[#0F1F35] border-[#0F1F35] text-white"
                              : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                          }`}
                        >
                          {r === "ALL" ? "All Roles" : r}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="p-3.5 sm:p-5 space-y-4 bg-[#F8FAF9]">
                    {filteredUnsoldPlayers.map((player) => {
                      const bids = unsoldRequests
                        .filter((r) => r.playerId === player.id)
                        .sort((a, b) => b.bidAmountCr - a.bidAmountCr);
                      const highestBid = bids[0];
                      const tb = unsoldTiebreakers.find(
                        (item) =>
                          item.playerId === player.id && item.status === "active"
                      );

                      return (
                        <article
                          key={player.id}
                          className={`rounded-2xl border overflow-hidden bg-white shadow-[0_3px_14px_rgba(15,31,53,0.03)] ${
                            player.status === "sold"
                              ? "border-[#2E6F40]/40"
                              : tb
                              ? "border-amber-400"
                              : "border-slate-200"
                          }`}
                        >
                          <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h4
                                  className={`${oswald.className} text-xl font-bold uppercase tracking-wide text-[#0F1F35]`}
                                >
                                  {player.name}
                                </h4>
                                <span className="px-2.5 py-0.5 rounded-md bg-[#F4F6FA] border border-[#0F1F35]/10 text-[10px] font-bold uppercase text-[#0F1F35]">
                                  {player.role}
                                </span>
                                <span
                                  className={`px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase border ${
                                    player.isOverseas
                                      ? "bg-amber-50 border-amber-200 text-amber-800"
                                      : "bg-[#F3F8F5] border-[#2E6F40]/20 text-[#2E6F40]"
                                  }`}
                                >
                                  {player.country} ·{" "}
                                  {player.isOverseas ? "Overseas" : "Indian"}
                                </span>
                              </div>
                              <div className="flex items-center gap-2.5 mt-1.5 text-xs text-slate-500 flex-wrap">
                                <span>
                                  Base Price:{" "}
                                  <strong className="text-[#0F1F35]">
                                    {player.basePriceCr} Cr
                                  </strong>
                                </span>
                                <span>·</span>
                                <span>
                                  Requests:{" "}
                                  <strong className="text-[#0F1F35]">
                                    {bids.length}
                                  </strong>
                                </span>
                                {highestBid && player.status === "unsold" && (
                                  <>
                                    <span>·</span>
                                    <span className="text-[#2E6F40] font-semibold">
                                      Leading: {highestBid.teamName} (
                                      {highestBid.bidAmountCr} Cr)
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto shrink-0">
                              {player.status === "sold" ? (
                                <span className="w-full sm:w-auto px-3 py-1.5 sm:py-1 rounded-xl sm:rounded-full bg-[#F3F8F5] border border-[#2E6F40]/35 text-[11px] font-bold uppercase text-[#2E6F40] text-center sm:text-left break-words">
                                  Sold Out · {player.soldToTeamName} (
                                  {player.soldPriceCr} Cr)
                                </span>
                              ) : tb ? (
                                <span className="w-full sm:w-auto px-3 py-1.5 sm:py-1 rounded-xl sm:rounded-full bg-amber-100 border border-amber-400 text-[11px] font-bold uppercase text-amber-900 text-center sm:text-left">
                                  Tie-Breaker R{tb.round}
                                </span>
                              ) : (
                                <span className="w-full sm:w-auto px-3 py-1.5 sm:py-1 rounded-xl sm:rounded-full bg-amber-50 border border-amber-300 text-[11px] font-bold uppercase text-amber-800 text-center sm:text-left">
                                  Unsold
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => deleteUnsoldPlayer(player)}
                                className="w-full sm:w-auto px-3 h-9 sm:h-8 rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 text-[10px] font-bold uppercase transition shrink-0"
                              >
                                Delete
                              </button>
                            </div>
                          </div>

                          <div className="px-3.5 py-3 sm:px-5 sm:py-3.5 bg-[#F8FAF9]">
                            {bids.length > 0 ? (
                              <div className="grid sm:grid-cols-2 gap-2.5">
                                {bids.map((b, idx) => {
                                  const teamObj = teams.find(
                                    (t) => t.id === b.teamId
                                  );
                                  const isTop = idx === 0;
                                  const isWinnerCard =
                                    b.status === "won" ||
                                    (player.status === "unsold" && isTop);

                                  return (
                                    <div
                                      key={b.id}
                                      className={`rounded-xl border px-3.5 py-3 sm:px-4 flex items-center justify-between gap-3 text-xs min-w-0 ${
                                        isWinnerCard
                                          ? "bg-[#F3F8F5] border-[#2E6F40]"
                                          : "bg-white border-slate-200"
                                      }`}
                                    >
                                      <div className="flex items-center gap-2.5 min-w-0">
                                        <div className="w-8 h-8 rounded-full bg-[#0F1F35] text-white flex items-center justify-center shrink-0 overflow-hidden">
                                          {teamObj?.logoUrl ? (
                                            <img
                                              src={teamObj.logoUrl}
                                              alt={b.teamName}
                                              className="w-full h-full object-cover"
                                            />
                                          ) : (
                                            <span
                                              className={`${oswald.className} text-[10px] font-bold`}
                                            >
                                              {getTeamInitials(
                                                teamObj?.name || b.teamName,
                                                teamObj?.shortName ||
                                                  b.teamShortName
                                              )}
                                            </span>
                                          )}
                                        </div>
                                        <div className="min-w-0">
                                          <div className="font-bold text-[#0F1F35] truncate">
                                            {teamObj?.name || b.teamName}
                                          </div>
                                          <div className="text-[10px] text-slate-500 truncate">
                                            {b.status === "won"
                                              ? "Winner · Purse Deducted"
                                              : player.status === "unsold" &&
                                                isTop
                                              ? "Highest Bid Leader"
                                              : b.status === "lost"
                                              ? "Outbid"
                                              : "Pending Request"}
                                          </div>
                                        </div>
                                      </div>
                                      <span
                                        className={`${oswald.className} text-lg font-bold text-[#2E6F40] shrink-0 tabular-nums whitespace-nowrap`}
                                      >
                                        {b.bidAmountCr} Cr
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="text-xs text-slate-400">
                                No team bid requests submitted for this player
                                yet.
                              </p>
                            )}
                          </div>
                        </article>
                      );
                    })}

                    {filteredUnsoldPlayers.length === 0 && (
                      <div className="py-16 text-center border-2 border-dashed border-slate-200 rounded-2xl bg-white">
                        <p
                          className={`${oswald.className} text-lg font-bold uppercase tracking-wide text-slate-500`}
                        >
                          No Unsold Players Found
                        </p>
                        <p className="text-xs text-slate-400 mt-1">
                          Add unsold players using the form on the left to build
                          your pool.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 04: TRADING WINDOW */}
          {tab === "trading" && (
            <div className="space-y-6 min-h-[540px]">
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_24px_rgba(15,31,53,0.04)]">
                <div
                  className={`h-1 w-full transition-colors ${
                    tradingStatus === "Live Now"
                      ? "bg-[#2E6F40]"
                      : tradingStatus === "Scheduled"
                      ? "bg-amber-500"
                      : tradingStatus === "Frozen" ||
                        tradingStatus === "Ended / Frozen"
                      ? "bg-red-500"
                      : "bg-[#0F1F35]"
                  }`}
                />

                <div className="px-6 py-4 bg-[#F8FAF9] border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-3 min-w-0">
                    <h2
                      className={`${oswald.className} text-xl font-bold uppercase tracking-wide text-[#0F1F35] leading-none`}
                    >
                      Trading Control Room
                    </h2>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-[0.14em] border ${
                        tradingStatus === "Live Now"
                          ? "bg-[#F3F8F5] border-[#2E6F40]/30 text-[#2E6F40]"
                          : tradingStatus === "Scheduled"
                          ? "bg-amber-50 border-amber-300/60 text-amber-700"
                          : tradingStatus === "Frozen" ||
                            tradingStatus === "Ended / Frozen"
                          ? "bg-red-50 border-red-200 text-red-700"
                          : "bg-slate-100 border-slate-200 text-slate-600"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          tradingStatus === "Live Now"
                            ? "bg-[#2E6F40] animate-pulse"
                            : tradingStatus === "Scheduled"
                            ? "bg-amber-500"
                            : tradingStatus === "Frozen" ||
                              tradingStatus === "Ended / Frozen"
                            ? "bg-red-500"
                            : "bg-slate-400"
                        }`}
                      />
                      {tradingStatus}
                    </span>
                  </div>

                  {isTradeActive && (
                    <div className="flex items-center gap-2 shrink-0">
                      {!tradeExpired && (
                        <button
                          type="button"
                          onClick={toggleFreezeTrading}
                          className={`inline-flex items-center gap-1.5 px-4 h-9 rounded-xl text-[11px] font-bold uppercase tracking-wider border transition ${
                            settings.tradeFrozen
                              ? "bg-[#2E6F40] border-[#2E6F40] text-white hover:bg-[#255a34]"
                              : "bg-white border-amber-300 text-amber-700 hover:bg-amber-50"
                          }`}
                        >
                          {settings.tradeFrozen ? "Resume" : "Freeze"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={deleteTradingWindow}
                        className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-red-600 hover:bg-red-50 hover:border-red-200 text-[11px] font-bold uppercase tracking-wider transition"
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>

                <div className="p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
                  <div className="space-y-1.5 min-w-0">
                    <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#2E6F40]">
                      {!isTradeActive
                        ? "Setup Required"
                        : tradeExpired
                        ? "Window Closed"
                        : settings.tradeFrozen
                        ? "Trading Paused"
                        : tradeUpcoming
                        ? "Starts In"
                        : "Time Remaining"}
                    </div>
                    <p className="text-sm font-medium text-[#0F1F35]">
                      {!isTradeActive
                        ? "Set Start & End date/time, pick permitted teams, then click Confirm."
                        : tradeExpired
                        ? `Trading automatically froze on ${formatDateTime(settings.tradeEndIso)}.`
                        : settings.tradeFrozen
                        ? "All team-to-team trades are currently paused. Click Resume to reopen."
                        : tradeUpcoming
                        ? `Scheduled to open on ${formatDateTime(settings.tradeStartIso)}.`
                        : `Window closes automatically on ${formatDateTime(settings.tradeEndIso)}.`}
                    </p>
                  </div>

                  <div className="inline-flex items-center gap-2 shrink-0">
                    {[
                      { label: "Days", value: countdown.days },
                      { label: "Hours", value: countdown.hours },
                      { label: "Mins", value: countdown.minutes },
                      { label: "Secs", value: countdown.seconds },
                    ].map((unit, idx) => (
                      <React.Fragment key={unit.label}>
                        <div className="w-[62px] sm:w-[74px] rounded-xl bg-[#F8FAF9] border border-slate-200 py-3 px-2 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
                          <div
                            className={`${oswald.className} text-2xl sm:text-3xl font-bold tabular-nums leading-none text-[#0F1F35]`}
                          >
                            {unit.value}
                          </div>
                          <div className="text-[9px] font-bold uppercase tracking-[0.16em] text-slate-400 mt-1.5">
                            {unit.label}
                          </div>
                        </div>
                        {idx < 3 && (
                          <span className="text-slate-300 font-bold text-lg select-none pb-3">
                            :
                          </span>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
                <div className="px-6 py-4 bg-[#F3F8F5] border-b border-slate-200 flex items-center justify-between gap-4">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#2E6F40]">
                      Step 01
                    </span>
                    <h3
                      className={`${oswald.className} text-lg font-bold uppercase tracking-wide text-[#0F1F35]`}
                    >
                      Select Trading Date & Time
                    </h3>
                  </div>
                  {settings.tradeStartIso && settings.tradeEndIso && (
                    <span className="px-2.5 py-1 rounded-md bg-white border border-[#2E6F40]/25 text-[10px] font-bold uppercase tracking-wider text-[#2E6F40]">
                      Dates Set
                    </span>
                  )}
                </div>

                <div className="p-6 grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                      Start Date & Time *
                    </label>
                    <input
                      type="datetime-local"
                      value={settings.tradeStartIso}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          tradeStartIso: e.target.value,
                        })
                      }
                      className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                      End / Auto-Freeze Date & Time *
                    </label>
                    <input
                      type="datetime-local"
                      value={settings.tradeEndIso}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          tradeEndIso: e.target.value,
                        })
                      }
                      className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                    />
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
                <div className="px-6 py-4 bg-[#F3F8F5] border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#2E6F40]">
                      Step 02
                    </span>
                    <h3
                      className={`${oswald.className} text-lg font-bold uppercase tracking-wide text-[#0F1F35]`}
                    >
                      Select Teams Permitted to Trade ({allowedTradeIds.length}/
                      {teams.length})
                    </h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={allowAllTeamsToTrade}
                      disabled={teams.length === 0}
                      className="px-3.5 h-9 rounded-lg bg-[#2E6F40] hover:bg-[#255a34] text-white text-[11px] font-bold uppercase tracking-wider transition disabled:opacity-50"
                    >
                      Allow All
                    </button>
                    <button
                      type="button"
                      onClick={revokeAllTeamsTrade}
                      disabled={allowedTradeIds.length === 0}
                      className="px-3.5 h-9 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-600 text-[11px] font-bold uppercase tracking-wider transition disabled:opacity-50"
                    >
                      Clear All
                    </button>
                  </div>
                </div>

                <div className="p-6 space-y-6">
                  {teams.length > 0 ? (
                    <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
                      {teams.map((t) => {
                        const permitted = allowedTradeIds.includes(t.id);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => toggleTeamTradePermission(t.id)}
                            className={`text-left rounded-xl border p-4 transition-all flex items-center justify-between gap-3 ${
                              permitted
                                ? "bg-[#F3F8F5] border-[#2E6F40] shadow-[0_4px_14px_rgba(46,111,64,0.08)]"
                                : "bg-white border-slate-200 hover:border-slate-300"
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-full border border-slate-200 bg-[#0F1F35] text-white overflow-hidden flex items-center justify-center shrink-0">
                                {t.logoUrl ? (
                                  <img
                                    src={t.logoUrl}
                                    alt={t.name}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <span
                                    className={`${oswald.className} text-xs font-bold tracking-wider`}
                                  >
                                    {getTeamInitials(t.name, t.shortName)}
                                  </span>
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-[#0F1F35] text-sm truncate">
                                    {t.name}
                                  </span>
                                  {t.shortName && (
                                    <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider rounded bg-[#F4F6FA] border border-[#0F1F35]/15 text-[#0F1F35]">
                                      {t.shortName}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {t.players.length}/25 Players ·{" "}
                                  <span className="font-semibold text-[#2E6F40]">
                                    {t.remainingPurse} Cr
                                  </span>
                                </div>
                              </div>
                            </div>

                            <span
                              className={`shrink-0 px-3 h-8 inline-flex items-center rounded-lg text-[10px] font-bold uppercase tracking-wider border transition ${
                                permitted
                                  ? "bg-[#2E6F40] border-[#2E6F40] text-white"
                                  : "bg-white border-slate-300 text-slate-500"
                              }`}
                            >
                              {permitted ? "Selected" : "Select"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="py-12 text-center border-2 border-dashed border-slate-200 rounded-xl bg-[#F8FAF9]">
                      <p
                        className={`${oswald.className} text-base font-bold uppercase tracking-wide text-slate-500`}
                      >
                        No Teams Available
                      </p>
                      <p className="text-xs text-slate-400 mt-1">
                        Create teams in tab 01 to select trading permissions.
                      </p>
                    </div>
                  )}

                  <div className="pt-5 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#2E6F40]">
                        Step 03
                      </span>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Confirming saves the schedule, announces on the Notice
                        Board, and launches the live countdown timer.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={confirmTradingWindow}
                      className="px-7 h-11 bg-[#2E6F40] hover:bg-[#255a34] text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-xs transition shrink-0"
                    >
                      {isTradeActive
                        ? "Update & Confirm Window"
                        : "Confirm & Start Timer"}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 05: PLAYING 11 & WINNER (+ Session-Wise History) */}
          {tab === "playing11" && (
            <div className="space-y-6 min-h-[540px]">
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_24px_rgba(15,31,53,0.04)]">
                <div
                  className={`h-1 w-full transition-colors ${
                    p11Live
                      ? "bg-[#2E6F40]"
                      : p11Upcoming
                      ? "bg-amber-500"
                      : p11Expired || settings.p11Frozen
                      ? "bg-red-500"
                      : "bg-[#0F1F35]"
                  }`}
                />

                <div className="px-6 py-4 bg-[#F8FAF9] border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-3 min-w-0">
                    <h2
                      className={`${oswald.className} text-xl font-bold uppercase tracking-wide text-[#0F1F35] leading-none`}
                    >
                      Playing 11 Control Room
                    </h2>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-[0.14em] border ${
                        p11Live
                          ? "bg-[#F3F8F5] border-[#2E6F40]/30 text-[#2E6F40]"
                          : p11Upcoming
                          ? "bg-amber-50 border-amber-300/60 text-amber-700"
                          : p11Expired || settings.p11Frozen
                          ? "bg-red-50 border-red-200 text-red-700"
                          : "bg-slate-100 border-slate-200 text-slate-600"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          p11Live
                            ? "bg-[#2E6F40] animate-pulse"
                            : p11Upcoming
                            ? "bg-amber-500"
                            : p11Expired || settings.p11Frozen
                            ? "bg-red-500"
                            : "bg-slate-400"
                        }`}
                      />
                      {p11Status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={!p11Live}
                      onClick={sendP11RequestToTeams}
                      className={`inline-flex items-center gap-1.5 px-4 h-9 rounded-xl text-[11px] font-bold uppercase tracking-wider border transition ${
                        p11Live
                          ? settings.playing11Requested
                            ? "bg-[#F3F8F5] border-[#2E6F40]/40 text-[#2E6F40]"
                            : "bg-[#2E6F40] border-[#2E6F40] text-white hover:bg-[#255a34]"
                          : "bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed"
                      }`}
                    >
                      {settings.playing11Requested && p11Live
                        ? "Request Sent (Live)"
                        : "Send Request to Teams"}
                    </button>

                    {isP11Active && !p11Expired && (
                      <button
                        type="button"
                        onClick={toggleFreezeP11}
                        className={`inline-flex items-center gap-1.5 px-4 h-9 rounded-xl text-[11px] font-bold uppercase tracking-wider border transition ${
                          settings.p11Frozen
                            ? "bg-[#2E6F40] border-[#2E6F40] text-white hover:bg-[#255a34]"
                            : "bg-white border-amber-300 text-amber-700 hover:bg-amber-50"
                        }`}
                      >
                        {settings.p11Frozen ? "Resume" : "Freeze"}
                      </button>
                    )}

                    {isP11Active && (
                      <button
                        type="button"
                        onClick={deleteP11Window}
                        className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-red-600 hover:bg-red-50 hover:border-red-200 text-[11px] font-bold uppercase tracking-wider transition"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
                  <div className="space-y-1.5 min-w-0">
                    <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#2E6F40]">
                      {!isP11Active
                        ? "Schedule Required"
                        : p11Expired
                        ? "Window Closed / Auto-Frozen"
                        : settings.p11Frozen
                        ? "Submissions Frozen"
                        : p11Upcoming
                        ? "Starts In"
                        : "Time Remaining"}
                    </div>
                    <p className="text-sm font-medium text-[#0F1F35]">
                      {!isP11Active
                        ? "Select Start & End / Auto-Freeze date & time below, then click Confirm to unlock Send Request to Teams."
                        : p11Expired
                        ? `Playing 11 window automatically froze on ${formatDateTime(p11EndIso)}.`
                        : settings.p11Frozen
                        ? "Playing 11 submissions are frozen. Click Resume to reopen within the window."
                        : p11Upcoming
                        ? `Scheduled to open on ${formatDateTime(p11StartIso)}. Send Request to Teams activates when the timer starts.`
                        : `Active until ${formatDateTime(p11EndIso)}. ${submissions.length} of ${teams.length} teams submitted.`}
                    </p>
                  </div>

                  <div className="inline-flex items-center gap-2 shrink-0">
                    {[
                      { label: "Days", value: p11Countdown.days },
                      { label: "Hours", value: p11Countdown.hours },
                      { label: "Mins", value: p11Countdown.minutes },
                      { label: "Secs", value: p11Countdown.seconds },
                    ].map((unit, idx) => (
                      <React.Fragment key={unit.label}>
                        <div className="w-[62px] sm:w-[74px] rounded-xl bg-[#F8FAF9] border border-slate-200 py-3 px-2 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
                          <div
                            className={`${oswald.className} text-2xl sm:text-3xl font-bold tabular-nums leading-none text-[#0F1F35]`}
                          >
                            {unit.value}
                          </div>
                          <div className="text-[9px] font-bold uppercase tracking-[0.16em] text-slate-400 mt-1.5">
                            {unit.label}
                          </div>
                        </div>
                        {idx < 3 && (
                          <span className="text-slate-300 font-bold text-lg select-none pb-3">
                            :
                          </span>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                </div>

                <div className="px-6 py-5 bg-[#F8FAF9] border-t border-slate-200/80 space-y-4">
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Start Date & Time *
                      </label>
                      <input
                        type="datetime-local"
                        value={p11StartIso}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            p11StartIso: e.target.value,
                          })
                        }
                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        End / Auto-Freeze Date & Time *
                      </label>
                      <input
                        type="datetime-local"
                        value={p11EndIso}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            p11EndIso: e.target.value,
                          })
                        }
                        className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">
                      Filing completion:{" "}
                      <strong className="text-[#0F1F35]">
                        {submissions.length} / {teams.length}
                      </strong>{" "}
                      teams submitted · Saved Sessions:{" "}
                      <strong className="text-[#2E6F40]">
                        {p11History.length}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={confirmP11Window}
                      className="px-6 h-10 bg-[#0F1F35] hover:bg-[#1a3354] text-white rounded-xl text-xs font-bold uppercase tracking-wider transition"
                    >
                      {isP11Active
                        ? "Update & Confirm Window"
                        : "Confirm & Schedule Window"}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1 gap-1">
                  <button
                    type="button"
                    onClick={() => setP11ViewMode("current")}
                    className={`px-4 py-2 rounded-lg text-xs font-bold uppercase transition ${
                      p11ViewMode === "current"
                        ? "bg-[#2E6F40] text-white"
                        : "text-slate-600 hover:bg-[#F8FAF9]"
                    }`}
                  >
                    Current Window ({submissions.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setP11ViewMode("history")}
                    className={`px-4 py-2 rounded-lg text-xs font-bold uppercase transition ${
                      p11ViewMode === "history"
                        ? "bg-[#2E6F40] text-white"
                        : "text-slate-600 hover:bg-[#F8FAF9]"
                    }`}
                  >
                    All Sessions History ({p11History.length})
                  </button>
                </div>

                {p11ViewMode === "current" && submissions.length > 0 && (
                  <button
                    type="button"
                    onClick={clearCurrentPlaying11Window}
                    className="px-4 h-9 rounded-xl border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 text-xs font-bold uppercase tracking-wider transition"
                  >
                    Clear Current Window
                  </button>
                )}
              </div>

              {selectedPerfectSubmission && (
                <div className="bg-white border border-[#0F1F35]/25 rounded-2xl px-6 py-4 shadow-[0_4px_18px_rgba(15,31,53,0.04)] flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#2E6F40]">
                      Selected Official Playing 11
                    </div>
                    <div
                      className={`${oswald.className} text-xl font-bold uppercase tracking-wide text-[#0F1F35] break-words`}
                    >
                      {selectedPerfectSubmission.teamName}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        copyPlaying11Text(selectedPerfectSubmission)
                      }
                      className="px-4 h-9 rounded-xl bg-[#2E6F40] hover:bg-[#255a34] text-white text-xs font-bold uppercase tracking-wider transition"
                    >
                      {copiedTeamId === selectedPerfectSubmission.teamId
                        ? "Copied XI"
                        : "Copy Selected XI"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        selectPerfectPlaying11(selectedPerfectSubmission)
                      }
                      className="px-3.5 h-9 rounded-xl border border-slate-200 bg-[#F8FAF9] text-slate-600 hover:text-[#0F1F35] text-xs font-bold uppercase tracking-wider transition"
                    >
                      Unselect
                    </button>
                  </div>
                </div>
              )}

              {settings.winnerTeamName && (
                <div className="relative bg-white border border-[#2E6F40]/40 rounded-2xl overflow-hidden shadow-[0_6px_24px_rgba(46,111,64,0.08)]">
                  <div className="h-1 w-full bg-[#2E6F40]" />
                  <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-12 h-12 rounded-full bg-[#0F1F35] text-emerald-300 border-2 border-[#2E6F40] flex items-center justify-center shrink-0">
                        <svg
                          className="w-5 h-5"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
                          <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
                          <path d="M4 22h16" />
                          <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
                          <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
                          <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
                        </svg>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#2E6F40]">
                          Official Champion Announced
                        </div>
                        <div
                          className={`${oswald.className} text-2xl font-bold uppercase tracking-wide text-[#0F1F35] leading-tight break-words`}
                        >
                          {settings.winnerTeamName}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        saveSettings({ winnerTeamId: "", winnerTeamName: "" })
                      }
                      className="px-3.5 h-8 rounded-lg border border-slate-200 bg-[#F8FAF9] text-slate-600 hover:text-[#0F1F35] hover:border-slate-300 text-[10px] font-bold uppercase tracking-wider transition shrink-0"
                    >
                      Clear Winner
                    </button>
                  </div>
                </div>
              )}

              {p11ViewMode === "current" ? (
                <>
                  {submissions.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-2xl px-5 py-3.5 flex items-center gap-2 overflow-x-auto shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
                      <button
                        type="button"
                        onClick={() => setP11FilterTeamId("ALL")}
                        className={`shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold uppercase tracking-wider border transition ${
                          p11FilterTeamId === "ALL"
                            ? "bg-[#2E6F40] border-[#2E6F40] text-white"
                            : "bg-white border-slate-200 text-slate-600 hover:text-[#0F1F35]"
                        }`}
                      >
                        All Teams ({submissions.length})
                      </button>
                      {submissions.map((sub) => {
                        const team = teams.find((t) => t.id === sub.teamId);
                        const label =
                          sub.teamShortName || team?.shortName || sub.teamName;
                        return (
                          <button
                            key={sub.teamId}
                            type="button"
                            onClick={() => setP11FilterTeamId(sub.teamId)}
                            className={`shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold uppercase tracking-wider border transition ${
                              p11FilterTeamId === sub.teamId
                                ? "bg-[#2E6F40] border-[#2E6F40] text-white"
                                : "bg-white border-slate-200 text-slate-600 hover:text-[#0F1F35]"
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
                    {visibleSubmissions.map((sub) => renderPlaying11Card(sub))}

                    {visibleSubmissions.length === 0 && (
                      <div className="md:col-span-2 xl:col-span-3 bg-white border-2 border-dashed border-slate-200 rounded-2xl p-14 text-center">
                        <p
                          className={`${oswald.className} text-lg font-bold uppercase tracking-wide text-slate-500`}
                        >
                          No Playing 11 Scorecards Filed Yet
                        </p>
                        <p className="text-xs text-slate-400 mt-1">
                          Schedule and confirm the Playing 11 window above so
                          franchise owners can file their official lineups.
                        </p>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="space-y-5">
                  {p11History.map((session, sIdx) => {
                    const sessionSubs =
                      p11FilterTeamId === "ALL"
                        ? session.submissions
                        : session.submissions.filter(
                            (sub) => sub.teamId === p11FilterTeamId
                          );
                    return (
                      <section
                        key={session.id}
                        className="rounded-2xl border border-slate-200 bg-[#F8FAF9] overflow-hidden"
                      >
                        <div className="px-5 py-3.5 bg-[#0F1F35] text-white flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="px-2 py-0.5 rounded bg-[#2E6F40] text-[10px] font-bold uppercase">
                                Playing 11 Session #{p11History.length - sIdx}
                              </span>
                              <h3
                                className={`${oswald.className} text-lg font-bold uppercase tracking-wide`}
                              >
                                {session.startIso
                                  ? `${formatDateTime(session.startIso)} – `
                                  : ""}
                                {formatDateTime(session.endIso)}
                              </h3>
                            </div>
                            <p className="text-[11px] text-slate-300 mt-1">
                              {session.submissions.length} Teams Filed ·
                              Updated:{" "}
                              {new Date(session.savedAt).toLocaleString(
                                "en-IN"
                              )}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => deleteP11HistorySession(session.id)}
                            className="px-3 h-8 rounded-lg bg-white/10 hover:bg-red-600 text-white text-[10px] font-bold uppercase transition"
                          >
                            Remove Session
                          </button>
                        </div>

                        <div className="p-4 grid md:grid-cols-2 xl:grid-cols-3 gap-4">
                          {sessionSubs.map((sub) => renderPlaying11Card(sub))}
                        </div>
                      </section>
                    );
                  })}

                  {p11History.length === 0 && (
                    <div className="bg-white border-2 border-dashed border-slate-200 rounded-2xl p-14 text-center text-sm text-slate-400">
                      No archived Playing 11 sessions yet. Confirm a Playing 11
                      window to record sessions here.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 06: NOTICE BOARD */}
          {tab === "notices" && (
            <div className="space-y-6 min-h-[540px]">
              <div className="bg-white border border-slate-200 rounded-2xl p-5 lg:p-6 shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
                <div className="flex flex-col lg:flex-row lg:items-end gap-4">
                  <div className="flex-1">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#0F1F35]">
                        Official Live Auction Link
                      </label>
                      {settings.auctionLink && (
                        <span className="text-[11px] font-semibold text-[#2E6F40]">
                          Active
                        </span>
                      )}
                    </div>
                    <input
                      type="url"
                      placeholder="https://..."
                      value={settings.auctionLink}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          auctionLink: e.target.value,
                        })
                      }
                      className="w-full h-11 px-4 border border-slate-300 rounded-xl text-sm bg-[#F8FAF9] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        saveSettings({ auctionLink: settings.auctionLink })
                      }
                      className="px-5 h-11 bg-[#2E6F40] hover:bg-[#255a34] text-white rounded-xl text-xs font-bold uppercase tracking-wider transition"
                    >
                      Save Link
                    </button>
                    <button
                      type="button"
                      onClick={shareOnWhatsApp}
                      disabled={!settings.auctionLink}
                      className="px-5 h-11 bg-white border border-[#2E6F40]/40 text-[#2E6F40] hover:bg-[#F3F8F5] rounded-xl text-xs font-bold uppercase tracking-wider transition disabled:opacity-50"
                    >
                      Share on WhatsApp
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid lg:grid-cols-12 gap-6 items-start">
                <form
                  onSubmit={publishNotice}
                  className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 lg:p-7 space-y-4 shadow-[0_4px_20px_rgba(15,31,53,0.03)]"
                >
                  <div className="border-b border-slate-100 pb-3.5">
                    <h2
                      className={`${oswald.className} text-xl font-bold uppercase tracking-wide text-[#0F1F35]`}
                    >
                      Publish Official Notice
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Announce schedules, trading hours, winners, banners, or
                      custom updates.
                    </p>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                      Update Type
                    </label>
                    <select
                      value={noticeCategory}
                      onChange={(e) => setNoticeCategory(e.target.value)}
                      className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                    >
                      <option value="Auction">Next Auction</option>
                      <option value="Trading">Trading Window</option>
                      <option value="Playing 11">Playing 11 Deadline</option>
                      <option value="Winner Announcement">
                        Winner Announcement
                      </option>
                      <option value="General">General Update</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>

                  {noticeCategory === "Other" && (
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-[#2E6F40] mb-1.5">
                        Custom Update Type Name
                      </label>
                      <input
                        required
                        placeholder="e.g., Retention Rules, Finals Schedule"
                        value={customCategory}
                        onChange={(e) => setCustomCategory(e.target.value)}
                        className="w-full h-11 px-3.5 border border-[#2E6F40]/50 rounded-xl text-sm bg-[#F3F8F5]/50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                      Headline
                    </label>
                    <input
                      required
                      placeholder={
                        noticeCategory === "Winner Announcement"
                          ? "e.g., Season 2026 Champions Announced"
                          : "e.g., Round 2 Auction & Trading Schedule"
                      }
                      value={noticeTitle}
                      onChange={(e) => setNoticeTitle(e.target.value)}
                      className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                    />
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        Start Date & Time
                      </label>
                      <input
                        type="datetime-local"
                        value={noticeStartDateTime}
                        onChange={(e) => setNoticeStartDateTime(e.target.value)}
                        className="w-full h-11 px-3 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                        End Date & Time (Optional)
                      </label>
                      <input
                        type="datetime-local"
                        value={noticeEndDateTime}
                        onChange={(e) => setNoticeEndDateTime(e.target.value)}
                        className="w-full h-11 px-3 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        Banner / Image (Optional)
                      </label>
                      {noticeImageUrl && (
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#2E6F40]">
                          Attached
                        </span>
                      )}
                    </div>

                    {!noticeImageUrl ? (
                      <label className="group flex flex-col items-center justify-center w-full h-32 px-4 rounded-xl border-2 border-dashed border-slate-300 bg-[#F8FAF9] hover:bg-[#F3F8F5] hover:border-[#2E6F40]/60 transition cursor-pointer text-center">
                        <span className="text-sm font-bold text-[#0F1F35] group-hover:text-[#2E6F40] transition">
                          Click to upload banner image
                        </span>
                        <span className="text-[11px] text-slate-500 mt-1">
                          PNG, JPG or WebP · Max 4 MB
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleImageUpload}
                          className="sr-only"
                        />
                      </label>
                    ) : (
                      <div className="rounded-xl border border-slate-200 bg-[#F8FAF9] overflow-hidden">
                        <img
                          src={noticeImageUrl}
                          alt="Banner preview"
                          className="w-full max-h-48 object-cover border-b border-slate-200"
                        />
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white">
                          <span className="text-[11px] font-semibold text-slate-500">
                            Banner ready to publish
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <label className="px-3 py-1 bg-[#F3F8F5] border border-[#2E6F40]/30 text-[#2E6F40] hover:bg-[#e5f1ea] text-[10px] font-bold uppercase tracking-wider rounded-lg cursor-pointer transition">
                              Replace
                              <input
                                type="file"
                                accept="image/*"
                                onChange={handleImageUpload}
                                className="sr-only"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => setNoticeImageUrl("")}
                              className="px-3 py-1 bg-white border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 hover:bg-red-50 text-[10px] font-bold uppercase tracking-wider rounded-lg transition"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                      Auction / Reference Link (Optional)
                    </label>
                    <input
                      type="url"
                      placeholder="https://..."
                      value={noticeLink}
                      onChange={(e) => setNoticeLink(e.target.value)}
                      className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                      Official Message
                    </label>
                    <textarea
                      required
                      rows={3}
                      placeholder="Write instructions or winner announcement details..."
                      value={noticeMessage}
                      onChange={(e) => setNoticeMessage(e.target.value)}
                      className="w-full p-3.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#2E6F40]/20 focus:border-[#2E6F40] resize-none"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full h-11 bg-[#2E6F40] hover:bg-[#255a34] text-white rounded-xl text-sm font-semibold tracking-wide transition"
                  >
                    Publish Notice
                  </button>
                </form>

                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(15,31,53,0.03)]">
                  <div className="px-6 py-4 bg-[#0F1F35] text-white flex items-center justify-between gap-4">
                    <div>
                      <h2
                        className={`${oswald.className} text-xl font-bold uppercase tracking-wide`}
                      >
                        Official Bulletins
                      </h2>
                      <p className="text-[11px] text-slate-300 tracking-wide mt-0.5">
                        Published notices, schedules, winner announcements &
                        links
                      </p>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-bold uppercase tracking-wider text-emerald-300 shrink-0">
                      {notices.length}{" "}
                      {notices.length === 1 ? "Notice" : "Notices"}
                    </span>
                  </div>

                  <div className="p-5 sm:p-6 space-y-5 bg-[#F8FAF9]">
                    {notices.map((n, index) => {
                      const isWinner = n.category === "Winner Announcement";
                      const isSoldOut =
                        n.kind === "sold_player" || n.category === "Sold Out";
                      const bulletinNumber = String(
                        notices.length - index
                      ).padStart(2, "0");

                      if (isSoldOut) {
                        const matchedTeam = teams.find(
                          (t) => t.id === n.teamId || t.name === n.teamName
                        );
                        const logoUrl = n.teamLogoUrl || matchedTeam?.logoUrl;
                        const teamLabel =
                          n.teamName || matchedTeam?.name || "Franchise";
                        const shortCode =
                          n.teamShortName || matchedTeam?.shortName;

                        return (
                          <article
                            key={n.id}
                            className="rounded-2xl border border-[#2E6F40]/35 bg-white overflow-hidden shadow-[0_6px_22px_rgba(46,111,64,0.08)]"
                          >
                            <div className="px-5 py-3 bg-[#0F1F35] text-white flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-2.5 flex-wrap">
                                <span className="px-2.5 py-0.5 rounded bg-[#2E6F40] text-[10px] font-bold uppercase tracking-[0.16em] text-white">
                                  SOLD OUT
                                </span>
                                <span className="text-[11px] font-semibold text-emerald-300">
                                  Bulletin #{bulletinNumber}
                                </span>
                              </div>
                              <div className="flex items-center gap-3">
                                <span className="text-[11px] text-slate-300">
                                  {new Date(n.createdAt).toLocaleString(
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
                                <button
                                  onClick={() => removeNotice(n.id)}
                                  className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider rounded-lg border border-white/20 text-slate-200 hover:bg-white/10 transition"
                                >
                                  Remove
                                </button>
                              </div>
                            </div>

                            <div className="p-5 space-y-4">
                              <div className="flex items-center justify-between gap-4">
                                <div className="flex items-center gap-4 min-w-0">
                                  <div className="w-16 h-16 rounded-full border-2 border-[#2E6F40]/40 bg-[#0F1F35] text-white overflow-hidden flex items-center justify-center shrink-0 shadow-xs">
                                    {logoUrl ? (
                                      <img
                                        src={logoUrl}
                                        alt={teamLabel}
                                        className="w-full h-full object-cover"
                                      />
                                    ) : (
                                      <span
                                        className={`${oswald.className} text-sm font-bold tracking-wider`}
                                      >
                                        {getTeamInitials(teamLabel, shortCode)}
                                      </span>
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#2E6F40]">
                                      Latest Auction Hammer
                                    </div>
                                    <h3
                                      className={`${oswald.className} text-2xl font-bold tracking-wide text-[#0F1F35] truncate`}
                                    >
                                      {n.playerName || teamLabel}
                                    </h3>
                                    <div className="flex items-center gap-1.5 flex-wrap mt-1 text-xs">
                                      {n.playerRole && (
                                        <span className="px-2 py-0.5 rounded bg-[#F4F6FA] border border-slate-200 font-semibold text-[#0F1F35]">
                                          {n.playerRole}
                                        </span>
                                      )}
                                      {n.playerCountry && (
                                        <span className="px-2 py-0.5 rounded bg-[#F3F8F5] border border-[#2E6F40]/25 font-semibold text-[#2E6F40]">
                                          {n.playerCountry} ·{" "}
                                          {n.isOverseas ? "Overseas" : "Indian"}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                {typeof n.soldPriceCr === "number" && (
                                  <div className="px-4 py-2.5 rounded-xl bg-[#F3F8F5] border border-[#2E6F40]/30 text-right shrink-0">
                                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#2E6F40]">
                                      Sold Price
                                    </div>
                                    <div
                                      className={`${oswald.className} text-2xl font-bold text-[#0F1F35] leading-none mt-0.5 tabular-nums`}
                                    >
                                      {n.soldPriceCr} Cr
                                    </div>
                                  </div>
                                )}
                              </div>

                              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                                <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 px-3.5 py-2.5">
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    Bought By
                                  </div>
                                  <div className="text-sm font-bold text-[#0F1F35] truncate mt-0.5">
                                    {teamLabel}
                                    {shortCode ? ` (${shortCode})` : ""}
                                  </div>
                                </div>
                                <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 px-3.5 py-2.5">
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    Hammer Price
                                  </div>
                                  <div className="text-sm font-bold text-[#2E6F40] tabular-nums mt-0.5">
                                    {typeof n.soldPriceCr === "number"
                                      ? `${n.soldPriceCr} Cr`
                                      : "—"}
                                  </div>
                                </div>
                                <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 px-3.5 py-2.5 col-span-2 sm:col-span-1">
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    Purse Left
                                  </div>
                                  <div className="text-sm font-bold text-[#0F1F35] tabular-nums mt-0.5">
                                    {typeof n.remainingPurseCr === "number"
                                      ? `${n.remainingPurseCr} Cr`
                                      : "—"}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </article>
                        );
                      }

                      return (
                        <article
                          key={n.id}
                          className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-[0_4px_16px_rgba(15,31,53,0.04)]"
                        >
                          <div
                            className={`px-5 py-3 border-b flex flex-wrap items-center justify-between gap-3 ${
                              isWinner
                                ? "bg-[#0F1F35] border-[#0F1F35] text-white"
                                : "bg-[#F3F8F5] border-slate-200 text-[#0F1F35]"
                            }`}
                          >
                            <div className="flex flex-wrap items-center gap-2.5">
                              <span
                                className={`text-[10px] font-bold uppercase tracking-[0.18em] px-2.5 py-0.5 rounded ${
                                  isWinner
                                    ? "bg-[#2E6F40] text-white"
                                    : "bg-white border border-[#2E6F40]/30 text-[#2E6F40]"
                                }`}
                              >
                                Bulletin #{bulletinNumber}
                              </span>
                              <span
                                className={`text-[11px] font-bold uppercase tracking-wider ${
                                  isWinner
                                    ? "text-emerald-300"
                                    : "text-[#2E6F40]"
                                }`}
                              >
                                {n.category}
                              </span>
                            </div>

                            <div className="flex items-center gap-3">
                              <span
                                className={`text-[11px] font-medium ${
                                  isWinner ? "text-slate-300" : "text-slate-500"
                                }`}
                              >
                                Posted:{" "}
                                {new Date(n.createdAt).toLocaleString("en-IN", {
                                  day: "2-digit",
                                  month: "short",
                                  year: "numeric",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  hour12: true,
                                })}
                              </span>
                              <button
                                onClick={() => removeNotice(n.id)}
                                className={`px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider rounded-lg border transition ${
                                  isWinner
                                    ? "border-white/20 text-slate-200 hover:bg-white/10"
                                    : "border-slate-200 bg-white text-slate-500 hover:text-red-600 hover:border-red-200 hover:bg-red-50"
                                }`}
                              >
                                Remove
                              </button>
                            </div>
                          </div>

                          {n.imageUrl && (
                            <div className="w-full border-b border-slate-200 bg-slate-50">
                              <img
                                src={n.imageUrl}
                                alt={n.title}
                                className="w-full max-h-80 object-cover"
                              />
                            </div>
                          )}

                          <div className="p-5 space-y-4">
                            <div>
                              <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 mb-1">
                                Announcement Heading
                              </div>
                              <h3
                                className={`${oswald.className} text-xl sm:text-2xl font-bold tracking-wide text-[#0F1F35] leading-snug`}
                              >
                                {n.title}
                              </h3>
                            </div>

                            {n.scheduleText && (
                              <div className="rounded-xl bg-[#F8FAF9] border border-slate-200 px-4 py-3">
                                <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#2E6F40] mb-0.5">
                                  Date & Time / Schedule
                                </div>
                                <div className="text-sm font-semibold text-[#0F1F35]">
                                  {n.scheduleText}
                                </div>
                              </div>
                            )}

                            <div className="rounded-xl border border-slate-100 bg-white px-4 py-3.5">
                              <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 mb-1.5">
                                Official Details
                              </div>
                              <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                                {n.message}
                              </p>
                            </div>

                            {n.linkUrl && (
                              <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                                <div className="min-w-0">
                                  <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 mb-0.5">
                                    Reference / Auction Link
                                  </div>
                                  <div className="text-xs font-medium text-slate-600 truncate">
                                    {n.linkUrl}
                                  </div>
                                </div>
                                <a
                                  href={n.linkUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="shrink-0 inline-flex items-center justify-center px-5 py-2.5 bg-[#2E6F40] hover:bg-[#255a34] text-white text-xs font-bold uppercase tracking-wider rounded-xl transition"
                                >
                                  Open Link
                                </a>
                              </div>
                            )}
                          </div>
                        </article>
                      );
                    })}

                    {notices.length === 0 && (
                      <div className="py-16 text-center border-2 border-dashed border-slate-200 rounded-2xl bg-white">
                        <p
                          className={`${oswald.className} text-lg font-bold uppercase tracking-wide text-slate-500`}
                        >
                          No Official Bulletins Yet
                        </p>
                        <p className="text-xs text-slate-400 mt-1">
                          Publish a notice on the left to display schedules,
                          winners, banners, and auction links here.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}