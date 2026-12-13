'use client';

import React, { Suspense, useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { Canvas } from '@react-three/fiber';
import { PerformanceMonitor, Stats } from '@react-three/drei';
import * as THREE from 'three';
import Link from 'next/link';
import { Globe, Orbit, Rocket, Satellite, SkipForward } from 'lucide-react';
import type { RepNode } from '@/types/index';
import { CameraDirector } from '@/components/camera-director';
import { CameraLook } from '@/components/camera-look';
import { afterDecline, lookPixelRatio } from '@/lib/camera-look';
import { DevProbe } from '@/components/dev-probe';
import { Sky } from '@/components/sky';
import { RealSky } from '@/components/real-sky';
import { TimeControls } from '@/components/time-controls';
import { TiledEarth } from '@/components/tiled-earth';
import { StarlinkConstellation } from '@/components/starlink-constellation';
import { StarlinkFollow, type StarlinkInfo } from '@/components/starlink-follow';
import { StarshipMission, type MissionInfo, type StarshipCam } from '@/components/starship-mission';
import { beginCityVisit, type SpaceCityCam, type SpaceCityInfo } from '@/lib/space-city/config';
import type { HabitatInfo } from '@/components/habitat-walk';

// The space city's code and everything it builds come only when someone goes
// there: the hull seen from outside, and the park walked on foot with its own
// renderer.
const LazySpaceCity = React.lazy(() => import('@/components/space-city'));
const LazyHabitatWalk = React.lazy(() => import('@/components/habitat-walk'));
// The park's own display (compass, plan, telemetry): loaded with the walk.
const LazyParkHud = React.lazy(() => import('@/components/park-hud'));
import { StarbaseSite } from '@/components/starbase-site';
import { formatMet } from '@/lib/missions/starship';
import { ONBOARD_CAMS } from '@/lib/models/starship-onboard';
import { CableLines } from '@/components/cable-lines';
import { NetworkPackets } from '@/components/network-packets';
import { Dashboard } from '@/components/dashboard';
import { DataSources } from '@/components/data-sources';
import { Aurora } from '@/components/aurora';
import { CityLights } from '@/components/city-lights';
import { EarthBase } from '@/components/earth-base';
import NanoRepNodes from '@/components/nano-rep-nodes';
import { RelayNodes } from '@/components/relay-nodes';
import { CloudMesh } from '@/components/three-cloud-mesh';
import { Meteors } from '@/components/meteors';
import { SpaceDust } from '@/components/space-dust';
import { DonationAnimation } from '@/components/donation-animation';
import { Button } from '@/components/ui/button';
import { useStarlink } from '@/lib/starlink-data';
import { useCables } from '@/lib/cables-data';
import { useConfirmations } from '@/providers/confirmation-provider';
import { onConfirmation } from '@/lib/feed/bus';
import { world, parseDeepLink, SUN_INTENSITY } from '@/lib/world';
import { setSimTime, simNowMs } from '@/lib/sim-clock';
import { formatWeight } from '@/lib/reps';
import { VERSION_NAMES } from '@/lib/orbits';
import { APP_CONFIG } from '@/constants/config';

// Four views: the Earth (default), riding a real Starlink, a Starship mission,
// and the space city (our own invention: walked on foot in its park, or seen
// from outside). Everything real is drawn to real positions, sizes and times;
// where something is too small to see it is marked, and where time is sped up
// the UI says so.

interface ThreeSceneClientProps {
  reps: RepNode[];
}

/** How long after the park first draws before a low frame rate is believed (ms). */
const PARK_SETTLE_MS = 8000;
/** The park while it is being opened: how far along (0 to 1), what is being made, and whether it stands. */
interface ParkOpening {
  done: number;
  making: string | null;
  ready: boolean;
}
const PARK_CLOSED: ParkOpening = { done: 0, making: null, ready: false };

const viewButton =
  'flex select-none items-center gap-2 bg-black/30 backdrop-blur-sm border-white/15 hover:bg-black/50 hover:text-[#209ce9]';

const ThreeSceneClient: React.FC<ThreeSceneClientProps> = ({ reps }) => {
  const lightRef = useRef<THREE.DirectionalLight>(null);
  const cloudRef = useRef<THREE.Mesh>(null);
  const starsRef = useRef<THREE.Group>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera>(null);
  const [homeSignal, setHomeSignal] = useState(0);
  // Most device pixels drawn per CSS pixel. Starts at the screen's own density (up to 2) and only ever goes down.
  const [sharpness, setSharpness] = useState(2);
  // The Starship view's camera look draws through a large float buffer: keep it near a 1080p frame,
  // times its own factor, which only that view's frame-rate declines lower.
  const [lookSharpness, setLookSharpness] = useState(2);
  const [lookScale, setLookScale] = useState(1);
  useEffect(() => {
    const fit = () => setLookSharpness(lookPixelRatio(window.innerWidth, window.innerHeight));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  const [isFlyView, setIsFlyView] = useState(false); // deep link only (?fly=), no button for now
  const [isStarlinkView, setIsStarlinkView] = useState(false);
  const [starlinkPick, setStarlinkPick] = useState(0);
  const [starlinkInfo, setStarlinkInfo] = useState<StarlinkInfo | null>(null);
  const [isStarshipView, setIsStarshipView] = useState(false);
  const [isSpaceCityView, setIsSpaceCityView] = useState(false);
  const [spaceCityCam, setSpaceCityCam] = useState<SpaceCityCam>('walk');
  const [spaceCityInfo, setSpaceCityInfo] = useState<SpaceCityInfo | null>(null);
  // On foot in the park: what the walk reports goes to whoever is listening (the park's own interface).
  const parkInfo = useRef<((info: HabitatInfo) => void) | null>(null);
  // When the park first drew (ms on the page's clock), 0 while not in it.
  const parkSince = useRef(0);
  const onParkInfo = useCallback((info: HabitatInfo) => {
    if (!parkSince.current) parkSince.current = performance.now();
    parkInfo.current?.(info);
  }, []);
  const [parkOpening, setParkOpening] = useState<ParkOpening>(PARK_CLOSED);
  const onParkProgress = useCallback((done: number, making: string | null) => {
    setParkOpening((p) => (p.ready ? p : { done, making, ready: false }));
  }, []);
  const onParkReady = useCallback(() => setParkOpening({ done: 1, making: null, ready: true }), []);
  // Into the park on foot: it is made afresh each time.
  const walkInPark = useCallback(() => {
    setParkOpening(PARK_CLOSED);
    setSpaceCityCam('walk');
  }, []);
  // Out of the park: the city seen from outside.
  const leavePark = useCallback(() => setSpaceCityCam('exterior'), []);
  // A phone draws the park with fewer and smaller things.
  const [parkQuality] = useState<'high' | 'medium'>(() =>
    typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches ? 'medium' : 'high'
  );
  const [launchSignal, setLaunchSignal] = useState(0);
  const [missionInfo, setMissionInfo] = useState<MissionInfo | null>(null);
  // How fast the Starship mission's clock runs: real events, sped up.
  const [missionSpeed, setMissionSpeed] = useState(10);
  // Which camera while watching it: the chase view or one of the vehicles' own.
  const [missionCam, setMissionCam] = useState<StarshipCam>('chase');
  const [hoveredNode, setHoveredNode] = useState<RepNode | null>(null);
  const missionFlying = useRef(false);
  const starlink = useStarlink();
  const cables = useCables();
  const { feedStatus } = useConfirmations();

  const onMissionInfo = useCallback((i: MissionInfo | null) => {
    missionFlying.current = !!i;
    setMissionInfo(i);
    if (!i) setIsStarshipView(false);
  }, []);

  const toEarthView = useCallback(() => {
    setIsFlyView(false);
    setIsStarlinkView(false);
    setIsStarshipView(false);
    setIsSpaceCityView(false);
    setHomeSignal((n) => n + 1);
  }, []);

  const watchStarship = useCallback(() => {
    setIsFlyView(false);
    setIsStarlinkView(false);
    setIsSpaceCityView(false);
    if (!missionFlying.current) setLaunchSignal((n) => n + 1);
    setIsStarshipView(true);
  }, []);

  const rideStarlink = useCallback(() => {
    setIsFlyView(false);
    setIsStarshipView(false);
    setIsSpaceCityView(false);
    setIsStarlinkView(true);
  }, []);

  // Deep links: ?fly=lat,lon,altKm[,heading,pitch]&time=ISO, ?city=park|outside
  useEffect(() => {
    const link = parseDeepLink(window.location.search);
    if (link.timeMs !== undefined) setSimTime(link.timeMs);
    if (link.fly) {
      world.flyStart = link.fly;
      setIsFlyView(true);
    } else if (link.city) {
      beginCityVisit(simNowMs());
      if (link.city === 'walk') walkInPark();
      else setSpaceCityCam(link.city);
      setIsSpaceCityView(true);
    }
  }, [walkInPark]);

  // A send of 1,000 Ӿ or more launches a Starship (one at a time); a tip
  // summons its meteor, as promised on the tip button.
  useEffect(
    () =>
      onConfirmation((c, amount) => {
        if (c.message.block.link_as_account === APP_CONFIG.donations.nano) {
          (window as unknown as { triggerDonationAnimation?: (amount: number) => void }).triggerDonationAnimation?.(amount);
        }
        if (c.message.block.subtype === 'send' && amount >= 1000 && !missionFlying.current) setLaunchSignal((n) => n + 1);
      }),
    []
  );

  const cameraSettings = useMemo(
    () => ({ fov: 45, near: 0.001, far: 1000, position: [0, 2, 4] as [number, number, number] }),
    []
  );

  const inEarthView = !isStarlinkView && !isFlyView && !isStarshipView && !isSpaceCityView;
  const cameraMode = isFlyView ? 'fly' : inEarthView ? 'globe' : 'follow';
  // On foot in the city's park: the park has the screen to itself, with its own interface.
  const walking = isSpaceCityView && spaceCityCam === 'walk';
  useEffect(() => {
    if (!walking) parkSince.current = 0;
  }, [walking]);
  // Both draw through large float buffers: keep them near a 1080p frame.
  const filmed = isStarshipView || walking;

  return (
    <div className="relative w-screen h-screen bg-black">
      <div className="absolute top-1 md:top-4 left-4 md:left-8 z-10 flex-col select-none">
        <span className="text-[30px] md:text-[40px] font-thin font-sans text-[#209ce9]">ӾNO</span>
        <span className="text-[30px] md:text-[40px] text-gray-200">Hub</span>
        <div className="flex items-center gap-2 text-xs text-gray-400">
          <span
            className={`w-2 h-2 rounded-full ${
              feedStatus.state === 'open'
                ? 'bg-green-400'
                : feedStatus.state === 'sample'
                  ? 'bg-blue-400'
                  : 'bg-yellow-400 animate-pulse'
            }`}
          />
          {feedStatus.state === 'open'
            ? `Live · ${feedStatus.url ? new URL(feedStatus.url).host : ''}`
            : feedStatus.state === 'sample'
              ? 'Simulated traffic'
              : 'Connecting…'}
        </div>
      </div>

      {/* Views: top right on a phone (icons only), top centre on a wide screen (top right in the park, whose compass has the centre) */}
      <div
        className={`absolute right-4 top-3 z-10 flex gap-2 ${walking ? 'md:top-4' : 'md:left-1/2 md:right-auto md:top-4 md:-translate-x-1/2'}`}
      >
        {!inEarthView && (
          <Button onClick={toEarthView} variant="outline" size="sm" className={viewButton}>
            <Globe className="w-4 h-4 text-[#209ce9]" />
            <span className="hidden md:inline">Earth</span>
          </Button>
        )}
        {!isStarlinkView ? (
          <Button onClick={rideStarlink} variant="outline" size="sm" className={viewButton}>
            <Satellite className="w-4 h-4 text-[#6fe3ff]" />
            <span className="hidden md:inline">Ride a Starlink</span>
          </Button>
        ) : (
          <Button onClick={() => setStarlinkPick((n) => n + 1)} variant="outline" size="sm" className={viewButton}>
            <SkipForward className="w-4 h-4 text-[#6fe3ff]" />
            <span className="hidden md:inline">Next satellite</span>
          </Button>
        )}
        {!isStarshipView && (
          <Button onClick={watchStarship} variant="outline" size="sm" className={viewButton}>
            <Rocket className="w-4 h-4 text-gray-200" />
            <span className="hidden md:inline">{missionInfo ? 'Watch Starship' : 'Launch Starship'}</span>
          </Button>
        )}
        {!isSpaceCityView && (
          <Button asChild variant="outline" size="sm" className={viewButton}>
            <Link href="/space-city" aria-label="Space City">
              <Orbit className="w-4 h-4 text-[#7dd3fc]" />
              <span className="hidden md:inline">Space City</span>
            </Link>
          </Button>
        )}
      </div>

      {/* The dashboard: docked at the bottom on mobile (so it never blocks the Earth), right column on wide screens */}
      {!walking && (
        <div className="pointer-events-none absolute bottom-6 left-4 right-4 z-20 flex flex-col justify-end md:bottom-4 md:left-auto md:right-4 md:top-4 md:justify-start">
          <Dashboard starlink={starlink} />
        </div>
      )}

      <Canvas
        camera={cameraSettings}
        className={`w-full h-full pointer-events-auto ${walking ? '' : 'cursor-move'}`}
        performance={{ min: 0.5 }}
        dpr={[1, filmed ? Math.min(sharpness, lookSharpness * lookScale) : sharpness]}
        gl={{
          antialias: true,
          powerPreference: 'high-performance',
          // Reversed-Z where EXT_clip_control exists; the near plane also follows altitude.
          reversedDepthBuffer: true,
          alpha: false
        }}
      >
        {APP_CONFIG.debug.frameRateDisplay && <Stats />}
        {/* When the frame rate stays low for a few seconds, draw fewer pixels: a slightly softer picture that moves smoothly. */}
        <PerformanceMonitor
          onDecline={() => {
            // The park's first seconds (its shaders compiling, its textures going up) are not how fast it draws.
            if (walking && !(parkSince.current && performance.now() - parkSince.current > PARK_SETTLE_MS)) return;
            const next = afterDecline(filmed, sharpness, lookScale);
            setSharpness(next.sharpness);
            setLookScale(next.lookScale);
          }}
        />
        <CameraDirector mode={cameraMode} cameraRef={cameraRef} homeSignal={homeSignal} />
        {process.env.NODE_ENV === 'development' && <DevProbe />}

        <RealSky nightRef={starsRef} />
        <directionalLight ref={lightRef} color={0xffffff} intensity={SUN_INTENSITY} />
        <ambientLight intensity={0.1} />

        {/* Fill light for a Starlink watched up close. The Earth lights itself (lib/earth-light); the
            Starship view has none: the Sun, the Earth's glow and its engines light it (starship-mission). */}
        {cameraMode === 'follow' && !isStarshipView && <hemisphereLight args={[0x9cc4ff, 0x4a3f34, 1.1]} />}

        <EarthBase />
        <TiledEarth />
        <StarbaseSite />
        {/* What is marked on the Earth and round it (here and in the group below) is not drawn from the park:
            through its windows the Earth is as the eye would see it. */}
        <group visible={!walking}>
          <RelayNodes />
          <NanoRepNodes reps={reps} onNodeHover={setHoveredNode} />
        </group>
        <CityLights />
        <CloudMesh meshRef={cloudRef} />
        <Sky lightRef={lightRef} starsRef={starsRef} />
        <Aurora />
        <group visible={!walking}>
          <Meteors />
          <SpaceDust />
          {starlink && <StarlinkConstellation data={starlink} />}
          {cables && <CableLines data={cables} />}
          {cables && <NetworkPackets reps={reps} cables={cables} />}
        </group>

        {/* Late loaders: keep the page up while models load */}
        <Suspense fallback={null}>
          <StarlinkFollow active={isStarlinkView} pick={starlinkPick} onInfo={setStarlinkInfo} />
          <StarshipMission launchSignal={launchSignal} follow={isStarshipView} cam={missionCam} speed={missionSpeed} onInfo={onMissionInfo} />
          <DonationAnimation />
        </Suspense>
        {/* The space city, each part in its own boundary so that fetching one hides nothing else. */}
        <Suspense fallback={null}>
          {isSpaceCityView && <LazySpaceCity active={isSpaceCityView} cam={spaceCityCam} onInfo={setSpaceCityInfo} />}
        </Suspense>
        {/* On foot in its park (renders the frame while mounted, as the webcast camera below does). */}
        <Suspense fallback={null}>
          {walking && (
            <LazyHabitatWalk quality={parkQuality} onInfo={onParkInfo} onProgress={onParkProgress} onReady={onParkReady} />
          )}
        </Suspense>
        {/* The webcast camera: exposure, bloom and grade (renders the frame while mounted). */}
        {isStarshipView && <CameraLook />}
      </Canvas>

      {!walking && (
        <div className="absolute bottom-1 left-1/2 z-10 -translate-x-1/2">
          <DataSources />
        </div>
      )}

      {/* On foot: the park's own display. It stays empty until the park stands, and lets the pointer through but on its buttons. */}
      {walking && (
        <Suspense fallback={null}>
          <LazyParkHud listen={parkInfo} ready={parkOpening.ready} city={spaceCityInfo} onLeave={leavePark} />
        </Suspense>
      )}

      {/* While the park is being made (a few seconds): the last picture, dimmed, and how far along it is. */}
      {walking && !parkOpening.ready && (
        <div className="pointer-events-none absolute inset-0 z-[5] flex select-none items-center justify-center bg-black/55 backdrop-blur-sm">
          <div className="w-72 rounded-xl border border-white/15 bg-black/75 p-4 text-center shadow-2xl shadow-black/50 backdrop-blur-md">
            <div className="text-base text-white">The space city&apos;s park</div>
            <div className="mt-1 text-xs text-gray-400">
              {parkOpening.making ? `Making ${parkOpening.making}…` : 'Opening the gate…'}
            </div>
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-[#209ce9] transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${Math.round(parkOpening.done * 100)}%` }}
              />
            </div>
          </div>
        </div>
      )}

      <div className={`absolute bottom-[4.75rem] left-4 z-10 flex-col gap-2 md:bottom-8 md:left-8 ${walking ? 'hidden' : 'flex'}`}>
        {hoveredNode && (
          <div className="rounded-lg bg-black/55 backdrop-blur-sm border border-white/10 text-white p-3 max-w-xs text-sm">
            <div className="font-medium">{hoveredNode.alias || `${hoveredNode.account.slice(0, 12)}…`}</div>
            <div className="text-gray-300">
              {formatWeight(hoveredNode.weight)} · {hoveredNode.weightPercent.toFixed(2)}% of online weight
              {!hoveredNode.online && ' · offline'}
            </div>
            {hoveredNode.city && (
              <div className="text-gray-500 text-xs">
                {hoveredNode.city}, {hoveredNode.country} (approx., from node IP)
              </div>
            )}
          </div>
        )}
        <TimeControls />
      </div>

      {isSpaceCityView && !walking && spaceCityInfo && (
        <div className="absolute bottom-32 left-1/2 -translate-x-1/2 z-10 text-center text-xs text-gray-300 select-none md:bottom-24">
          <div className="text-base text-white">Space city · from outside</div>
          <div>
            an O&apos;Neill cylinder {spaceCityInfo.diameterKm.toFixed(0)} km across and {spaceCityInfo.lengthKm.toFixed(0)} km long ·{' '}
            {spaceCityInfo.altKm.toFixed(0)} km up · {spaceCityInfo.speedKms.toFixed(2)} km/s
          </div>
          <div>
            one turn in {(60 / spaceCityInfo.spinRpm).toFixed(0)} s holds people to the ground inside with {spaceCityInfo.gravityG.toFixed(2)} g
          </div>
          <div className="mt-1.5 flex items-center justify-center gap-1.5">
            <button
              onClick={walkInPark}
              className="rounded-md border border-[#209ce9] bg-[#209ce9]/20 px-2.5 py-0.5 text-white transition-colors hover:bg-[#209ce9]/35"
            >
              Walk in the park
            </button>
          </div>
          <div className="mt-1 text-gray-500">our own design, not a real place · true scale · drag to look round it · scroll to move in and out</div>
        </div>
      )}

      {isStarlinkView && starlinkInfo && (
        <div className="absolute bottom-32 left-1/2 -translate-x-1/2 z-10 text-center text-xs text-gray-300 select-none md:bottom-24">
          <div className="text-base text-white">Starlink #{starlinkInfo.norad}</div>
          <div>{VERSION_NAMES[starlinkInfo.version]} (estimated from launch date) · true scale</div>
          <div>
            {starlinkInfo.altKm.toFixed(0)} km up · {starlinkInfo.speedKms.toFixed(2)} km/s · one orbit every{' '}
            {starlinkInfo.periodMin.toFixed(1)} min
          </div>
          <div className="text-gray-500">
            over {Math.abs(starlinkInfo.lat).toFixed(1)}°{starlinkInfo.lat >= 0 ? 'N' : 'S'}{' '}
            {Math.abs(starlinkInfo.lon).toFixed(1)}°{starlinkInfo.lon >= 0 ? 'E' : 'W'} · real time (time warp
            speeds it up)
          </div>
        </div>
      )}

      {missionInfo && (isStarshipView || (inEarthView && missionInfo.marked)) && (
        <div className="absolute bottom-32 left-1/2 -translate-x-1/2 z-10 text-center text-xs text-gray-300 select-none md:bottom-24">
          <div className="text-base text-white">
            Starship · {missionInfo.phase} · {formatMet(missionInfo.t)}
          </div>
          <div>
            {missionInfo.altKm < 1 ? `${(missionInfo.altKm * 1000).toFixed(0)} m` : `${missionInfo.altKm.toFixed(0)} km`} up ·{' '}
            {missionInfo.speedKms < 1 ? `${(missionInfo.speedKms * 3600).toFixed(0)} km/h` : `${missionInfo.speedKms.toFixed(1)} km/s`}
            {missionInfo.deployed > 0 && ` · ${missionInfo.deployed} of 60 Starlink V3 out`}
            {missionInfo.unfolded > 0 && ` · ${missionInfo.unfolded} with arrays open`}
          </div>
          {missionInfo.inShadow && <div className="text-gray-400">in the Earth&apos;s shadow: lit only by the Earth and its engines</div>}
          {missionInfo.marked && <div className="text-gray-500">marked: at true scale it is too small to see from here</div>}
          {isStarshipView && (
            <div className="mt-1 flex items-center justify-center gap-1 text-gray-400">
              <span>time</span>
              {[1, 5, 10, 50].map((x) => (
                <button
                  key={x}
                  onClick={() => setMissionSpeed(x)}
                  className={`rounded border px-1.5 py-0.5 ${x === missionSpeed ? 'border-white/40 text-white' : 'border-white/10 hover:border-white/30'}`}
                >
                  {x === 1 ? 'real' : `×${x}`}
                </button>
              ))}
            </div>
          )}
          {isStarshipView && (
            <div className="mt-1 flex flex-wrap items-center justify-center gap-1 text-gray-400">
              <span>camera</span>
              {[{ id: 'chase' as const, label: 'Chase', vehicle: 'ship' as const }, ...ONBOARD_CAMS].map((c) => {
                const off = c.vehicle === 'booster' && !missionInfo.boosterFlying;
                const showing = missionCam === c.id && !off;
                return (
                  <button
                    key={c.id}
                    disabled={off}
                    onClick={() => setMissionCam(c.id)}
                    className={`rounded border px-1.5 py-0.5 ${showing || (c.id === 'chase' && missionCam === 'booster' && off) ? 'border-white/40 text-white' : off ? 'border-white/5 text-gray-600' : 'border-white/10 hover:border-white/30'}`}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
          )}
          {isStarshipView && (
            <div className="text-gray-500">
              mission clock as on Starship Flight 10 · true scale · V3 sizes are estimates
              {missionCam !== 'chase' && ' · onboard cameras where the real ones are; the bay lamps are our guess'}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ThreeSceneClient;
