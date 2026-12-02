import React from 'react';

// Slim progress bar: determinate when a value is given, sliding while the work is open-ended.
export default function LoadingBar({ value, className = '' }) {
  const determinate = Number.isFinite(Number(value));
  const pct = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className={`h-1 w-full overflow-hidden rounded-full bg-muted ${className}`} role="progressbar"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={determinate ? Math.round(pct) : undefined}>
      {determinate ? (
        <div className="h-full rounded-full bg-primary transition-all duration-300" style={{ width: `${pct}%` }} />
      ) : (
        <div className="h-full w-1/4 rounded-full bg-primary animate-loading-slide" />
      )}
    </div>
  );
}