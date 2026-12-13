// What the display shows over the view before the visitor has the controls
// in hand, and the words it uses to say how to move.
//
//   building   the park is still being made: the place's name over a dark screen
//   start      made, and waiting: the name and how to move, over the view
//   walking    out of the way: only the compass, the plan and the telemetry
//   released   the mouse was taken and has been let go (Esc): a small reminder
//
// On a touch screen there is no mouse to let go, and a finger lifts off the
// glass all the time, so nothing comes back after the start.

export type HudPhase = 'building' | 'start' | 'walking' | 'released';

export interface VeilFacts {
  /** The park is made and drawing. */
  ready: boolean;
  /** The visitor has done something: taken the mouse, touched, clicked or walked. */
  started: boolean;
  /** The mouse is taken, or a finger is down, right now. */
  engaged: boolean;
  /** The mouse has been taken at some point (pointer lock, not a finger). */
  hadLock: boolean;
  /** A touch screen. */
  touch: boolean;
}

export function hudPhase(f: VeilFacts): HudPhase {
  if (!f.ready) return 'building';
  if (!f.started) return 'start';
  if (f.engaged) return 'walking';
  // Walking by keys and dragging to look, where the browser would not hand over the mouse, is still walking.
  return f.hadLock && !f.touch ? 'released' : 'walking';
}

/** Slower than this is standing still (m/s): a walk is 1.6. */
const MOVING_MS = 0.3;

/** Has the visitor begun, going by what the walk reports? */
export const hasBegun = (engaged: boolean, speed: number) => engaged || speed > MOVING_MS;

export interface Hint {
  /** Keys, buttons or gestures, each shown as a key cap. */
  keys: readonly string[];
  /** The keys are alternatives, any one of which will do ("Right button or Z"), not keys used together. */
  or?: boolean;
  /** What they do, read after the keys. */
  does: string;
}

/**
 * How to move with a mouse and keys (lib/space-city/habitat/input), in two
 * rows: getting about first, then looking closer, the sound and letting go.
 */
export const MOUSE_ROWS: readonly (readonly Hint[])[] = [
  [
    { keys: ['Click'], does: 'to look around' },
    { keys: ['W', 'A', 'S', 'D'], does: 'to walk' },
    { keys: ['Shift'], does: 'to run' },
    { keys: ['Space'], does: 'to jump' }
  ],
  [
    { keys: ['Right button', 'Z'], or: true, does: 'to look closer' },
    { keys: ['M'], does: 'to mute' },
    { keys: ['Esc'], does: 'to release' }
  ]
];

/** The same, as one list. */
export const MOUSE_HINTS: readonly Hint[] = MOUSE_ROWS.flat();

/** Once the mouse has been let go, a reminder of how to take it back and carry on: Esc has just been pressed, and is left out. */
export const RELEASED_ROWS: readonly (readonly Hint[])[] = MOUSE_ROWS.map((row) => row.filter((hint) => !hint.keys.includes('Esc')));

/** How to move with a game controller, as in most games: the left stick walks (pressed in, it runs), the right one looks. */
export const PAD_HINTS: readonly Hint[] = [
  { keys: ['Left stick'], does: 'to walk, pressed in to run' },
  { keys: ['Right stick'], does: 'to look around' },
  { keys: ['A'], does: 'to jump' },
  { keys: ['Left trigger'], does: 'to look closer' }
];

/** How to move with two thumbs: the left half of the screen is a stick, the right half looks. */
export const TOUCH_HINTS: readonly Hint[] = [
  { keys: ['Left thumb'], does: 'to walk, pushed far to run' },
  { keys: ['Right thumb'], does: 'to look around' },
  { keys: ['Tap'], does: 'to jump' }
];

/** A hint in plain words: "W A S D to walk", "Right button or Z to look closer". */
export const hintWords = (hint: Hint) => `${hint.keys.join(hint.or ? ' or ' : ' ')} ${hint.does}`;

/** The hints as one line of plain words: "Click to look around · W A S D to walk · …". */
export const hintLine = (hints: readonly Hint[]) => hints.map(hintWords).join(' · ');

/** The key the walk turns the park's sound off and on with (components/habitat-walk): M, on its own, not held down. */
export const isMuteKey = (e: Pick<KeyboardEvent, 'code' | 'repeat' | 'metaKey' | 'ctrlKey' | 'altKey'>) =>
  e.code === 'KeyM' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey;

/** What the display says for a moment when the sound is turned off or on. */
export const soundWords = (muted: boolean) => (muted ? 'Sound off' : 'Sound on');
