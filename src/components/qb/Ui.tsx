import * as React from "react";
import { cn } from "@/lib/cn";

/**
 * Shared UI primitives.
 *
 * Presentational and hook-free so they render in Server Components.
 * Anything stateful (menus, modals, the line grid) lives in its own
 * "use client" file.
 */

/* ────────────────────────────────────────────── Document window / card */

export function QbWindow({
  title,
  subtitle,
  icon,
  toolbar,
  children,
  className,
  bodyClassName,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Optional glyph shown in a tile before the title. */
  icon?: React.ReactNode;
  /** Buttons rendered at the right end of the header band. */
  toolbar?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <div className={cn("qb-window flex flex-col min-h-0", className)}>
      <div className="qb-window-title qb-no-print">
        <span className="flex items-center gap-3 min-w-0">
          {icon ? (
            <span
              className="w-9 h-9 shrink-0 rounded-qb bg-white/15 flex items-center
                         justify-center text-white"
              aria-hidden="true"
            >
              {icon}
            </span>
          ) : null}
          <span className="min-w-0 flex items-baseline gap-2 flex-wrap">
            <span className="truncate font-semibold">{title}</span>
            {subtitle ? (
              <span className="font-normal text-white/70 text-qb truncate">
                {subtitle}
              </span>
            ) : null}
          </span>
        </span>
        {toolbar ? (
          <span className="flex items-center gap-2 shrink-0">{toolbar}</span>
        ) : null}
      </div>
      <div className={cn("flex-1 min-h-0 overflow-auto", bodyClassName)}>
        {children}
      </div>
    </div>
  );
}

/** Default glyph for a document window. */
export function QbDocIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 3h9l5 5v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M14 3v5h5M8 13h8M8 17h5" />
    </svg>
  );
}

/* ───────────────────────────────────────────────── Transaction ribbon */

export function QbRibbon({ children }: { children: React.ReactNode }) {
  return <div className="qb-ribbon qb-no-print">{children}</div>;
}

export function QbRibbonTab({
  active,
  children,
}: {
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("qb-ribbon-tab", active && "qb-ribbon-tab-active")}>
      {children}
    </div>
  );
}

export function QbRibbonGroup({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="qb-ribbon-group">
      <div className="flex items-center gap-1.5">{children}</div>
      <div className="qb-ribbon-group-label">{label}</div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────── Buttons */

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "onTitle";
  size?: "default" | "sm";
};

export const QbButton = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function QbButton(
    { variant = "default", size = "default", className, type = "button", ...rest },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          "qb-btn",
          variant === "primary" && "qb-btn-primary",
          variant === "onTitle" && "qb-btn-on-title",
          size === "sm" && "qb-btn-sm",
          className,
        )}
        {...rest}
      />
    );
  },
);

export const QbIconButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement>
>(function QbIconButton({ className, type = "button", ...rest }, ref) {
  return (
    <button ref={ref} type={type} className={cn("qb-btn-icon", className)} {...rest} />
  );
});

/* ──────────────────────────────────────────────────────────── Fields */

export function QbField({
  label,
  htmlFor,
  error,
  hint,
  required,
  labelWidth = 144,
  children,
  className,
}: {
  label?: React.ReactNode;
  htmlFor?: string;
  error?: string | null;
  hint?: React.ReactNode;
  required?: boolean;
  labelWidth?: number;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-start gap-3", className)}>
      {label !== undefined ? (
        <label
          htmlFor={htmlFor}
          className="qb-label shrink-0 pt-[9px] text-right"
          style={{ width: labelWidth }}
        >
          {label}
          {required ? <span className="text-qb-red">&nbsp;*</span> : null}
        </label>
      ) : null}
      <div className="flex-1 min-w-0">
        {children}
        {error ? (
          <div className="qb-field-err" role="alert">
            {error}
          </div>
        ) : hint ? (
          <div className="text-qb-xs text-qb-inkMuted pt-1">{hint}</div>
        ) : null}
      </div>
    </div>
  );
}

type InputProps = React.InputHTMLAttributes<HTMLInputElement> & {
  invalid?: boolean;
  numeric?: boolean;
};

export const QbInput = React.forwardRef<HTMLInputElement, InputProps>(
  function QbInput({ className, invalid, numeric, ...rest }, ref) {
    return (
      <input
        ref={ref}
        className={cn(
          "qb-input",
          numeric && "qb-input-num",
          invalid && "qb-input-err",
          className,
        )}
        aria-invalid={invalid || undefined}
        {...rest}
      />
    );
  },
);

