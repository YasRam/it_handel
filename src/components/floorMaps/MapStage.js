import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DeviceIcon } from './icons';
import { clamp01, round4 } from './model';

/**
 * The drawing with device icons on top.
 * - drag empty space to pan (or draw a selection box in "select" mode / with Shift)
 * - click an icon to select it; Shift/Ctrl/Cmd + click adds or removes it
 * - drag a selected icon: every selected icon moves with it
 * - wheel or the +/- buttons zoom
 */
function MapStage({
  imageUrl, width, height, devices, names, selected, related, dimmed,
  canEdit, mode, placing, showLabels, iconScale, onSelect, onMove, onPlace, t,
}) {
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const [view, setView] = useState({ k: 1, tx: 0, ty: 0, w: 0, h: 0 });
  const [drag, setDrag] = useState(null); // { dx, dy } in map fractions while dragging icons
  const [box, setBox] = useState(null); // selection rectangle in stage pixels
  const ptr = useRef(null);

  const fit = useCallback(() => {
    const el = stageRef.current;
    if (!el || !width || !height) return;
    const sw = el.clientWidth;
    const sh = el.clientHeight;
    const w = Math.min(sw, sh * (width / height)) || sw;
    const h = w * (height / width);
    setView({ k: 1, tx: (sw - w) / 2, ty: (sh - h) / 2, w, h });
  }, [width, height]);

  useLayoutEffect(() => { fit(); }, [fit, imageUrl]);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined' || !stageRef.current) return undefined;
    const ro = new ResizeObserver(() => fit());
    ro.observe(stageRef.current);
    return () => ro.disconnect();
  }, [fit]);

  const zoomAt = (factor, px, py) => setView((v) => {
    const k = Math.min(10, Math.max(0.5, v.k * factor));
    return { ...v, k, tx: px - ((px - v.tx) * k) / v.k, ty: py - ((py - v.ty) * k) / v.k };
  });

  // Non-passive wheel listener so the page does not scroll while zooming.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const toFraction = (clientX, clientY) => {
    const r = canvasRef.current.getBoundingClientRect();
    return [clamp01((clientX - r.left) / r.width), clamp01((clientY - r.top) / r.height)];
  };

  const onPointerDown = (e) => {
    if (e.button > 0 || e.target.closest('button')) return;
    const pin = e.target.closest('[data-device]');
    const additive = e.shiftKey || e.ctrlKey || e.metaKey || mode === 'box';
    const p = { x: e.clientX, y: e.clientY, view, moved: false, kind: 'pan' };
    if (pin && !placing) {
      const id = Number(pin.dataset.device);
      let next = new Set(selected);
      if (additive) {
        if (next.has(id)) p.toggleOff = id;
        else next.add(id);
      } else if (!next.has(id)) next = new Set([id]);
      else p.single = id;
      onSelect(next);
      p.kind = canEdit ? 'drag' : 'click';
      p.ids = [...next];
    } else if (!placing && (mode === 'box' || e.shiftKey)) {
      const r = stageRef.current.getBoundingClientRect();
      p.kind = 'box';
      p.add = e.shiftKey || e.ctrlKey || e.metaKey;
      p.sx = e.clientX - r.left;
      p.sy = e.clientY - r.top;
    }
    ptr.current = p;
    stageRef.current.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e) => {
    const p = ptr.current;
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) < 4) return;
    p.moved = true;
    if (p.kind === 'drag') {
      const r = canvasRef.current.getBoundingClientRect();
      setDrag({ dx: dx / r.width, dy: dy / r.height });
    } else if (p.kind === 'box') {
      const r = stageRef.current.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      setBox({ x: Math.min(x, p.sx), y: Math.min(y, p.sy), w: Math.abs(x - p.sx), h: Math.abs(y - p.sy) });
    } else if (p.kind === 'pan') {
      setView({ ...p.view, tx: p.view.tx + dx, ty: p.view.ty + dy });
    }
  };

  const onPointerUp = (e) => {
    const p = ptr.current;
    ptr.current = null;
    if (!p) return;
    if (p.kind === 'drag' && p.moved && drag) {
      const byId = Object.fromEntries(devices.map((d) => [d.id, d]));
      const changes = p.ids.filter((id) => byId[id]).map((id) => ({
        device_id: id,
        x: round4(clamp01(byId[id].map_x + drag.dx)),
        y: round4(clamp01(byId[id].map_y + drag.dy)),
      }));
      setDrag(null);
      if (changes.length) onMove(changes);
      return;
    }
    setDrag(null);
    if (p.kind === 'drag' || p.kind === 'click') {
      if (p.toggleOff) onSelect(new Set([...selected].filter((id) => id !== p.toggleOff)));
      else if (p.single) onSelect(new Set([p.single]));
      return;
    }
    if (p.kind === 'box') {
      setBox(null);
      if (p.moved) {
        const sr = stageRef.current.getBoundingClientRect();
        const r = { x0: Math.min(p.sx, e.clientX - sr.left), x1: Math.max(p.sx, e.clientX - sr.left), y0: Math.min(p.sy, e.clientY - sr.top), y1: Math.max(p.sy, e.clientY - sr.top) };
        const next = p.add ? new Set(selected) : new Set();
        devices.forEach((d) => {
          const cx = view.tx + d.map_x * view.w * view.k;
          const cy = view.ty + d.map_y * view.h * view.k;
          if (cx >= r.x0 && cx <= r.x1 && cy >= r.y0 && cy <= r.y1) next.add(d.id);
        });
        onSelect(next);
        return;
      }
    }
    if (!p.moved) {
      if (placing) onPlace(...toFraction(e.clientX, e.clientY));
      else if (selected.size) onSelect(new Set());
    }
  };

  const one = selected.size === 1 ? devices.find((d) => selected.has(d.id)) : null;
  const pos = (d) => {
    const moving = drag && selected.has(d.id);
    return { x: moving ? clamp01(d.map_x + drag.dx) : d.map_x, y: moving ? clamp01(d.map_y + drag.dy) : d.map_y };
  };
  const pinSize = Math.max(14, view.w * 0.027 * iconScale);

  return (
    <div
      ref={stageRef}
      className={`fm-stage${placing ? ' is-placing' : ''}${mode === 'box' ? ' is-box' : ''}${showLabels ? ' show-labels' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => { ptr.current = null; setDrag(null); setBox(null); }}
      data-testid="map-stage"
    >
      <div
        ref={canvasRef}
        className="fm-canvas"
        style={{ width: view.w, height: view.h, transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.k})`, '--ps': `${pinSize}px` }}
      >
        {imageUrl && <img src={imageUrl} alt="" draggable="false" />}
        {one && !drag && (
          <svg className="fm-links" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {devices.filter((d) => related.has(d.id)).map((d) => (
              <line key={d.id} x1={one.map_x * 100} y1={one.map_y * 100} x2={d.map_x * 100} y2={d.map_y * 100} />
            ))}
          </svg>
        )}
        {devices.map((d) => {
          const { x, y } = pos(d);
          const cls = ['fm-pin', `st-${d.status}`];
          if (selected.has(d.id)) cls.push('is-sel');
          if (related.has(d.id)) cls.push('is-rel');
          if (dimmed.has(d.id)) cls.push('is-dim');
          return (
            <div
              key={d.id}
              className={cls.join(' ')}
              style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
              data-device={d.id}
              role="button"
              tabIndex={0}
              aria-pressed={selected.has(d.id)}
              aria-label={d.open_tickets > 0 ? `${names[d.id]} · ${t('maps.openTickets', { n: d.open_tickets })}` : names[d.id]}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(new Set([d.id])); }
              }}
            >
              <DeviceIcon device={d} />
              {d.open_tickets > 0 && <span className="fm-pin-tk" aria-hidden="true">{d.open_tickets}</span>}
              <span className="fm-pin-name">{names[d.id]}</span>
            </div>
          );
        })}
      </div>
      {box && <div className="fm-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
      <div className="fm-zoom">
        <button type="button" onClick={() => zoomAt(1.3, stageRef.current.clientWidth / 2, stageRef.current.clientHeight / 2)} aria-label={t('maps.zoomIn')}>+</button>
        <button type="button" onClick={() => zoomAt(1 / 1.3, stageRef.current.clientWidth / 2, stageRef.current.clientHeight / 2)} aria-label={t('maps.zoomOut')}>−</button>
        <button type="button" onClick={fit} aria-label={t('maps.fit')}>⤢</button>
      </div>
    </div>
  );
}

export default MapStage;
