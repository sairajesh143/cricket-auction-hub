"use client";
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Oswald } from "next/font/google";
import { signInWithEmailAndPassword, signOut } from "firebase/auth";
import { collection, getDocs, query, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";

const oswald = Oswald({
  subsets: ["latin"],
  weight: ["600", "700"],
});

export default function LoginPage() {
  const router = useRouter();
  const [role, setRole] = useState<"owner" | "admin">("owner");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [allowInput, setAllowInput] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const isAdmin = role === "admin";

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      if (isAdmin) {
        const cleanEmail = username.trim().toLowerCase();
        const credential = await signInWithEmailAndPassword(
          auth,
          cleanEmail,
          password
        );
        const tokenResult = await credential.user.getIdTokenResult(true);

        if (tokenResult.claims.role && tokenResult.claims.role !== "admin") {
          await signOut(auth);
          setError("This account does not have administrator access.");
          return;
        }

        sessionStorage.clear();
        sessionStorage.setItem("role", "admin");
        sessionStorage.setItem("adminEmail", credential.user.email || cleanEmail);
        router.push("/admin");
      } else {
        const q = query(
          collection(db, "teams"),
          where("username", "==", username.trim()),
          where("password", "==", password)
        );
        const snap = await getDocs(q);
        if (snap.empty) {
          setError("Invalid team owner username or password.");
        } else {
          const teamDoc = snap.docs[0];
          sessionStorage.clear();
          sessionStorage.setItem("role", "owner");
          sessionStorage.setItem("teamId", teamDoc.id);
          router.push("/owner");
        }
      }
    } catch (err: unknown) {
      if (isAdmin) {
        const code =
          typeof err === "object" && err !== null && "code" in err
            ? String((err as { code?: string }).code)
            : "";
        if (
          code === "auth/invalid-credential" ||
          code === "auth/user-not-found" ||
          code === "auth/wrong-password" ||
          code === "auth/invalid-email"
        ) {
          setError("Invalid admin email or password.");
        } else if (code === "auth/too-many-requests") {
          setError("Too many failed attempts. Try again later.");
        } else {
          setError("Admin authentication failed. Check Firebase Auth settings.");
        }
      } else {
        setError("Database connection failed. Check src/lib/firebase.ts.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[#F8FAF9] text-[#0F1F35] flex flex-col">
      <div className="h-1 w-full flex">
        <div
          className={`flex-1 transition-colors duration-300 ${
            isAdmin ? "bg-[#2E6F40]" : "bg-[#0F1F35]"
          }`}
        />
        <div
          className={`flex-1 transition-colors duration-300 ${
            isAdmin ? "bg-[#0F1F35]" : "bg-[#2E6F40]"
          }`}
        />
        <div
          className={`flex-1 transition-colors duration-300 ${
            isAdmin ? "bg-[#2E6F40]" : "bg-[#0F1F35]"
          }`}
        />
      </div>

      <main className="flex-1 flex items-center justify-center px-4 py-8 lg:px-12 lg:py-12">
        <div className="w-full max-w-[420px] lg:max-w-4xl bg-white border border-slate-200 rounded-2xl shadow-[0_12px_36px_rgba(15,31,53,0.05)] overflow-hidden grid lg:grid-cols-12">
          <div
            className={`hidden lg:flex lg:col-span-5 border-r p-12 flex-col justify-center transition-colors duration-300 ${
              isAdmin
                ? "bg-[#F3F8F5] border-emerald-900/10"
                : "bg-[#F4F6FA] border-slate-200"
            }`}
          >
            <div
              className={`${oswald.className} text-5xl font-bold tracking-wide uppercase leading-[1.08]`}
            >
              <span className="text-[#0F1F35] block">CRICKET</span>
              <span className="text-[#2E6F40] block">AUCTION</span>
              <span className="text-[#0F1F35] block">HUB</span>
            </div>

            <p className="mt-5 text-sm text-slate-600 leading-relaxed">
              {isAdmin
                ? "Manage teams, auction links, trading timers, and tournament results."
                : "View your squad, track purse balance, trade players, and submit Playing 11."}
            </p>
          </div>

          <div className="lg:col-span-7 p-6 sm:p-8 lg:p-12 flex flex-col justify-center bg-white">
            <div className="lg:hidden text-center pb-5 mb-5 border-b border-slate-100">
              <div
                className={`${oswald.className} text-3xl font-bold tracking-wide uppercase select-none`}
              >
                <span className="text-[#0F1F35]">CRICKET </span>
                <span className="text-[#2E6F40]">AUCTION </span>
                <span className="text-[#0F1F35]">HUB</span>
              </div>
            </div>

            <div className="mb-6">
              <h1
                className={`${oswald.className} text-2xl lg:text-3xl font-bold tracking-wide uppercase text-[#0F1F35]`}
              >
                {isAdmin ? "Admin Sign In" : "Team Owner Sign In"}
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                {isAdmin
                  ? "Sign in with your Firebase Authentication email and password."
                  : "Enter the username and password assigned to your team."}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-6">
              <button
                type="button"
                onClick={() => {
                  setRole("owner");
                  setUsername("");
                  setPassword("");
                  setError("");
                }}
                className={`py-2.5 text-sm font-semibold rounded-lg transition ${
                  !isAdmin
                    ? "bg-[#0F1F35] text-white shadow-sm"
                    : "text-slate-600 hover:text-[#0F1F35]"
                }`}
              >
                Team Owner
              </button>
              <button
                type="button"
                onClick={() => {
                  setRole("admin");
                  setUsername("");
                  setPassword("");
                  setError("");
                }}
                className={`py-2.5 text-sm font-semibold rounded-lg transition ${
                  isAdmin
                    ? "bg-[#2E6F40] text-white shadow-sm"
                    : "text-slate-600 hover:text-[#2E6F40]"
                }`}
              >
                Admin
              </button>
            </div>

            <form
              onSubmit={handleLogin}
              autoComplete="off"
              className="space-y-4"
            >
              <div>
                <label
                  htmlFor="cah-user-field"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5"
                >
                  {isAdmin ? "Admin Email" : "Team Username"}
                </label>
                <input
                  id="cah-user-field"
                  name="cah_user_no_autofill"
                  type={isAdmin ? "email" : "text"}
                  required
                  readOnly={!allowInput}
                  onFocus={() => setAllowInput(true)}
                  onTouchStart={() => setAllowInput(true)}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={
                    isAdmin ? "Enter admin email" : "Enter team username"
                  }
                  className={`w-full h-12 px-4 border border-slate-300 rounded-xl text-base bg-white text-[#0F1F35] placeholder:text-slate-400 focus:outline-none focus:ring-2 transition ${
                    isAdmin
                      ? "focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                      : "focus:ring-[#0F1F35]/15 focus:border-[#0F1F35]"
                  }`}
                />
              </div>

              <div>
                <label
                  htmlFor="cah-pass-field"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5"
                >
                  {isAdmin ? "Admin Password" : "Team Password"}
                </label>
                <div className="relative">
                  <input
                    id="cah-pass-field"
                    name="cah_pass_no_autofill"
                    type={showPassword ? "text" : "password"}
                    required
                    readOnly={!allowInput}
                    onFocus={() => setAllowInput(true)}
                    onTouchStart={() => setAllowInput(true)}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      isAdmin ? "Enter admin password" : "Enter team password"
                    }
                    className={`w-full h-12 pl-4 pr-16 border border-slate-300 rounded-xl text-base bg-white text-[#0F1F35] placeholder:text-slate-400 focus:outline-none focus:ring-2 transition ${
                      isAdmin
                        ? "focus:ring-[#2E6F40]/20 focus:border-[#2E6F40]"
                        : "focus:ring-[#0F1F35]/15 focus:border-[#0F1F35]"
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className={`absolute right-3 top-1/2 -translate-y-1/2 px-2 py-1 text-xs font-semibold ${
                      isAdmin
                        ? "text-[#2E6F40] hover:text-[#0F1F35]"
                        : "text-[#0F1F35] hover:text-[#2E6F40]"
                    }`}
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              {error && (
                <div className="px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className={`w-full h-12 mt-2 text-white font-semibold rounded-xl text-sm tracking-wide transition disabled:opacity-60 ${
                  isAdmin
                    ? "bg-[#2E6F40] hover:bg-[#255a34]"
                    : "bg-[#0F1F35] hover:bg-[#1a3152]"
                }`}
              >
                {loading
                  ? "Signing in..."
                  : isAdmin
                  ? "Sign In as Admin"
                  : "Sign In as Team Owner"}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}