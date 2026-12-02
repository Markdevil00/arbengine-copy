import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import LoadingBar from './LoadingBar';

// Content appears with a fade the moment its data is ready; until then the spinner and the
// loading bar stay on screen, so nothing pops in and no loading state is lost.
export default function FadeIn({ ready, children, label = 'Loading…', className = '' }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!ready) { setVisible(false); return undefined; }
    const raf = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(raf);
  }, [ready]);

  if (!ready) {
    return (
      <div className={`space-y-2 ${className}`} role="status" aria-live="polite">
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          {label}
        </div>
        <LoadingBar />
      </div>
    );
  }

  return (
    <div className={`transition-opacity duration-500 ease-out ${visible ? 'opacity-100' : 'opacity-0'} ${className}`}>
      {children}
    </div>
  );
}