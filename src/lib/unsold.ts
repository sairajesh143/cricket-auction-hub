import {
  collection,
  addDoc,
  doc,
  setDoc,
  getDocs,
  updateDoc,
  query,
  where,
  runTransaction,
  serverTimestamp,
  type FieldValue,
  type Timestamp,
} from "firebase/firestore";
import { db } from "./firebase"; // Your existing Firebase config

export interface UnsoldPlayer {
  id?: string;
  name: string;
  role: "Batter" | "Bowler" | "All-Rounder" | "Wicket-Keeper";
  country: string;
  isOverseas: boolean;
  basePrice: number; // in Crores
  status: "unsold" | "sold";
  soldToTeamId?: string;
  soldToTeamName?: string;
  soldPrice?: number;
}

export interface UnsoldRequest {
  id?: string;
  playerId: string;
  playerName: string;
  teamId: string;
  teamName: string;
  bidAmount: number; // in Crores
  createdAt?: FieldValue | Timestamp | null;
  updatedAt?: FieldValue | Timestamp | null;
}

// 1. Add a new Unsold Player (Admin)
export async function addUnsoldPlayer(
  player: Omit<UnsoldPlayer, "id" | "status">
) {
  await addDoc(collection(db, "unsoldPlayers"), {
    ...player,
    status: "unsold",
    createdAt: serverTimestamp(),
  });
}

// 2. Toggle Unsold Window ON/OFF (Admin)
export async function setUnsoldWindowStatus(isOpen: boolean) {
  await setDoc(
    doc(db, "settings", "unsoldWindow"),
    { isOpen, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

// 3. Submit a Bid Request (Team Owner)
export async function sendUnsoldRequest(
  playerId: string,
  playerName: string,
  teamId: string,
  teamName: string,
  bidAmount: number
) {
  // Check if this team already sent a request for this player
  const q = query(
    collection(db, "unsoldRequests"),
    where("playerId", "==", playerId),
    where("teamId", "==", teamId)
  );
  const existing = await getDocs(q);

  if (!existing.empty) {
    // Update existing bid
    const reqDoc = existing.docs[0];
    await updateDoc(doc(db, "unsoldRequests", reqDoc.id), {
      bidAmount,
      updatedAt: serverTimestamp(),
    });
  } else {
    // Create new bid request
    await addDoc(collection(db, "unsoldRequests"), {
      playerId,
      playerName,
      teamId,
      teamName,
      bidAmount,
      createdAt: serverTimestamp(),
    });
  }
}

// 4. Close Window & Assign Each Unsold Player to Highest Bidder (Admin)
export async function finalizeUnsoldPlayers() {
  // First, close the window
  await setUnsoldWindowStatus(false);

  // Get all unsold players
  const playersSnap = await getDocs(
    query(collection(db, "unsoldPlayers"), where("status", "==", "unsold"))
  );

  for (const playerDoc of playersSnap.docs) {
    const playerId = playerDoc.id;
    const playerData = playerDoc.data() as UnsoldPlayer;

    // Get all requests for this player
    const reqSnap = await getDocs(
      query(collection(db, "unsoldRequests"), where("playerId", "==", playerId))
    );

    if (reqSnap.empty) continue; // No bids for this player

    // Sort by highest bidAmount (descending)
    const bids = reqSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as UnsoldRequest) }))
      .sort((a, b) => b.bidAmount - a.bidAmount);

    const winner = bids[0]; // Highest bidder

    // Use a Transaction so Purse deduction + Player transfer happen safely together
    await runTransaction(db, async (transaction) => {
      const teamRef = doc(db, "teams", winner.teamId);
      const playerRef = doc(db, "unsoldPlayers", playerId);

      const teamSnap = await transaction.get(teamRef);
      if (!teamSnap.exists()) return;

      const currentPurse = Number(teamSnap.data().remainingPurse ?? 0);
      if (currentPurse < winner.bidAmount) {
        throw new Error(`${winner.teamName} does not have enough purse!`);
      }

      // Deduct amount from winning team's remaining purse
      transaction.update(teamRef, {
        remainingPurse: Number((currentPurse - winner.bidAmount).toFixed(2)),
      });

      // Mark unsold player as sold
      transaction.update(playerRef, {
        status: "sold",
        soldToTeamId: winner.teamId,
        soldToTeamName: winner.teamName,
        soldPrice: winner.bidAmount,
      });

      // Add player to winning team's squad subcollection
      const squadPlayerRef = doc(
        collection(db, "teams", winner.teamId, "squad")
      );
      transaction.set(squadPlayerRef, {
        name: playerData.name,
        role: playerData.role,
        country: playerData.country,
        isOverseas: playerData.isOverseas,
        boughtPrice: winner.bidAmount,
        fromUnsold: true,
        addedAt: serverTimestamp(),
      });
    });
  }
}