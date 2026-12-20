import { useEffect, useState } from 'react';

/** Re-renders every second so countdowns tick. Display only: the server decides when bidding closes. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
