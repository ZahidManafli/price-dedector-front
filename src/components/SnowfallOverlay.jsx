import React, { useMemo } from 'react';

// Purely decorative winter effect, mounted once at the app root (see App.jsx)
// so it drifts over the landing page and every other route alike.
// pointer-events: none throughout (see index.css) so it never intercepts clicks.
const FLAKE_COUNT = 40;

function buildFlakes(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: i,
    left: Math.random() * 100,
    size: 4 + Math.random() * 6,
    duration: 9 + Math.random() * 10,
    delay: Math.random() * -18,
    drift: (Math.random() - 0.5) * 70,
    opacity: 0.35 + Math.random() * 0.55,
  }));
}

export default function SnowfallOverlay() {
  const flakes = useMemo(() => buildFlakes(FLAKE_COUNT), []);

  return (
    <div className="snowfall-overlay" aria-hidden="true">
      {flakes.map((flake) => (
        <span
          key={flake.id}
          className="snowflake"
          style={{
            left: `${flake.left}%`,
            width: `${flake.size}px`,
            height: `${flake.size}px`,
            opacity: flake.opacity,
            animationDuration: `${flake.duration}s`,
            animationDelay: `${flake.delay}s`,
            '--snow-drift': `${flake.drift}px`,
          }}
        />
      ))}
    </div>
  );
}
