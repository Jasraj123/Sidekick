type BadgeTone = "accent" | "forest" | "muted";

const tones: Record<BadgeTone, string> = {
  accent: "border-accent/25 bg-accent-soft text-accent",
  forest: "border-forest/25 bg-forest-soft text-forest",
  muted: "border-border bg-surface-muted text-muted",
};

export function StatusBadge({
  children,
  tone = "muted",
}: {
  children: string;
  tone?: BadgeTone;
}) {
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-[0.12em] uppercase ${tones[tone]}`}
    >
      {children}
    </span>
  );
}
