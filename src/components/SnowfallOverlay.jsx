import React from 'react';
import { Snowfall } from 'react-snowfall';

// Purely decorative winter effect, mounted once at the app root (see App.jsx)
// so it drifts over the landing page and every other route alike.
// react-snowfall renders to a fixed, pointer-events-none canvas by default,
// so it never intercepts clicks or sits above modals/the mascot (see the
// z-index set below, kept under the mascot's near-max z-index and under
// typical modal overlays).
export default function SnowfallOverlay() {
  return (
    <Snowfall
      snowflakeCount={60}
      radius={[1, 4]}
      speed={[0.5, 1.5]}
      wind={[-0.5, 1]}
      style={{ position: 'fixed', inset: 0, zIndex: 30, pointerEvents: 'none' }}
    />
  );
}
