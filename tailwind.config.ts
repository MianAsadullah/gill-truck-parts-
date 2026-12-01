import type { Config } from "tailwindcss";

/**
 * Design tokens — "Xalovo" modern ERP theme.
 *
 * The application keeps QuickBooks Desktop's information architecture (menu
 * bar, shortcut rail, document windows, dense transaction grids) because
 * that is what the staff know. The *visual* layer is modern: deep navy
 * rail, vivid blue document headers, white cards on a light slate canvas,
 * rounded controls and soft elevation.
 *
 * The `qb.*` namespace is deliberately preserved. Roughly fifty components
 * reference these token names, so redefining the values here restyles the
 * entire application without touching markup — and keeps the class hooks the
 * end-to-end suites select on.
 */
const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        qb: {
          // ── Surfaces ────────────────────────────────────────────────
          /** App canvas behind the document windows. */
          chrome: "#F1F5F9",
          /** Slightly recessed fill: table header strips, inert inputs. */
          chromeDark: "#E9EEF5",
          /** Card interior tint for header blocks and fieldsets. */
          chromeAlt: "#F8FAFC",

          // ── Lines ───────────────────────────────────────────────────
          /** Hairline divider inside a card. */
          line: "#E8EDF4",
          /** Card / control outline. */
          border: "#D8E0EA",
          /** Input border at rest. */
          field: "#CBD5E1",
          /** Input border on focus. */
          fieldFocus: "#2563EB",

          // ── Navigation rail ─────────────────────────────────────────
          bar: "#0B1F3D",
          barHover: "#17325A",
          barActive: "#2563EB",
          barText: "#C3D0E2",

          // ── Top menu bar ────────────────────────────────────────────
          menu: "#FFFFFF",
          menuHover: "#EFF4FB",

          // ── Document ribbon / toolbar strip ─────────────────────────
          ribbon: "#F8FAFC",
          ribbonLine: "#E4EAF2",

          // ── Document header (the blue gradient band) ────────────────
          title: "#1D4ED8",
          titleAlt: "#2563EB",

          // ── Brand accents ───────────────────────────────────────────
          blue: "#2563EB",
          blueDark: "#1D4ED8",
          green: "#16A34A",
          greenDark: "#15803D",

          // ── Data grid ───────────────────────────────────────────────
          /** Primary grid header fill (solid blue, white type). */
          gridHeader: "#2563EB",
          gridLine: "#EDF1F7",
          gridStripe: "#FBFCFE",
          gridSelect: "#DBEAFE",
          gridSelectBorder: "#2563EB",

          // ── Semantic ────────────────────────────────────────────────
          red: "#DC2626",
          amber: "#B45309",
          warnBg: "#FFF7ED",
          warnBorder: "#FDBA74",
          errBg: "#FEF2F2",
          errBorder: "#FCA5A5",
          okBg: "#DCFCE7",

          // ── Type ────────────────────────────────────────────────────
          ink: "#0F172A",
          inkMuted: "#64748B",
          inkDisabled: "#94A3B8",
        },
      },
      fontFamily: {
        // Inter when the host has it, otherwise a modern system stack with
        // the same metrics. No webfont request, so nothing blocks paint.
        qb: [
          "Inter",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
        // Tabular figures for money columns.
        qbMono: [
          "ui-monospace",
          "SF Mono",
          "SFMono-Regular",
          "Menlo",
          "Consolas",
          "DejaVu Sans Mono",
          "monospace",
        ],
      },
      fontSize: {
        /*
         * Measured against the approved mockup rather than chosen by eye.
         *
         * Method: both the mockup and a screenshot of the app were taken at
         * 1672px wide (the layout is 1:1 — the navigation rail is 232px in
         * the mockup, 236px here), then the cap height of the same words was
         * measured in each. Inter's cap height is 0.7275em, so
         * font-size = cap-height / 0.7275. The method calibrates: measuring
         * this app returned its declared sizes exactly.
         *
         *   element            mockup cap -> size     was
         *   grid body text          13px -> 17.9px    12.5px
         *   rail nav item           13px -> 17.9px    12.5px
         *   card field label        14px -> 19.2px    12.5px
         *   rail wordmark           17px -> 23.4px    15px
         *   document title          21px -> 28.9px    17px
         *
         * The old scale was ~1.4x too small throughout.
         */
        "qb-xs": ["14px", "19px"],
        qb: ["17px", "24px"],
        "qb-md": ["18px", "26px"],
        "qb-lg": ["23px", "31px"],
        "qb-xl": ["28px", "36px"],
        "qb-2xl": ["32px", "42px"],
      },
      spacing: {
        /** One grid row. */
        row: "48px",
        /** One input. */
        input: "42px",
      },
      borderRadius: {
        qb: "8px",
        "qb-lg": "12px",
        "qb-xl": "16px",
      },
      boxShadow: {
        // Inputs are flat with a border now; the "inset" token is kept so
        // existing classes resolve, but renders as a whisper.
        "qb-inset": "inset 0 1px 1px 0 rgba(15,23,42,0.03)",
        "qb-btn": "0 1px 2px 0 rgba(15,23,42,0.05)",
        "qb-btn-active": "inset 0 1px 2px 0 rgba(15,23,42,0.12)",
        /** Card / document window elevation. */
        "qb-window":
          "0 1px 2px 0 rgba(15,23,42,0.04), 0 4px 16px -4px rgba(15,23,42,0.10)",
        "qb-dropdown":
          "0 4px 6px -2px rgba(15,23,42,0.06), 0 12px 28px -6px rgba(15,23,42,0.18)",
        /** Focus ring for keyboard navigation. */
        "qb-focus": "0 0 0 3px rgba(37,99,235,0.18)",
      },
      backgroundImage: {
        "qb-chrome": "linear-gradient(to bottom, #FFFFFF 0%, #F8FAFC 100%)",
        "qb-btn": "linear-gradient(to bottom, #FFFFFF 0%, #F8FAFC 100%)",
        "qb-btn-hover": "linear-gradient(to bottom, #FFFFFF 0%, #EFF4FB 100%)",
        "qb-grid-header": "linear-gradient(to bottom, #2563EB 0%, #1D4ED8 100%)",
        /** The document header band. */
        "qb-title": "linear-gradient(135deg, #2563EB 0%, #1D4ED8 55%, #1E40AF 100%)",
        "qb-ribbon": "linear-gradient(to bottom, #FFFFFF 0%, #F8FAFC 100%)",
        "qb-green": "linear-gradient(to bottom, #22C55E 0%, #16A34A 100%)",
        /** Navigation rail. */
        "qb-rail": "linear-gradient(180deg, #0D2347 0%, #0B1F3D 45%, #091A34 100%)",
      },
      transitionDuration: {
        qb: "120ms",
      },
    },
  },
  plugins: [],
};

export default config;
