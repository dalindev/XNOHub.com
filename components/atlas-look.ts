// Shared first-person controls. Orbit views keep their own target-centred gestures.
export function bindLook(
  canvas: HTMLCanvasElement,
  p: { yaw: number; pitch: number }
) {
  const { yaw, pitch } = p;
  let pointer = -1,
    lastX = 0,
    lastY = 0;
  const down = (e: PointerEvent) => {
    if (pointer !== -1) return;
    pointer = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(pointer);
  };
  const drag = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    // Mouse points the camera. Touch drags the scene under the finger.
    const gain = e.pointerType === 'touch' ? -0.003 : 0.003;
    p.yaw += (e.clientX - lastX) * gain;
    p.pitch = Math.max(
      -1.38,
      Math.min(1.38, p.pitch - (e.clientY - lastY) * gain)
    );
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const stop = (e: PointerEvent) => {
    if (e.pointerId === pointer) pointer = -1;
  };

  const home = () => {
    p.yaw = yaw;
    p.pitch = pitch;
  };
  const cancel = () => {
    pointer = -1;
  };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', drag);
  canvas.addEventListener('lostpointercapture', stop);
  canvas.addEventListener('dblclick', home);
  window.addEventListener('blur', cancel);
  return () => {
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', drag);
    canvas.removeEventListener('lostpointercapture', stop);
    canvas.removeEventListener('dblclick', home);
    window.removeEventListener('blur', cancel);
  };
}
