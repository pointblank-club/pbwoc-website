"use client";

import { useState } from "react";
import { Mark } from "@/components/account/SignIn";
import { signIn, signInConfigured, signInProblem, type Provider } from "@/lib/account/firebase";

/**
 * The first step on a pre-approved link. Google, or GitHub with a verified address: both tell
 * us the email is theirs, which an email and password alone would not, and that email is what
 * makes them the maintainer of every project they add.
 */
export default function PreapprovedSignIn({
  token,
  signedInAs,
}: {
  token: string;
  /** The account this browser is signed in to already, if it cannot be used here as it is. */
  signedInAs: string | null;
}) {
  const [busy, setBusy] = useState<Provider | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(provider: Provider) {
    setError(null);
    setBusy(provider);
    try {
      await signIn(provider, undefined, token);
      // A full load, so the server shows the next step with the new session.
      window.location.reload();
    } catch (problem) {
      setError(signInProblem(problem));
      setBusy(null);
    }
  }

  return (
    <section className="pre-signin" aria-labelledby="pre-signin-title">
      <ol className="pre-steps">
        <li aria-current="step">Sign in</li>
        <li>Your maintainer profile</li>
        <li>Your projects</li>
      </ol>
      <h2 id="pre-signin-title">Sign in to start</h2>
      <p>
        Use the email you want contributors and the PBWoC team to reach you at. You become the
        maintainer of every project you add.
      </p>
      {signedInAs && (
        <p className="pre-note">
          You are signed in as {signedInAs}. Sign in again below to use this link with that account
          or another one.
        </p>
      )}
      <div className="auth-buttons pre-signin-buttons">
        {(["google", "github"] as const).map((provider) => (
          <button
            key={provider}
            type="button"
            className="auth-button"
            data-provider={provider}
            disabled={busy !== null || !signInConfigured}
            onClick={() => choose(provider)}
          >
            <Mark provider={provider} />
            {busy === provider
              ? "Waiting for the sign-in window"
              : `Continue with ${provider === "google" ? "Google" : "GitHub"}`}
          </button>
        ))}
      </div>
      {!signInConfigured && <p className="auth-error">Sign-in is not set up yet.</p>}
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <p className="pre-small">
        With GitHub, the email on your GitHub account needs to be verified there.
      </p>
    </section>
  );
}
