import { initializeApp, getApps } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyALdg3j7X-MSrx5LDxUca0slnP8CKYY6FU",
  authDomain: "cricket-auction-560f3.firebaseapp.com",
  projectId: "cricket-auction-560f3",
  storageBucket: "cricket-auction-560f3.firebasestorage.app",
  messagingSenderId: "992096146655",
  appId: "1:992096146655:web:4e5f0e2210c774cbae456a",
  measurementId: "G-8X0SXM0G35",
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

export const db = getFirestore(app);
export const auth = getAuth(app);