type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement> & {
  invalid?: boolean;
};

export const QbSelect = React.forwardRef<HTMLSelectElement, SelectProps>(
  function QbSelect({ className, invalid, children, ...rest }, ref) {
    return (
      <select
        ref={ref}
        className={cn("qb-select", invalid && "qb-input-err", className)}
        aria-invalid={invalid || undefined}
        {...rest}
      >
        {children}
      </select>
    );
  },
);

export const QbCheckbox = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(function QbCheckbox({ className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      type="checkbox"
      className={cn("qb-checkbox", className)}
      {...rest}
    />
  );
});

/** Text field with a lookup button fused to its right edge. */
export function QbCombo({
  children,
  onOpen,
  openLabel = "Open lookup",
  className,
}: {
  children: React.ReactNode;
  onOpen?: () => void;
  openLabel?: string;
  className?: string;
}) {
  return (
    <div className={cn("qb-combo", className)}>
      {children}
      <QbIconButton onClick={onOpen} aria-label={openLabel} title={openLabel}>
        <svg width="12" height="8" viewBox="0 0 12 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M1 1.5 6 6.5l5-5" />
        </svg>
      </QbIconButton>
    </div>
  );
}

/* ───────────────────────────────────────────────── Grouping / status */

export function QbFieldset({
  legend,
  children,
  className,
}: {
  legend?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("qb-fieldset", className)}>
      {legend ? <div className="qb-fieldset-legend pb-2">{legend}</div> : null}
      {children}
    </div>
  );
}

const BANNER_ICONS = {
  warn: (
    <path d="M12 3 2 20h20L12 3zm0 6v5m0 3v.5" />
  ),
  err: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5M12 16v.5" />
    </>
  ),
  ok: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.5 2.5 2.5L16 9.5" />
    </>
  ),
} as const;

export function QbBanner({
  variant = "warn",
  title,
  children,
  onDismiss,
  className,
}: {
  variant?: "warn" | "err" | "ok";
  title?: React.ReactNode;
  children?: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "qb-banner",
        variant === "warn" && "qb-banner-warn",
        variant === "err" && "qb-banner-err",
        variant === "ok" && "qb-banner-ok",
        className,
      )}
      role={variant === "err" ? "alert" : "status"}
    >
      <svg
        width="17"
        height="17"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="shrink-0 mt-[1px]"
        aria-hidden="true"
      >
        {BANNER_ICONS[variant]}
      </svg>
      <div className="flex-1 min-w-0">
        {title ? <div className="font-semibold">{title}</div> : null}
        {children}
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 w-6 h-6 rounded-qb flex items-center justify-center
                     opacity-60 hover:opacity-100 hover:bg-black/5 transition"
          aria-label="Dismiss"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M5 5l14 14M19 5 5 19" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}

const PILL_STYLES: Record<string, string> = {
  DRAFT: "bg-qb-chromeDark border-qb-border text-qb-inkMuted",
  OPEN: "bg-qb-green border-transparent text-white",
  PARTIALLY_PAID: "bg-qb-warnBg border-qb-warnBorder text-qb-amber",
  PAID: "bg-qb-okBg border-qb-green/40 text-qb-greenDark",
  VOID: "bg-qb-errBg border-qb-errBorder text-qb-red",
  PARTIALLY_RECEIVED: "bg-qb-warnBg border-qb-warnBorder text-qb-amber",
  RECEIVED: "bg-qb-green border-transparent text-white",
  CLOSED: "bg-qb-chromeDark border-qb-border text-qb-inkMuted",
  CANCELLED: "bg-qb-errBg border-qb-errBorder text-qb-red",
};

export function QbPill({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "qb-pill",
        PILL_STYLES[status] ?? "bg-qb-chromeDark border-qb-border text-qb-inkMuted",
      )}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}

export function QbSeparator({ vertical }: { vertical?: boolean }) {
  return vertical ? (
    <span className="w-px self-stretch bg-qb-line mx-1.5" aria-hidden="true" />
  ) : (
    <hr className="border-0 border-t border-qb-line my-2" />
  );
}

export function QbEmpty({ children }: { children: React.ReactNode }) {
  return <div className="qb-empty-note">{children}</div>;
}
