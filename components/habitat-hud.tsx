'use client';

import { Fragment, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import {
  ArrowLeft,
  ArrowUpFromLine,
  ChevronsUp,
  Eye,
  Flag,
  Gamepad2,
  Landmark as Columns,
  MapPin,
  Sun,
  Volume2,
  VolumeX,
  Waves
} from 'lucide-react';
import { SKY_STOPS } from '@/lib/space-city/habitat/skyline';
import type { HabitatInfo } from '@/components/habitat-walk';
import { SUN_HEADING, bearingName, compassMarks, easeHeading, headingFigures, headingOf, headingTo, turnTo } from '@/lib/space-city/habitat/hud-bearing';
import { cityFigures, formatDistance, formatHeight, type CityNow } from '@/lib/space-city/habitat/hud-format';
import { LANDMARKS, PLACE, placeAt, type Landmark } from '@/lib/space-city/habitat/hud-place';
import { PLAN, planRaster, planXY, scaleBar } from '@/lib/space-city/habitat/hud-plan';
import { sightAlong, sightFromHull, type Sight } from '@/lib/space-city/habitat/hud-sight';
import {
  MOUSE_ROWS,
  PAD_HINTS,
  RELEASED_ROWS,
  TOUCH_HINTS,
  hasBegun,
  hudPhase,
  isMuteKey,
  soundWords,
  type Hint,
  type HudPhase
} from '@/lib/space-city/habitat/hud-veil';
import { PARK } from '@/lib/space-city/habitat/park';

// The visitor's display in the space city's park: a compass in the cylinder's
// own directions, a plan of the hilltop, a line of telemetry, and the words
// that say how to move. It lies over the view and keeps out of its way:
// nothing here takes the pointer but real buttons, and while the visitor has
// the controls in hand all it adds to the middle of the view is one dot.
//
// The walk reports four times a second (HabitatInfo). What has to follow the
// view frame by frame (the compass strip, the arrow on the plan, the stick
// under a thumb) is moved straight on the page by one frame loop: eased
// between reports, or exact where the host passes `live` (readWalkNow from
// components/habitat-walk).
//
// The app keeps its own name in the top left corner and its views in the top
// right while the park is open, so on a narrow screen the compass and the
// buttons here sit below that row, and on a wide one the compass has the
// middle of the top edge to itself.

/** What the walk can tell the display every frame, beyond its four reports a second (HabitatLive in components/habitat-walk). */
export interface HabitatHudLive {
  /** Where the visitor stands, unrolled (m). */
  u: number;
  v: number;
  /** Facing, and looking up or down (radians, as the walker's). */
  yaw: number;
  pitch: number;
  /** The eye's height above the valley floor (m). */
  eyeH: number;
  /** The touch stick as lib/space-city/habitat/input reports it (page px), or null when no thumb is on it. */
  stick: { x: number; y: number; dx: number; dy: number } | null;
}

export interface HabitatHudProps {
  info: HabitatInfo | null;
  ready: boolean;
  /** Where the city is in its orbit, when the host knows. */
  city: CityNow | null;
  /** Given, the display offers a way out of the park. */
  onLeave?: () => void;
  /** Asked every frame, so it must not allocate. Without it the display eases between reports and draws no stick. */
  live?: () => HabitatHudLive | null;
  /** For previews: hold the veil in one state, or lay the display out as on a touch screen. */
  preview?: { phase?: HudPhase; touch?: boolean };
  /**
   * Draw the display's own screen while the park is being built: black, with the place's name. Off unless asked
   * for, as the app shows its own (how far along, and what is being made) and the two must not lie one over the
   * other; either way the place's name and how to move fade in over the view once the park stands.
   */
  showBuilding?: boolean;
}

/** The app's glass panel (see components/dashboard). */
const GLASS = 'rounded-xl border border-white/15 bg-black/75 shadow-2xl shadow-black/50 backdrop-blur-md';
const FADE = 'transition-opacity duration-500 ease-out motion-reduce:transition-none';
const ACCENT = '#4db8ff';

/** The compass strip: its width on the page and how many pixels a degree takes, on a wide screen and a narrow one. */
const COMPASS = { wide: { width: 352, pxPerDeg: 3.2 }, compact: { width: 240, pxPerDeg: 2.4 } } as const;
/** The plan's scale on the page (px to the metre): 196 by 168 px in the corner of a wide screen, 105 by 90 on a narrow one. */
const PLAN_PX_PER_M = { wide: 0.7, compact: 0.375 } as const;
/** Closing 63 % of the gap between two reports takes this long (s): short enough to keep up with a turn of the head. */
const EASE_S = 0.09;
/** A landmark this near the middle of the compass is the one being faced (degrees). */
const FACING_DEG = 6;
/** Nearer than this a landmark is where the visitor stands, and has no bearing worth showing (m). */
const AT_LANDMARK_M = 9;
/** The plan is inked in slices this long, between frames (ms). */
const SLICE_MS = 5;
/** The stick's throw (px), as in lib/space-city/habitat/input, and how far out it is a run. */
const STICK_THROW_PX = 64;
const RUN_FROM = 0.8;
/** Where the stick rests when no thumb is on it: from the left edge and up from the bottom (px). */
const STICK_REST = { x: 96, up: 150 } as const;
/** How long the display says the sound has been turned off or on (ms). */
const SOUND_SAID_MS = 1600;

interface HudFrame {
  /** Degrees clockwise from down-valley. */
  heading: number;
  u: number;
  v: number;
  stick: HabitatHudLive['stick'];
  /** The display's own box on the page (px). */
  left: number;
  top: number;
  height: number;
}

type Paint = (frame: HudFrame) => void;
type Stage = RefObject<Set<Paint> | null>;

/** Run `paint` on every frame of the display's loop, always with its newest closure. */
function usePaint(stage: Stage, paint: Paint) {
  const latest = useRef(paint);
  useEffect(() => {
    latest.current = paint;
  });
  useEffect(() => {
    const paints = (stage.current ??= new Set());
    const run: Paint = (frame) => latest.current(frame);
    paints.add(run);
    return () => {
      paints.delete(run);
    };
  }, [stage]);
}

function mediaStore(query: string) {
  return {
    subscribe(changed: () => void) {
      const media = window.matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    now: () => window.matchMedia(query).matches
  };
}

// Phones are told by their pointer, not their width: a narrow window on a desktop still has a mouse.
const COARSE = mediaStore('(pointer: coarse)');
// Wide enough for the compass to sit in the middle of the top edge, clear of the app's views in the corner.
const WIDE = mediaStore('(min-width: 1200px)');
const STILL = mediaStore('(prefers-reduced-motion: reduce)');
const never = () => false;
const useMedia = (media: ReturnType<typeof mediaStore>) => useSyncExternalStore(media.subscribe, media.now, never);

const MARKS = compassMarks(90);
const LANDMARK_ICON: Record<Landmark['id'], typeof Sun> = { fall: Waves, pavilion: Columns, arrival: Flag };
const xy: [number, number] = [0, 0];

/** Press a key the walk listens for on the window (lib/space-city/habitat/input, components/habitat-walk). */
const pressKey = (type: 'keydown' | 'keyup', code: string, key: string) => window.dispatchEvent(new KeyboardEvent(type, { code, key, bubbles: true }));

function Compass({ stage, compact }: { stage: Stage; compact: boolean }) {
  const { width, pxPerDeg } = compact ? COMPASS.compact : COMPASS.wide;
  const strip = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const figures = useRef<HTMLSpanElement>(null);
  const pins = useRef<(HTMLSpanElement | null)[]>([]);
  const drawn = useRef({ x: NaN, deg: -1, facing: -2, metres: -1, name: '', pins: LANDMARKS.map(() => ({ x: NaN, shown: -1 })) });

  usePaint(stage, (f) => {
    const d = drawn.current;
    const x = Math.round(-f.heading * pxPerDeg * 2) / 2;
    if (x !== d.x && strip.current) {
      strip.current.style.transform = `translate3d(${x}px,0,0)`;
      d.x = x;
    }

    // The landmarks slide along the strip by their own bearings from where the visitor stands.
    let facing = -1;
    let nearest = FACING_DEG;
    let metres = 0;
    for (let i = 0; i < LANDMARKS.length; i++) {
      const mark = LANDMARKS[i];
      const far = Math.hypot(mark.u - f.u, mark.v - f.v);
      const turn = turnTo(f.heading, headingTo(f.u, f.v, mark.u, mark.v));
      const px = Math.round(turn * pxPerDeg * 2) / 2;
      const shown = far > AT_LANDMARK_M && Math.abs(px) < width / 2 - 12 ? 1 : 0;
      if (shown && Math.abs(turn) < nearest) {
        nearest = Math.abs(turn);
        facing = i;
        metres = Math.round(far);
      }
      const pin = pins.current[i];
      const was = d.pins[i];
      if (!pin) continue;
      if (shown && px !== was.x) {
        pin.style.transform = `translate3d(${px}px,0,0)`;
        was.x = px;
      }
      if (shown !== was.shown) {
        pin.style.opacity = shown ? '1' : '0';
        was.shown = shown;
      }
    }

    // Under the strip: the landmark faced and how far it is, or else the way faced, in words.
    if (words.current && (facing !== d.facing || (facing >= 0 && metres !== d.metres) || (facing < 0 && bearingName(f.heading) !== d.name))) {
      d.facing = facing;
      d.metres = metres;
      d.name = bearingName(f.heading);
      words.current.textContent = facing >= 0 ? `${LANDMARKS[facing].name} · ${formatDistance(metres)}` : d.name;
      for (let i = 0; i < pins.current.length; i++) pins.current[i]?.setAttribute('data-faced', i === facing ? '1' : '0');
    }
    const deg = Math.round(f.heading) % 360;
    if (deg !== d.deg && figures.current) {
      figures.current.textContent = headingFigures(deg);
      d.deg = deg;
    }
  });

  return (
    <div className={`absolute left-1/2 -translate-x-1/2 overflow-hidden ${compact ? 'top-[4.25rem]' : 'top-3'} ${GLASS}`} style={{ width }} aria-hidden>
      <div className="relative h-[31px] [mask-image:linear-gradient(90deg,transparent,#000_15%,#000_85%,transparent)]">
        <div ref={strip} className="absolute left-1/2 top-0 h-full will-change-transform">
          {MARKS.map((m) => (
            <div key={m.deg} className="absolute top-0 flex -translate-x-1/2 flex-col items-center" style={{ left: m.deg * pxPerDeg }}>
              <span className={m.size === 'bearing' ? 'h-[9px] w-px bg-white/85' : m.size === 'half' ? 'h-[7px] w-px bg-white/45' : 'h-1 w-px bg-white/30'} />
              {m.label && (
                <span className="mt-[7px] whitespace-nowrap text-[9.5px] font-medium uppercase leading-none tracking-[0.16em] text-gray-100">{m.label}</span>
              )}
            </div>
          ))}
          {[0, 360].map((turn) => (
            <Sun
              key={turn}
              className="absolute top-[2px] h-[11px] w-[11px] -translate-x-1/2 text-[#ffd98a]"
              style={{ left: (SUN_HEADING + turn) * pxPerDeg }}
              strokeWidth={2.2}
            />
          ))}
        </div>
        {LANDMARKS.map((mark, i) => {
          const Icon = LANDMARK_ICON[mark.id];
          return (
            <span
              key={mark.id}
              ref={(el) => {
                pins.current[i] = el;
              }}
              className="absolute left-1/2 top-[1px] -ml-[7px] flex h-[14px] w-[14px] items-center justify-center rounded-full border border-[#4db8ff]/60 bg-black/80 text-[#4db8ff] opacity-0 transition-[opacity,border-color,color] duration-200 will-change-transform data-[faced='1']:border-white data-[faced='1']:text-white motion-reduce:transition-none"
            >
              <Icon className="h-[8px] w-[8px]" strokeWidth={2.4} />
            </span>
          );
        })}
      </div>
      {/* The way faced: a caret on the strip's lower edge, clear of the landmarks riding along its top. */}
      <span className="absolute left-1/2 top-[26px] h-0 w-0 -translate-x-1/2 border-x-[4px] border-b-[5px] border-x-transparent border-b-[#4db8ff]" />
      <div className="relative flex h-[19px] items-center justify-center border-t border-white/10 text-[11px] leading-none">
        <span ref={words} className="whitespace-nowrap text-gray-200" />
        <span ref={figures} className="absolute right-2.5 font-mono text-[10px] tabular-nums text-[#4db8ff]" />
      </div>
    </div>
  );
}

function PlanMap({ stage, pxPerM, small }: { stage: Stage; pxPerM: number; small?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const arrow = useRef<HTMLDivElement>(null);
  const drawn = useRef({ x: NaN, y: NaN, heading: NaN });
  const [inked, setInked] = useState(false);
  const cone = useId();

  // The plan's picture is made once for the whole session, a few milliseconds at a time.
  useEffect(() => {
    const raster = planRaster();
    let timer = 0;
    const slice = () => {
      if (!raster.work(SLICE_MS)) {
        timer = window.setTimeout(slice, 0);
        return;
      }
      const ctx = canvas.current?.getContext('2d');
      if (!ctx) return;
      ctx.putImageData(new ImageData(raster.data, raster.cols, raster.rows), 0, 0);
      setInked(true);
    };
    timer = window.setTimeout(slice, 0);
    return () => window.clearTimeout(timer);
  }, []);

  usePaint(stage, (f) => {
    const d = drawn.current;
    planXY(f.u, f.v, xy);
    const x = Math.round(xy[0] * pxPerM * 4) / 4;
    const y = Math.round(xy[1] * pxPerM * 4) / 4;
    const heading = Math.round(f.heading * 2) / 2;
    if (!arrow.current || (x === d.x && y === d.y && heading === d.heading)) return;
    arrow.current.style.transform = `translate3d(${x}px,${y}px,0) rotate(${heading}deg)`;
    d.x = x;
    d.y = y;
    d.heading = heading;
  });

  const reach = small ? 20 : 30;
  // The view's wedge: 64° wide, as far as `reach` pixels.
  const wedgeX = (reach * Math.sin((32 * Math.PI) / 180)).toFixed(1);
  const wedgeY = (-reach * Math.cos((32 * Math.PI) / 180)).toFixed(1);
  return (
    <div className="relative shrink-0" style={{ width: PLAN.cols * pxPerM, height: PLAN.rows * pxPerM }}>
      <canvas
        ref={canvas}
        width={PLAN.cols}
        height={PLAN.rows}
        className={`h-full w-full ${FADE} ${inked ? 'opacity-100' : 'opacity-0'}`}
      />
      <div ref={arrow} className="absolute left-0 top-0 h-0 w-0 will-change-transform">
        <svg className="absolute overflow-visible" width="1" height="1" viewBox="0 0 1 1">
          <defs>
            <radialGradient id={cone} cx="0" cy="0" r={reach} gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor={ACCENT} stopOpacity="0.6" />
              <stop offset="1" stopColor={ACCENT} stopOpacity="0" />
            </radialGradient>
          </defs>
          <path d={`M0 0 L-${wedgeX} ${wedgeY} A${reach} ${reach} 0 0 1 ${wedgeX} ${wedgeY} Z`} fill={`url(#${cone})`} />
          <path
            d={small ? 'M0 -5.5 L4 4.5 L0 2.4 L-4 4.5 Z' : 'M0 -7 L5 5.6 L0 3 L-5 5.6 Z'}
            fill={ACCENT}
            stroke="#fff"
            strokeWidth="1.1"
            strokeLinejoin="round"
            style={{ filter: 'drop-shadow(0 0 2px rgba(0,0,0,0.85))' }}
          />
        </svg>
      </div>
    </div>
  );
}

const KEY_CAP =
  'inline-flex h-[1.45em] min-w-[1.45em] items-center justify-center rounded-[5px] border px-[0.4em] font-sans text-[0.85em] font-medium leading-none';

/** A line of hints, or (stacked) one under another: each key as a cap, then what it does. */
function Hints({ hints, stacked, small, quiet }: { hints: readonly Hint[]; stacked?: boolean; small?: boolean; quiet?: boolean }) {
  const cap = quiet
    ? `${KEY_CAP} border-white/20 bg-white/[0.07] text-gray-100`
    : `${KEY_CAP} border-white/25 bg-white/10 text-white shadow-[inset_0_-1px_0_rgba(255,255,255,0.2)]`;
  return (
    <ul
      className={`flex ${quiet ? 'text-gray-300' : 'text-gray-200'} ${small ? 'text-[11px]' : quiet ? 'text-[12px]' : 'text-[13px]'} ${
        stacked ? 'flex-col items-center gap-2' : 'flex-wrap items-center justify-center gap-x-2.5 gap-y-2'
      }`}
    >
      {hints.map((hint, i) => (
        <li key={hint.does} className="flex items-center gap-1.5 whitespace-nowrap">
          {!stacked && i > 0 && (
            <span className="mr-1 text-gray-500" aria-hidden>
              ·
            </span>
          )}
          {hint.keys.map((key, k) => (
            <Fragment key={key}>
              {hint.or && k > 0 && <span className="text-gray-400">or</span>}
              <kbd className={cap}>{key}</kbd>
            </Fragment>
          ))}
          <span>{hint.does}</span>
        </li>
      ))}
    </ul>
  );
}

function Veil({ phase, touch, compact, showBuilding }: { phase: HudPhase; touch: boolean; compact: boolean; showBuilding: boolean }) {
  const building = phase === 'building' && showBuilding;
  const up = building || phase === 'start';
  return (
    <>
      <div className={`absolute inset-0 transition-opacity duration-700 ease-out motion-reduce:transition-none ${up ? 'opacity-100' : 'opacity-0'}`} aria-hidden={!up}>
        {/* Black while there is nothing to see yet, then only a soft shade behind the words (over the black it would only band). */}
        <div className={`absolute inset-0 bg-[#04070b] transition-opacity duration-700 motion-reduce:transition-none ${building ? 'opacity-100' : 'opacity-0'}`} />
        <div
          className={`absolute inset-0 bg-[radial-gradient(ellipse_70%_60%_at_50%_50%,rgba(3,7,12,0.66)_0%,rgba(3,7,12,0.4)_55%,rgba(3,7,12,0.22)_100%)] transition-opacity duration-700 motion-reduce:transition-none ${
            building ? 'opacity-0' : 'opacity-100'
          }`}
        />
        <div className="absolute inset-x-0 top-1/2 flex -translate-y-1/2 flex-col items-center px-6 text-center [text-shadow:0_1px_12px_rgba(0,0,0,0.55)]">
          <div className="text-[11px] font-medium uppercase tracking-[0.32em] text-[#4db8ff]">{PLACE.city}</div>
          <h1 className={`mt-3 font-extralight leading-none tracking-tight text-white ${compact ? 'text-[2.6rem]' : 'text-6xl'}`}>{PLACE.name}</h1>
          <p className="mt-3 text-[13px] text-gray-300">{PLACE.about}</p>
          <div className="my-5 h-px w-16 bg-white/25" />
          <div className="grid justify-items-center">
            <p
              className={`flex items-center gap-2 text-[13px] text-gray-300 [grid-area:1/1] ${FADE} ${building ? 'opacity-100' : 'opacity-0'}`}
              aria-hidden={!building}
            >
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#4db8ff] motion-reduce:animate-none" />
              Building the park…
            </p>
            <div className={`flex flex-col items-center gap-2.5 [grid-area:1/1] ${FADE} ${building ? 'opacity-0' : 'opacity-100'}`} aria-hidden={building}>
              {touch ? (
                <Hints hints={TOUCH_HINTS} stacked={compact} />
              ) : (
                <>
                  {MOUSE_ROWS.map((row, i) => (
                    <Hints key={i} hints={row} stacked={compact} />
                  ))}
                  {/* A controller needs no clicking to start: its own row, quieter, for whoever has one in hand. */}
                  {!compact && (
                    <div className="mt-3 flex items-center gap-2.5">
                      <Gamepad2 className="h-4 w-4 shrink-0 text-gray-300" strokeWidth={1.8} aria-label="With a controller" />
                      <Hints hints={PAD_HINTS} quiet />
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Once let go, the mouse is one click from being taken again: the same words, small, under the middle of the view (Esc left out). */}
      <div
        className={`absolute left-1/2 top-[63%] flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-col items-center gap-1.5 px-4 py-2.5 ${GLASS} ${FADE} ${
          phase === 'released' ? 'opacity-100' : 'opacity-0'
        }`}
        aria-hidden={phase !== 'released'}
      >
        {RELEASED_ROWS.map((row, i) => (
          <Hints key={i} hints={row} small />
        ))}
      </div>
    </>
  );
}

function TouchControls({ stage, withStick }: { stage: Stage; withStick: boolean }) {
  const ring = useRef<HTMLDivElement>(null);
  const nub = useRef<HTMLDivElement>(null);
  const drawn = useRef({ x: NaN, y: NaN, nx: NaN, ny: NaN, on: -1 });

  usePaint(stage, (f) => {
    if (!ring.current || !nub.current) return;
    const d = drawn.current;
    const s = f.stick;
    // Under the thumb while it is down; back in its corner when it lifts.
    const x = s ? s.x - f.left : STICK_REST.x;
    const y = s ? s.y - f.top : f.height - STICK_REST.up;
    const nx = x + (s ? s.dx : 0);
    const ny = y + (s ? s.dy : 0);
    const on = !s ? 0 : Math.hypot(s.dx, s.dy) > STICK_THROW_PX * RUN_FROM ? 2 : 1;
    if (x !== d.x || y !== d.y) {
      ring.current.style.transform = `translate3d(${x}px,${y}px,0)`;
      d.x = x;
      d.y = y;
    }
    if (nx !== d.nx || ny !== d.ny) {
      nub.current.style.transform = `translate3d(${nx}px,${ny}px,0)`;
      d.nx = nx;
      d.ny = ny;
    }
    if (on !== d.on) {
      ring.current.dataset.on = String(on);
      nub.current.dataset.on = String(on);
      d.on = on;
    }
  });

  // The walk listens for Space on the window: the button presses that key.
  const press = (down: boolean) => pressKey(down ? 'keydown' : 'keyup', 'Space', ' ');

  return (
    <>
      {withStick && (
        <>
          <div
            ref={ring}
            data-on="0"
            className="absolute left-0 top-0 -ml-16 -mt-16 h-32 w-32 rounded-full border border-white/30 bg-white/[0.05] opacity-40 transition-[opacity,border-color] duration-200 will-change-transform data-[on='1']:opacity-90 data-[on='2']:border-[#4db8ff] data-[on='2']:opacity-100 motion-reduce:transition-none"
            aria-hidden
          />
          <div
            ref={nub}
            data-on="0"
            className="absolute left-0 top-0 -ml-6 -mt-6 h-12 w-12 rounded-full border border-white/40 bg-white/20 opacity-40 shadow-lg shadow-black/40 backdrop-blur-sm transition-[opacity,background-color] duration-200 will-change-transform data-[on='1']:opacity-100 data-[on='2']:bg-[#4db8ff]/50 data-[on='2']:opacity-100 motion-reduce:transition-none"
            aria-hidden
          />
        </>
      )}
      <button
        type="button"
        aria-label="Jump"
        onPointerDown={(e) => {
          e.preventDefault();
          press(true);
        }}
        onPointerUp={() => press(false)}
        onPointerCancel={() => press(false)}
        onPointerLeave={() => press(false)}
        onContextMenu={(e) => e.preventDefault()}
        className="pointer-events-auto absolute bottom-[6.5rem] right-5 flex h-14 w-14 touch-none items-center justify-center rounded-full border border-white/20 bg-black/60 text-gray-100 shadow-2xl shadow-black/50 backdrop-blur-md transition-transform active:scale-95 active:border-[#4db8ff]/70 motion-reduce:transition-none"
      >
        <ChevronsUp className="h-6 w-6" strokeWidth={1.8} />
      </button>
    </>
  );
}

/** One figure of the telemetry line, with the sign that says what it is. */
function Cell({ icon, first, children }: { icon: ReactNode; first?: boolean; children: ReactNode }) {
  return (
    <div className={`flex min-w-0 items-center gap-1.5 ${first ? '' : 'border-l border-white/10 pl-3'}`}>
      <span className="shrink-0 text-gray-500">{icon}</span>
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
}

/** A round glass button in the top right corner, under the app's views. */
const CORNER_BUTTON = `pointer-events-auto flex h-9 items-center justify-center gap-1.5 text-xs text-gray-200 transition-[opacity,transform,border-color,color] hover:border-[#209ce9]/60 hover:text-white active:scale-95 motion-reduce:transition-none ${GLASS}`;

export function HabitatHud({ info, ready, city, onLeave, live, preview, showBuilding = false }: HabitatHudProps) {
  const coarse = useMedia(COARSE);
  const wideScreen = useMedia(WIDE);
  const still = useMedia(STILL);
  const touch = preview?.touch ?? coarse;
  const compact = touch || !wideScreen;

  const [started, setStarted] = useState(false);
  const [hadLock, setHadLock] = useState(false);
  const [followed, setFollowed] = useState<Sight | null>(null);
  // The walk starts with its sound on and M turns it off and on; the display keeps count to say which.
  const [muted, setMuted] = useState(false);
  const [soundSaid, setSoundSaid] = useState(false);
  const engaged = info?.engaged ?? false;
  if (ready && !started && info && (info.destination || hasBegun(info.engaged, info.speed))) setStarted(true);
  const phase = preview?.phase ?? hudPhase({ ready, started, engaged, hadLock, touch });

  const root = useRef<HTMLDivElement>(null);
  const stage: Stage = useRef<Set<Paint> | null>(null);
  const latest = useRef({ info, live, still });
  useEffect(() => {
    latest.current = { info, live, still };
  });

  // A click anywhere is the visitor starting, whether or not the browser hands over the mouse.
  useEffect(() => {
    if (!ready || started) return;
    const begin = () => setStarted(true);
    window.addEventListener('pointerdown', begin);
    return () => window.removeEventListener('pointerdown', begin);
  }, [ready, started]);

  useEffect(() => {
    const locked = () => {
      if (document.pointerLockElement) setHadLock(true);
    };
    document.addEventListener('pointerlockchange', locked);
    return () => document.removeEventListener('pointerlockchange', locked);
  }, []);

  // M, heard as the walk hears it, once the park stands (the walk listens from then on).
  useEffect(() => {
    if (!ready) return;
    let timer = 0;
    const heard = (e: KeyboardEvent) => {
      if (!isMuteKey(e)) return;
      setMuted((was) => !was);
      setSoundSaid(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setSoundSaid(false), SOUND_SAID_MS);
    };
    window.addEventListener('keydown', heard);
    return () => {
      window.removeEventListener('keydown', heard);
      window.clearTimeout(timer);
    };
  }, [ready]);

  // The frame loop: where the visitor faces and stands, eased or exact, handed to whatever follows it.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const paints = (stage.current ??= new Set());
    const frame: HudFrame = { heading: headingOf(PARK.spawn.yaw), u: PARK.spawn.u, v: PARK.spawn.v, stick: null, left: 0, top: 0, height: 0 };
    const measure = () => {
      const box = el.getBoundingClientRect();
      frame.left = box.left;
      frame.top = box.top;
      frame.height = box.height;
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el);

    let raf = 0;
    let last = performance.now();
    let placed = false;
    let sightIn = 0;
    let sightKey: string | null = null;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const { info: report, live: ask, still: snap } = latest.current;
      const exact = ask?.() ?? null;
      if (exact) {
        frame.heading = headingOf(exact.yaw);
        frame.u = exact.u;
        frame.v = exact.v;
        frame.stick = exact.stick;
        placed = true;
      } else if (report) {
        const jump = snap || !placed;
        const k = jump ? 1 : 1 - Math.exp(-dt / EASE_S);
        frame.heading = jump ? headingOf(report.yaw) : easeHeading(frame.heading, headingOf(report.yaw), dt, EASE_S);
        frame.u += (report.u - frame.u) * k;
        frame.v += (report.v - frame.v) * k;
        frame.stick = null;
        placed = true;
      }

      // Four times a second, with the pitch of the view to hand: follow the line of sight over the park itself.
      sightIn -= dt;
      if (sightIn <= 0) {
        sightIn = 0.25;
        if (exact) {
          const sight = sightAlong(exact.u, exact.v, exact.eyeH, exact.yaw, exact.pitch);
          const key = `${sight.what}|${sight.metres === null ? '' : formatDistance(sight.metres)}`;
          if (key !== sightKey) {
            sightKey = key;
            setFollowed(sight);
          }
        } else if (sightKey !== null) {
          sightKey = null;
          setFollowed(null);
        }
      }
      for (const paint of paints) paint(frame);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      resized.disconnect();
    };
  }, [stage]);

  const place = info ? placeAt(info.u, info.v) : '';
  const height = info ? formatHeight(info.h) : '';
  const sight = followed ?? (info ? sightFromHull(info.sees, info.seesM, info.yaw) : null);
  const figures = cityFigures(city);
  const chrome = phase === 'walking' || phase === 'released';
  const leave = !!onLeave && (touch || !engaged);
  const bar = scaleBar(PLAN_PX_PER_M.wide, 48);
  const SoundIcon = muted ? VolumeX : Volume2;
  const sightText = sight && (
    <>
      <span className="text-gray-100">{sight.what}</span>
      {sight.metres !== null && (
        <>
          <span className="text-gray-500"> · </span>
          <span className="tabular-nums text-gray-300">{formatDistance(sight.metres)}</span>
        </>
      )}
    </>
  );

  return (
    <div ref={root} className="pointer-events-none absolute inset-0 z-10 select-none overflow-hidden font-sans text-gray-300">
      <Veil phase={phase} touch={touch} compact={compact} showBuilding={showBuilding} />

      <div className={`absolute inset-0 ${FADE} ${chrome ? 'opacity-100' : 'opacity-0'}`} aria-hidden={!chrome}>
        <Compass stage={stage} compact={compact} />

        {compact ? (
          <>
            <div className={`absolute left-3 top-[8.25rem] flex max-w-[calc(100%-1.5rem)] items-center gap-2.5 p-1.5 pr-3 ${GLASS}`}>
              <PlanMap stage={stage} pxPerM={PLAN_PX_PER_M.compact} small />
              <div className="flex w-[11.25rem] min-w-0 flex-col gap-[3px] text-[11px] leading-tight">
                <div className="truncate text-[13px] font-medium text-white">{place || ' '}</div>
                <div className="truncate">
                  <span className="tabular-nums text-gray-100">{height}</span> <span className="text-gray-400">above the valley floor</span>
                </div>
                <div className="truncate">{sightText ?? ' '}</div>
              </div>
            </div>
            <div className={`absolute bottom-3 left-1/2 w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 px-3 py-1.5 text-center text-[10.5px] leading-snug tabular-nums text-gray-400 ${GLASS}`}>
              <div>{figures.fixed.join(' · ')}</div>
              {figures.moving.length > 0 && <div className="text-gray-500">{figures.moving.join(' · ')}</div>}
            </div>
          </>
        ) : (
          <>
            <div className={`absolute bottom-4 left-4 p-1.5 ${GLASS}`}>
              <PlanMap stage={stage} pxPerM={PLAN_PX_PER_M.wide} />
              <div className="flex items-center justify-between px-1 pb-0.5 pt-1.5 text-[10px] leading-none text-gray-400">
                <span className="flex items-center gap-1.5">
                  <span className="h-[5px] border-x border-b border-white/60" style={{ width: bar.px }} />
                  <span className="tabular-nums">{bar.metres} m</span>
                </span>
                <span className="flex items-center gap-1">
                  <Sun className="h-2.5 w-2.5 text-[#ffd98a]" strokeWidth={2.2} />
                  sunward ↑
                </span>
              </div>
            </div>
            <div className={`absolute bottom-4 left-1/2 w-[37rem] -translate-x-1/2 px-4 py-2 text-xs ${GLASS}`}>
              <div className="grid grid-cols-[9rem_12.75rem_minmax(0,1fr)] items-center">
                <Cell icon={<MapPin className="h-3.5 w-3.5" />} first>
                  <span className="font-medium text-white">{place || ' '}</span>
                </Cell>
                <Cell icon={<ArrowUpFromLine className="h-3.5 w-3.5" />}>
                  <span className="tabular-nums text-gray-100">{height}</span> <span className="text-gray-400">above the valley floor</span>
                </Cell>
                <Cell icon={<Eye className="h-3.5 w-3.5" />}>{sightText ?? ' '}</Cell>
              </div>
              <div className="mt-1.5 flex justify-between gap-4 border-t border-white/10 pt-1.5 text-[11px] tabular-nums text-gray-500">
                <span>{figures.fixed.join(' · ')}</span>
                <span>{figures.moving.join(' · ')}</span>
              </div>
            </div>
          </>
        )}
      </div>

      {/* The middle of the view, marked only while the visitor is steering it. */}
      <span
        className={`absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/80 shadow-[0_0_0_1px_rgba(0,0,0,0.35)] transition-opacity duration-300 motion-reduce:transition-none ${
          engaged && phase === 'walking' ? 'opacity-100' : 'opacity-0'
        }`}
        aria-hidden
      />

      {touch && chrome && <TouchControls stage={stage} withStick={!!live} />}

      {/* Said for a moment when M (or the button on a touch screen) turns the sound off or on, just above the telemetry. */}
      <div
        role="status"
        className={`absolute left-1/2 flex -translate-x-1/2 items-center gap-2 px-3 py-1.5 text-xs text-gray-100 ${compact ? 'bottom-[4.75rem]' : 'bottom-[5.75rem]'} ${GLASS} ${FADE} ${
          soundSaid ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <SoundIcon className={`h-3.5 w-3.5 ${muted ? 'text-gray-400' : 'text-[#4db8ff]'}`} />
        {soundWords(muted)}
      </div>

      {/* Under the app's views in the top right corner: the sound, on a screen without keys, and the way out. */}
      <div className={`absolute right-4 flex flex-col items-end gap-2 ${compact ? 'top-[4.25rem]' : 'top-16'}`}>
        {ready && info && (
          <label className={`${GLASS} pointer-events-auto flex flex-col gap-1 rounded-lg px-3 py-2 text-xs text-white`}>
            <span className="text-[10px] uppercase tracking-widest text-sky-300">Air taxi</span>
            {info.destination ? <span role="status">To {info.destination}</span> :
              <select aria-label="Air taxi destination" value="" className="max-w-44 bg-slate-950 text-white"
                onChange={(e) => pressKey('keydown', 'Digit' + e.target.value, e.target.value)}>
                <option value="" disabled>Choose stop · keys 1–4</option>
                {SKY_STOPS.map((stop, i) => <option key={stop.name} value={i + 1}>{i + 1} · {stop.name}</option>)}
              </select>}
          </label>
        )}
        {touch && chrome && (
          <button
            type="button"
            aria-label={muted ? 'Turn the sound on' : 'Turn the sound off'}
            aria-pressed={muted}
            onClick={() => pressKey('keydown', 'KeyM', 'm')}
            className={`${CORNER_BUTTON} w-9`}
          >
            <SoundIcon className={`h-4 w-4 ${muted ? 'text-gray-400' : 'text-[#209ce9]'}`} />
          </button>
        )}
        {onLeave && (
          <button
            type="button"
            onClick={onLeave}
            aria-label="Leave the park"
            aria-hidden={!leave}
            tabIndex={leave ? 0 : -1}
            className={`${CORNER_BUTTON} ${compact ? 'w-9' : 'px-3'} ${leave ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
          >
            <ArrowLeft className="h-3.5 w-3.5 text-[#209ce9]" />
            {!compact && 'Leave'}
          </button>
        )}
      </div>
    </div>
  );
}

export default HabitatHud;
