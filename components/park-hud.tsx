'use client';

import { useEffect, useState, type MutableRefObject } from 'react';
import { HabitatHud } from '@/components/habitat-hud';
import { readWalkNow, type HabitatInfo } from '@/components/habitat-walk';
import type { CityNow } from '@/lib/space-city/habitat/hud-format';

// The park's own interface in the app. The walk's reports (four a second)
// come through a listener the scene hands over, so the whole scene does not
// draw itself again with each; what follows the view frame by frame is read
// from the walk itself. Loaded with the walk, only when the park is opened.

export interface ParkHudProps {
  /** Where the scene passes on what the walk reports. */
  listen: MutableRefObject<((info: HabitatInfo) => void) | null>;
  ready: boolean;
  city: CityNow | null;
  onLeave: () => void;
}

export default function ParkHud({ listen, ready, city, onLeave }: ParkHudProps) {
  const [info, setInfo] = useState<HabitatInfo | null>(null);
  useEffect(() => {
    listen.current = setInfo;
    return () => {
      if (listen.current === setInfo) listen.current = null;
    };
  }, [listen]);
  return <HabitatHud info={info} ready={ready} city={city} onLeave={onLeave} live={readWalkNow} />;
}
