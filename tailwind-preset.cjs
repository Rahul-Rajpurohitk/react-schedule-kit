/**
 * Tailwind preset for react-schedule-kit. Add to your tailwind.config:
 *   module.exports = {
 *     presets: [require("react-schedule-kit/tailwind-preset")],
 *     content: [..., "./node_modules/react-schedule-kit/dist/**\/*.{js,mjs}"],
 *   }
 * It wires bg-card / text-muted-foreground / border-border / etc. to the
 * CSS variables shipped in styles.css (or your own tokens).
 */
const hsl = (v) => `hsl(var(--${v}) / <alpha-value>)`;
module.exports = {
  theme: {
    extend: {
      colors: {
        border: hsl("border"), input: hsl("input"), ring: hsl("ring"),
        background: hsl("background"), foreground: hsl("foreground"),
        primary: { DEFAULT: hsl("primary"), foreground: hsl("primary-foreground") },
        secondary: { DEFAULT: hsl("secondary"), foreground: hsl("secondary-foreground") },
        destructive: { DEFAULT: hsl("destructive"), foreground: hsl("destructive-foreground") },
        muted: { DEFAULT: hsl("muted"), foreground: hsl("muted-foreground") },
        accent: { DEFAULT: hsl("accent"), foreground: hsl("accent-foreground") },
        popover: { DEFAULT: hsl("popover"), foreground: hsl("popover-foreground") },
        card: { DEFAULT: hsl("card"), foreground: hsl("card-foreground") },
      },
      borderRadius: { lg: "var(--radius)", md: "calc(var(--radius) - 2px)", sm: "calc(var(--radius) - 4px)" },
    },
  },
};
