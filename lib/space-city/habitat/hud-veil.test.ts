import { describe, expect, it } from 'vitest';
import {
  MOUSE_HINTS,
  MOUSE_ROWS,
  PAD_HINTS,
  RELEASED_ROWS,
  TOUCH_HINTS,
  hasBegun,
  hintLine,
  hintWords,
  hudPhase,
  isMuteKey,
  soundWords,
  type VeilFacts
} from './hud-veil';
import { WALK } from './walker';

const facts = (over: Partial<VeilFacts>): VeilFacts => ({ ready: true, started: false, engaged: false, hadLock: false, touch: false, ...over });
const key = (code: string, over: Partial<Pick<KeyboardEvent, 'repeat' | 'metaKey' | 'ctrlKey' | 'altKey'>> = {}) => ({
  code,
  repeat: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...over
});

describe('the veil over the view', () => {
  it('shows the park being built until it is ready, whatever else is true', () => {
    expect(hudPhase(facts({ ready: false }))).toBe('building');
    expect(hudPhase(facts({ ready: false, started: true, engaged: true, hadLock: true }))).toBe('building');
  });

  it('waits at the start until the visitor does something', () => {
    expect(hudPhase(facts({}))).toBe('start');
    expect(hudPhase(facts({ touch: true }))).toBe('start');
  });

  it('gets out of the way once the mouse is taken', () => {
    expect(hudPhase(facts({ started: true, engaged: true, hadLock: true }))).toBe('walking');
  });

  it('comes back, smaller, when the mouse is let go', () => {
    expect(hudPhase(facts({ started: true, engaged: false, hadLock: true }))).toBe('released');
  });

  it('stays away where the mouse was never taken: keys and dragging are walking too', () => {
    expect(hudPhase(facts({ started: true, engaged: false, hadLock: false }))).toBe('walking');
  });

  it('never comes back on a touch screen, where fingers lift all the time', () => {
    expect(hudPhase(facts({ started: true, engaged: false, touch: true }))).toBe('walking');
    expect(hudPhase(facts({ started: true, engaged: false, hadLock: true, touch: true }))).toBe('walking');
  });

  it('counts taking the controls or walking as having begun, but not standing', () => {
    expect(hasBegun(true, 0)).toBe(true);
    expect(hasBegun(false, WALK.walkMs)).toBe(true);
    expect(hasBegun(false, 0)).toBe(false);
    expect(hasBegun(false, 0.05)).toBe(false);
  });
});

describe('the words that say how to move', () => {
  it('say it in one line for a mouse and keys, looking closer and the sound included', () => {
    expect(hintLine(MOUSE_HINTS)).toBe(
      'Click to look around · W A S D to walk · Shift to run · Space to jump · Right button or Z to look closer · M to mute · Esc to release'
    );
  });

  it('put getting about in the first row and the rest in the second', () => {
    expect(MOUSE_ROWS.map((row) => row.length)).toEqual([4, 3]);
    expect(hintLine(MOUSE_ROWS[0])).toBe('Click to look around · W A S D to walk · Shift to run · Space to jump');
  });

  it('join keys pressed together with spaces, and alternatives with "or"', () => {
    expect(hintWords({ keys: ['W', 'A', 'S', 'D'], does: 'to walk' })).toBe('W A S D to walk');
    expect(hintWords({ keys: ['Right button', 'Z'], or: true, does: 'to look closer' })).toBe('Right button or Z to look closer');
  });

  it('leave out Esc once the mouse has been let go', () => {
    expect(hintLine(RELEASED_ROWS.flat())).toBe(
      'Click to look around · W A S D to walk · Shift to run · Space to jump · Right button or Z to look closer · M to mute'
    );
  });

  it('explain a game controller as most games have it', () => {
    expect(hintLine(PAD_HINTS)).toBe(
      'Left stick to walk, pressed in to run · Right stick to look around · A to jump · Left trigger to look closer'
    );
  });

  it('explain the two thumbs on a touch screen', () => {
    expect(hintLine(TOUCH_HINTS)).toBe('Left thumb to walk, pushed far to run · Right thumb to look around · Tap to jump');
  });
});

describe('the sound', () => {
  it('is turned off and on by M alone, as the walk has it, and not by M held down or with another key', () => {
    expect(isMuteKey(key('KeyM'))).toBe(true);
    expect(isMuteKey(key('KeyM', { repeat: true }))).toBe(false);
    expect(isMuteKey(key('KeyM', { ctrlKey: true }))).toBe(false);
    expect(isMuteKey(key('KeyM', { metaKey: true }))).toBe(false);
    expect(isMuteKey(key('KeyM', { altKey: true }))).toBe(false);
    expect(isMuteKey(key('KeyN'))).toBe(false);
  });

  it('is said to be off or on in two words', () => {
    expect(soundWords(true)).toBe('Sound off');
    expect(soundWords(false)).toBe('Sound on');
  });
});
