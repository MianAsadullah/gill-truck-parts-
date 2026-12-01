"use client";

import * as React from "react";

/**
 * Status bar.
 *
 * QuickBooks keeps the company file, the signed-in user and the date down
 * here, and counter staff glance at it to confirm the terminal is still
 * connected. The green dot is that confirmation at a glance.
 */
export function QbStatusBar({
  companyName,
  userLabel,
  roleLabel,
  message,
  recordCount,
}: {
  companyName: string;
  userLabel: string;
  roleLabel: string;
  message?: string;
  recordCount?: number;
}) {
  const [now, setNow] = React.useState<Date | null>(null);

  // Starts null and fills in after mount: rendering a clock on the server
  // guarantees a hydration mismatch.
  React.useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="qb-statusbar qb-no-print shrink-0">
      <div className="qb-statusbar-cell min-w-0 flex-1">
        <span
          className="w-1.5 h-1.5 rounded-full bg-qb-green shrink-0"
          aria-hidden="true"
        />
        <span className="truncate">{message ?? "Ready"}</span>
      </div>

      {recordCount !== undefined ? (
        <div className="qb-statusbar-cell">
          {recordCount.toLocaleString("en-US")}{" "}
          {recordCount === 1 ? "record" : "records"}
        </div>
      ) : null}

      <div className="qb-statusbar-cell font-medium text-qb-ink">
        {companyName}
      </div>

      <div className="qb-statusbar-cell">
        {userLabel}
        <span className="text-qb-inkDisabled">&middot; {roleLabel}</span>
      </div>

      <div className="qb-statusbar-cell min-w-[160px] justify-end font-qbMono">
        {now
          ? now.toLocaleString("en-US", {
              month: "2-digit",
              day: "2-digit",
              year: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })
          : " "}
      </div>
    </div>
  );
}
