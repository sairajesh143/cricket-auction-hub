export type AuctionType = "super_mega" | "mini" | "mega";

export interface AuctionRuleSpec {
  id: AuctionType;
  label: string;
  seasonsLabel: string;
  purseCr: number;
  minSquad: number;
  maxSquad: number;
  maxOverseasSquad: number;
  maxOverseasXI: number;
  retentionLimit: number | null; // null = unlimited (Mini)
  rtmAllowed: boolean;
  rtmCombinedWithRetention: boolean;
  retentionAllowed: boolean;
  summary: string;
}

export const AUCTION_RULES: Record<AuctionType, AuctionRuleSpec> = {
  super_mega: {
    id: "super_mega",
    label: "Super Mega Auction",
    seasonsLabel: "Season 1",
    purseCr: 200,
    minSquad: 18,
    maxSquad: 25,
    maxOverseasSquad: 8,
    maxOverseasXI: 4,
    retentionLimit: 0,
    rtmAllowed: false,
    rtmCombinedWithRetention: false,
    retentionAllowed: false,
    summary: "Fresh ₹200 Cr purse · 0 retentions · No RTM · 18–25 squad",
  },
  mini: {
    id: "mini",
    label: "Mini Auction",
    seasonsLabel: "Seasons 2, 3, 5, 6",
    purseCr: 200,
    minSquad: 18,
    maxSquad: 25,
    maxOverseasSquad: 8,
    maxOverseasXI: 4,
    retentionLimit: null,
    rtmAllowed: false,
    rtmCombinedWithRetention: false,
    retentionAllowed: true,
    summary: "Unlimited retentions · No RTM · ₹200 Cr minus retained salaries",
  },
  mega: {
    id: "mega",
    label: "Mega Auction",
    seasonsLabel: "Seasons 4, 7",
    purseCr: 200,
    minSquad: 18,
    maxSquad: 25,
    maxOverseasSquad: 8,
    maxOverseasXI: 4,
    retentionLimit: 6,
    rtmAllowed: true,
    rtmCombinedWithRetention: true,
    retentionAllowed: true,
    summary: "Max 6 combined Retention + RTM slots · Rebuild 18–25 squad",
  },
};

export const BASE_PRICE_CATEGORIES = [
  { category: "Category A", priceCr: 2 },
  { category: "Category B", priceCr: 1.5 },
  { category: "Category C", priceCr: 1 },
  { category: "Category D", priceCr: 0.75 },
  { category: "Category E", priceCr: 0.5 },
  { category: "Category F", priceCr: 0.3 },
];

export const BID_INCREMENT_SCHEDULE = [
  { range: "Below ₹1 Cr", increment: "₹25 Lakh" },
  { range: "₹1–5 Cr", increment: "₹50 Lakh" },
  { range: "₹5–10 Cr", increment: "₹1 Cr" },
  { range: "₹10–20 Cr", increment: "₹1 Cr" },
  { range: "Above ₹20 Cr", increment: "₹2 Cr" },
];

export function validateRetentionAndRtm(
  auctionType: AuctionType,
  retainedCount: number,
  rtmUsedCount: number
): { ok: boolean; error?: string } {
  const rule = AUCTION_RULES[auctionType];

  if (retainedCount > 0 && !rule.retentionAllowed) {
    return {
      ok: false,
      error: `${rule.label} does not allow player retention (Rulebook: 0 retentions).`,
    };
  }

  if (rtmUsedCount > 0 && !rule.rtmAllowed) {
    return {
      ok: false,
      error: `RTM cards are not allowed in ${rule.label}.`,
    };
  }

  if (
    auctionType === "mega" &&
    rule.retentionLimit !== null &&
    retainedCount + rtmUsedCount > rule.retentionLimit
  ) {
    return {
      ok: false,
      error: `Mega Auction allows at most ${rule.retentionLimit} combined Retention + RTM slots.`,
    };
  }

  return { ok: true };
}