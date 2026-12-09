/** Mouse controls for the RTL category strip. Touch uses the browser's native scrolling. */
export function enableCategoryTrackInput(track: HTMLDivElement): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  let drag: { pointerId: number; startX: number; startScroll: number } | undefined;
  let dragged = false;

  track.addEventListener('wheel', (event) => {
    if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? track.clientWidth : 1;
    const min = track.clientWidth - track.scrollWidth;
    const next = Math.min(0, Math.max(min, track.scrollLeft - event.deltaY * unit));
    // The browser can stop a pixel short of the rounded client-width limit.
    if (Math.abs(next - track.scrollLeft) <= 1) return;
    event.preventDefault();
    track.scrollTo({ left: next, behavior: 'instant' });
  }, { passive: false, signal });

  track.addEventListener('pointerdown', (event) => {
    dragged = false;
    if (event.pointerType !== 'mouse' || event.button !== 0 || track.scrollWidth <= track.clientWidth) return;
    drag = { pointerId: event.pointerId, startX: event.clientX, startScroll: track.scrollLeft };
  }, { signal });

  track.addEventListener('pointermove', (event) => {
    if (event.pointerId !== drag?.pointerId) return;
    const delta = event.clientX - drag.startX;
    if (!dragged) {
      if (Math.abs(delta) < 6) return;
      dragged = true;
      track.setPointerCapture(event.pointerId);
      track.dataset.dragging = 'true';
    }
    track.scrollTo({ left: drag.startScroll - delta, behavior: 'instant' });
  }, { signal });

  const endDrag = (event: PointerEvent) => {
    if (event.pointerId !== drag?.pointerId) return;
    drag = undefined;
    delete track.dataset.dragging;
  };
  track.addEventListener('pointerup', endDrag, { signal });
  track.addEventListener('pointercancel', endDrag, { signal });
  track.addEventListener('lostpointercapture', endDrag, { signal });
  track.addEventListener('pointerleave', (event) => {
    if (!dragged) endDrag(event);
  }, { signal });

  track.addEventListener('click', (event) => {
    if (!dragged || event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
    dragged = false;
  }, { capture: true, signal });

  return () => {
    controller.abort();
    delete track.dataset.dragging;
  };
}
