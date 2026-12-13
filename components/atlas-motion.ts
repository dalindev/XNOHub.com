const keys = [
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
  'KeyF',
  'Space'
];

export function bindMotion(
  p: { keys: Set<string>; jump: boolean },
  cabin = false
) {
  const reset = () => {
    p.keys.clear();
    p.jump = false;
  };
  const modalFocus = () => {
    if (document.querySelector('dialog[open]')) reset();
  };
  const button = (code: string, on: boolean) => {
    if (on) p.keys.add(code);
    else p.keys.delete(code);
    if (on && (code === 'Space' || (cabin && code === 'KeyF'))) p.jump = true;
  };
  const change = (e: KeyboardEvent) => {
    if (!keys.includes(e.code) || (!cabin && e.code === 'KeyF')) return;
    if (
      e.type === 'keydown' &&
      (e.target instanceof HTMLSelectElement ||
        document.querySelector('dialog[open]') ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey)
    )
      return;
    e.preventDefault();
    if (!e.repeat) button(e.code, e.type === 'keydown');
  };
  const pad = Array.from(
    document.querySelectorAll<HTMLElement>('[data-motion]')
  );
  const press = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    if (e.type === 'pointerdown') el.setPointerCapture(e.pointerId);
    button(el.dataset.motion!, e.type === 'pointerdown');
  };
  for (const el of pad)
    for (const name of ['pointerdown', 'lostpointercapture'] as const)
      el.addEventListener(name, press);

  window.addEventListener('keydown', change);
  window.addEventListener('keyup', change);
  window.addEventListener('blur', reset);
  window.addEventListener('focusin', modalFocus);
  return () => {
    reset();
    for (const el of pad)
      for (const name of ['pointerdown', 'lostpointercapture'] as const)
        el.removeEventListener(name, press);

    window.removeEventListener('keydown', change);
    window.removeEventListener('keyup', change);
    window.removeEventListener('blur', reset);
    window.removeEventListener('focusin', modalFocus);
  };
}
