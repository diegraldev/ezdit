import { useEffect, useState } from 'react';
import { type TimelineDensityName, timelineDensity } from './timelineMath';

function initialDensity(): TimelineDensityName {
  if (typeof window === 'undefined') return 'normal';
  return timelineDensity(window.innerHeight);
}

/**
 * Density follows the window height, not the panel height: the viewport is
 * what the acceptance criteria use (normal at 900, compact at 800). Resizing
 * the window is rare, so a plain resize listener is cheaper than an observer.
 */
export function useTimelineDensity(): TimelineDensityName {
  const [density, setDensity] = useState<TimelineDensityName>(initialDensity);

  useEffect(() => {
    const update = () => setDensity(timelineDensity(window.innerHeight));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  return density;
}
