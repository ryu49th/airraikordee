import { useState } from "react";
import { emailErrorMessage } from "../lib/emailAuth";

export function SignOutButton({ signOut }: { signOut: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const exit = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await signOut();
    } catch (e) {
      setError(emailErrorMessage(e, "signout"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <button disabled={busy} onClick={exit} className="min-h-11 w-full rounded-full border border-glass-line px-4 disabled:opacity-60">ออกจากระบบ</button>
      {error && <p role="alert" className="mt-2 text-[14px] text-danger">{error}</p>}
    </div>
  );
}
