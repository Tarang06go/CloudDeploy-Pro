"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function SignOut() {
  const router = useRouter();

  useEffect(() => {
    fetch("/api/auth/logout", { method: "POST", credentials: "include" })
      .then(() => router.push("/"))
      .catch(() => router.push("/"));
  }, [router]);

  return (
    <main className="shell">
      <section className="hero">
        <div className="card" style={{ textAlign: "center" }}>
          <p>Signing out…</p>
        </div>
      </section>
    </main>
  );
}