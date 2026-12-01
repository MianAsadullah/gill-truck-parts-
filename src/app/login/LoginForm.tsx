"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { login, type LoginState } from "@/server/actions/auth";
import { QbButton, QbField, QbInput, QbBanner } from "@/components/qb/Ui";
import { BRANDING } from "@/lib/branding";

/**
 * The QuickBooks "Open Company" sign-in dialog: a small square window,
 * blue title bar, user/password pair, and a hint block. Nothing clever —
 * staff sign in here twenty times a week and it should look identical
 * every time.
 */

function SignInButton() {
  const { pending } = useFormStatus();
  return (
    <QbButton
      type="submit"
      variant="primary"
      disabled={pending}
      className="min-w-[88px]"
    >
      {pending ? "Signing In..." : "OK"}
    </QbButton>
  );
}

export function LoginForm() {
  const [state, formAction] = useActionState<LoginState, FormData>(
    login,
    undefined,
  );

  return (
    <div className="qb-window w-full max-w-[440px] relative">
      <div className="qb-window-title">
        <span>Sign In</span>
      </div>

      <form action={formAction} className="bg-qb-chrome">
        <div className="px-4 pt-4 pb-2">
          <div className="flex items-start gap-3 pb-4">
            <span
              className="w-11 h-11 shrink-0 rounded-qb bg-qb-blue flex items-center
                         justify-center shadow-[0_4px_14px_-2px_rgba(37,99,235,0.6)]"
              aria-hidden="true"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2.5 21 7v10l-9 4.5L3 17V7z" />
                <path d="M3 7l9 4.5L21 7M12 11.5V21" />
              </svg>
            </span>
            <div className="min-w-0">
              <div className="text-qb-xl font-bold leading-tight">
                {BRANDING.productName}
              </div>
              <div className="text-qb text-qb-inkMuted">
                {BRANDING.tagline}
              </div>
            </div>
          </div>

          {state?.error ? (
            <QbBanner variant="err" className="mb-3">
              {state.error}
            </QbBanner>
          ) : null}

          <div className="space-y-2">
            <QbField label="User Name" htmlFor="email" labelWidth={78}>
              <QbInput
                id="email"
                name="email"
                autoComplete="username"
                autoFocus
                required
                placeholder="initials or e-mail"
              />
            </QbField>
            <QbField label="Password" htmlFor="password" labelWidth={78}>
              <QbInput
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </QbField>
          </div>
        </div>

        <div
          className="border-t border-qb-border px-4 py-2 flex items-center
                     justify-end gap-1"
        >
          <SignInButton />
          <QbButton type="reset">Cancel</QbButton>
        </div>
      </form>

      {/*
        Demo credentials. In a real deployment this block is removed — it is
        here so the three permission tiers can be exercised immediately.
      */}
      <div className="border-t border-qb-border bg-qb-chromeAlt px-4 py-2">
        <div className="qb-fieldset-legend pb-1">Demo Accounts</div>
        <table className="qb-grid qb-grid-sub">
          <thead>
            <tr>
              <th style={{ width: "34%" }}>User</th>
              <th style={{ width: "30%" }}>Password</th>
              <th>Sees Cost?</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>admin</td>
              <td className="font-qbMono">parts123</td>
              <td className="text-qb-greenDark">Yes</td>
            </tr>
            <tr>
              <td>mgr</td>
              <td className="font-qbMono">parts123</td>
              <td className="text-qb-greenDark">Yes &middot; can approve</td>
            </tr>
            <tr>
              <td>counter</td>
              <td className="font-qbMono">parts123</td>
              <td className="text-qb-red font-bold">No</td>
            </tr>
            <tr>
              <td>acct</td>
              <td className="font-qbMono">parts123</td>
              <td className="text-qb-greenDark">Yes</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
