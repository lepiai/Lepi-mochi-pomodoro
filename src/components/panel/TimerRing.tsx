import type { Phase, TimerSnapshot } from "../../lib/tauri";

const GRADS: Record<Phase, { from: string; to: string }> = {
  focus: { from: "#f68b76", to: "#e8544a" },
  short_break: { from: "#6fd2c2", to: "#33a797" },
  long_break: { from: "#b3a2e8", to: "#8873cf" },
};

export function TimerRing({
  snapshot,
  focusSize,
}: {
  snapshot: TimerSnapshot | null;
  focusSize: number;
}) {
  const phase = snapshot?.phase ?? "focus";
  const total = snapshot?.totalSec ?? 1;
  const remaining = snapshot?.remainingSec ?? total;
  const ratio = total > 0 ? Math.min(1, Math.max(0, remaining / total)) : 0;
  const R = 88;
  const CIRC = 2 * Math.PI * R;
  const colors = GRADS[phase];

  return (
    <div className="ring-wrap" data-phase={phase}>
      <svg viewBox="0 0 216 216" className="ring-svg" aria-hidden="true">
        <defs>
          <linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={colors.from} />
            <stop offset="100%" stopColor={colors.to} />
          </linearGradient>
        </defs>
        <circle cx="108" cy="108" r={R} className="ring-track" />
        <circle
          cx="108"
          cy="108"
          r={R}
          className="ring-progress"
          stroke="url(#ringGrad)"
          strokeDasharray={CIRC}
          strokeDashoffset={CIRC * (1 - ratio)}
          transform="rotate(-90 108 108)"
        />
        {Array.from({ length: focusSize }).map((_, i) => {
          const angle = -90 + (360 / focusSize) * i;
          const rad = (angle * Math.PI) / 180;
          return (
            <circle
              key={i}
              cx={108 + Math.cos(rad) * 103}
              cy={108 + Math.sin(rad) * 103}
              r={2}
              fill="rgba(90, 60, 50, 0.20)"
            />
          );
        })}
      </svg>
    </div>
  );
}
