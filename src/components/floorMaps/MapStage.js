import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DeviceIcon } from './icons';
import { clamp01, round4 } from './model';

/**
 * The drawing with device icons on top.
 * - drag empty space to pan (or draw a selection box in "select" mode / with Shift)
 * - click an icon to select it; Shift/Ctrl/Cmd + click adds or removes it
 * - drag a selected icon: every selected icon moves with it
 * - wheel or the +/- buttons zoom
 * Drawings (lines, rectangles, room names) are drawn over the image as SVG. In drawing mode
 * (`tool` set) the mouse draws instead of selecting devices, and clicking a drawing selects it.
 */
function MapStage({
  imageUrl, width, height, devices, names, selected, related, dimmed,
  canEdit, mode, placing, showLabels, iconScale, onSelect, onMove, onPlace, t,
  shapes = [], tool = null, selectedShape = null, onShapeSelect, onShapeCreate, focus = null, color = '#1f6fd1',
}) {
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const [view, setView] = useState({ k: 1, tx: 0, ty: 0, w: 0, h: 0 });
  const [drag, setDrag] = useState(null); // { dx, dy } in map fractions while dragging icons
  const [box, setBox] = useState(null); // selection rectangle in stage pixels
  const [draft, setDraft] = useState(null); // line or rectangle being drawn, in map fractions
  const ptr = useRef(null);

  // A point to keep zoomed in on (a room found by search) until the user moves the map themselves.
  const focusRef = useRef(null);

  const fit = useCallback(() => {
    const el = stageRef.current;
    if (!el || !width || !height) return;
    const sw = el.clientWidth;
    const sh = el.clientHeight;
    const w = Math.min(sw, sh * (width / height)) || sw;
    const h = w * (height / width);
    const f = focusRef.current;
    if (f) {
      const k = 2.5;
      setView({ k, tx: sw / 2 - f.x * w * k, ty: sh / 2 - f.y * h * k, w, h });
      return;
    }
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
      focusRef.current = null;
      const r = el.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Centre and zoom on a point (e.g. a room found by search).
  useEffect(() => {
    focusRef.current = focus;
    if (focus) fit();
  }, [focus, fit]);

  const toFraction = (clientX, clientY) => {
    const r = canvasRef.current.getBoundingClientRect();
    return [clamp01((clientX - r.left) / r.width), clamp01((clientY - r.top) / r.height)];
  };

  const onPointerDown = (e) => {
    if (e.button > 0) return;
    focusRef.current = null;
    if (e.target.closest('button')) return;
    if (tool) {
      const shapeEl = e.target.closest('[data-shape]');
      const [fx, fy] = toFraction(e.clientX, e.clientY);
      const p = { x: e.clientX, y: e.clientY, view, moved: false, kind: 'pan' };
      if (tool === 'select') {
        if (shapeEl) {
          onShapeSelect?.(Number(shapeEl.dataset.shape));
          p.kind = 'click';
        }
      } else if (tool === 'line' || tool === 'rect') {
        p.kind = 'draw';
        p.start = [fx, fy];
      } else if (tool === 'label') {
        p.kind = 'label';
        p.start = [fx, fy];
      }
      ptr.current = p;
      stageRef.current.setPointerCapture?.(e.pointerId);
      return;
    }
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
    if (p.kind === 'draw') {
      let [x, y] = toFraction(e.clientX, e.clientY);
      if (tool === 'line' && e.shiftKey) {
        // Shift keeps the line straight across or straight down.
        if (Math.abs(x - p.start[0]) * view.w > Math.abs(y - p.start[1]) * view.h) y = p.start[1];
        else x = p.start[0];
      }
      setDraft({ kind: tool, a: p.start, b: [x, y] });
    } else if (p.kind === 'drag') {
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
    if (p.kind === 'draw') {
      const d = draft;
      setDraft(null);
      if (!p.moved || !d) return;
      const [x0, y0] = d.a;
      const [x1, y1] = d.b;
      if (Math.hypot((x1 - x0) * view.w, (y1 - y0) * view.h) < 6) return;
      if (d.kind === 'line') onShapeCreate?.({ kind: 'line', points: [[round4(x0), round4(y0)], [round4(x1), round4(y1)]], color });
      else onShapeCreate?.({ kind: 'rect', x: round4(Math.min(x0, x1)), y: round4(Math.min(y0, y1)), w: round4(Math.abs(x1 - x0)), h: round4(Math.abs(y1 - y0)), color });
      return;
    }
    if (p.kind === 'label') {
      if (!p.moved) onShapeCreate?.({ kind: 'label', x: round4(p.start[0]), y: round4(p.start[1]), color });
      return;
    }
    if (tool && p.kind === 'click') return;
    if (tool && p.kind === 'pan') {
      if (!p.moved) onShapeSelect?.(null);
      return;
    }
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
      className={`fm-stage${placing ? ' is-placing' : ''}${mode === 'box' ? ' is-box' : ''}${showLabels ? ' show-labels' : ''}${tool ? ` is-drawing tool-${tool}` : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => { ptr.current = null; setDrag(null); setBox(null); setDraft(null); }}
      data-testid="map-stage"
    >
      <div
        ref={canvasRef}
        className="fm-canvas"
        style={{ width: view.w, height: view.h, transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.k})`, '--ps': `${pinSize}px` }}
      >
        {imageUrl && <img src={imageUrl} alt="" draggable="false" />}
        <ShapeLayer
          shapes={shapes}
          draft={draft}
          width={width}
          height={height}
          selectedShape={selectedShape}
          focusId={focus?.shapeId}
          interactive={tool === 'select'}
          color={color}
        />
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
        <button type="button" onClick={() => { focusRef.current = null; fit(); }} aria-label={t('maps.fit')}>⤢</button>
      </div>
    </div>
  );
}

/** The drawings, in the map's own pixel space so text and shapes scale with zoom. */
function ShapeLayer({ shapes, draft, width, height, selectedShape, focusId, interactive, color }) {
  if (!width || !height || (!shapes.length && !draft)) return null;
  const fs = width * 0.02; // base text size: about 2% of the map width
  const line = (s) => (
    <polyline
      points={s.points.map(([x, y]) => `${x * width},${y * height}`).join(' ')}
      stroke={s.color || color}
      strokeWidth={s.width || 2}
      fill="none"
      vectorEffect="non-scaling-stroke"
      strokeLinecap="round"
    />
  );
  return (
    <svg className={`fm-shapes${interactive ? ' is-interactive' : ''}`} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      {shapes.map((s) => {
        const cls = `fm-shape${s.id === selectedShape ? ' is-sel' : ''}${s.id === focusId ? ' is-focus' : ''}`;
        if (s.kind === 'line') return <g key={s.id} className={cls} data-shape={s.id}>{line(s)}{line({ ...s, color: 'transparent', width: 12 })}</g>;
        if (s.kind === 'rect') {
          return (
            <g key={s.id} className={cls} data-shape={s.id}>
              <rect x={s.x * width} y={s.y * height} width={s.w * width} height={s.h * height} stroke={s.color || color} strokeWidth={s.width || 2} fill="transparent" vectorEffect="non-scaling-stroke" />
            </g>
          );
        }
        return (
          <g key={s.id} className={cls} data-shape={s.id}>
            <text x={s.x * width} y={s.y * height} fontSize={fs * (s.size || 1)} fill={s.color || '#172033'} textAnchor="middle" dominantBaseline="middle">{s.label}</text>
          </g>
        );
      })}
      {draft && draft.kind === 'line' && (
        <line x1={draft.a[0] * width} y1={draft.a[1] * height} x2={draft.b[0] * width} y2={draft.b[1] * height} stroke={color} strokeWidth="2" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
      )}
      {draft && draft.kind === 'rect' && (
        <rect
          x={Math.min(draft.a[0], draft.b[0]) * width}
          y={Math.min(draft.a[1], draft.b[1]) * height}
          width={Math.abs(draft.b[0] - draft.a[0]) * width}
          height={Math.abs(draft.b[1] - draft.a[1]) * height}
          stroke={color}
          strokeWidth="2"
          strokeDasharray="6 4"
          fill="transparent"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

export default MapStage;
