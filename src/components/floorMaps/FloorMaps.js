import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useI18n, typeLabel } from '../../i18n';
import {
  fetchMaps, fetchMap, fetchMapImageUrl, createMap, importMapsPackage, updateMap, deleteMap, saveMapAccess,
  createShape, updateShape, deleteShape, findOnMaps,
  savePositions, createMapDevice, updateMapDevice, createComponent, updateComponent, deleteComponent,
} from '../../api/mapApi';
import { fetchDeviceTypes } from '../../api/deviceTypeApi';
import { fetchAllPlaces, fetchPlaces, createPlace } from '../../api/placeApi';
import { fetchLocations } from '../../api/locationApi';
import { deleteDevice } from '../../api/deviceApi';
import MapStage from './MapStage';
import DevicePanel, { DeviceEditModal } from './DevicePanel';
import { MapFormModal, AccessModal, MoveToMapModal, ConfirmModal, LabelModal } from './MapAdmin';
import { DeviceIcon } from './icons';
import { displayNames, relatedIds, matches, clamp01, round4 } from './model';
import './FloorMaps.css';

const MAP_KEY = 'fm.map';
const DRAW_COLORS = ['#1f6fd1', '#c9362f', '#08795f', '#a86200', '#6247d8', '#172033'];

function FloorMaps({ onError, onTickets }) {
  const { t, lang, dir } = useI18n();
  const { user, isAdmin, isViewer } = useAuth();
  const [maps, setMaps] = useState(null);
  const [mapId, setMapId] = useState(null);
  const [data, setData] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);
  const [types, setTypes] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [mode, setMode] = useState('pan');
  const [showLabels, setShowLabels] = useState(false);
  const [iconScale, setIconScale] = useState(1);
  const [query, setQuery] = useState('');
  const [hiddenTypes, setHiddenTypes] = useState(new Set());
  const [placing, setPlacing] = useState(null);
  const [undo, setUndo] = useState([]);
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('devices');
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  const [drawTool, setDrawTool] = useState(null); // null = normal; 'select' | 'line' | 'rect' | 'label' while drawing
  const [drawColor, setDrawColor] = useState(DRAW_COLORS[0]);
  const [shapeSel, setShapeSel] = useState(null);
  const [focus, setFocus] = useState(null); // { x, y, shapeId } to zoom to
  const [pendingFocus, setPendingFocus] = useState(null); // focus to apply once another map has loaded
  const [findQ, setFindQ] = useState('');
  const [found, setFound] = useState([]);
  const [building, setBuilding] = useState('');

  const fail = useCallback((e) => onError?.(e.message || String(e)), [onError]);
  const say = (msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 5000);
  };

  // ---------- loading ----------
  const loadMaps = useCallback(async (preferId) => {
    try {
      const list = await fetchMaps();
      setMaps(list);
      let stored = null;
      try { stored = Number(window.localStorage.getItem(MAP_KEY)); } catch { /* ignore */ }
      const pick = [preferId, stored].find((id) => id && list.some((m) => m.id === id)) || list[0]?.id || null;
      setMapId(pick);
    } catch (e) {
      fail(e);
      setMaps([]);
    }
  }, [fail]);

  useEffect(() => { loadMaps(); }, [loadMaps]);
  useEffect(() => { fetchDeviceTypes().then(setTypes).catch(fail); }, [fail]);

  const loadMap = useCallback(async (id, keepSelection = false) => {
    if (!id) { setData(null); return; }
    try {
      const d = await fetchMap(id);
      setData(d);
      if (!keepSelection) setSelected(new Set());
    } catch (e) {
      fail(e);
    }
  }, [fail]);

  useEffect(() => {
    if (!mapId) { setData(null); setImageUrl(null); return undefined; }
    try { window.localStorage.setItem(MAP_KEY, String(mapId)); } catch { /* ignore */ }
    let url = null;
    let cancelled = false;
    setHiddenTypes(new Set());
    setShapeSel(null);
    setFocus(null);
    loadMap(mapId, !!placing);
    fetchMapImageUrl(mapId).then((u) => {
      if (cancelled) { URL.revokeObjectURL(u); return; }
      url = u;
      setImageUrl(u);
    }).catch(fail);
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapId]);

  // ---------- derived ----------
  const map = data?.map;
  const canEdit = map?.permission === 'edit' && !isViewer;
  const names = useMemo(() => (data ? displayNames(data.locationDevices, t) : {}), [data, t]);
  const devices = useMemo(() => data?.devices || [], [data]);
  const visible = devices.filter((d) => d.map_x != null && !hiddenTypes.has(d.type));
  const one = selected.size === 1 ? devices.find((d) => selected.has(d.id)) : null;
  const related = useMemo(() => relatedIds(one, devices), [one, devices]);
  const dimmed = useMemo(() => new Set(query ? devices.filter((d) => !selected.has(d.id) && !matches(d, names[d.id], query, t)).map((d) => d.id) : []), [query, devices, names, selected, t]);
  const typeCounts = useMemo(() => devices.reduce((acc, d) => ({ ...acc, [d.type]: (acc[d.type] || 0) + 1 }), {}), [devices]);
  const shapes = useMemo(() => data?.shapes || [], [data]);
  const buildings = useMemo(() => [...new Set((maps || []).map((m) => m.location_name))], [maps]);
  const currentBuilding = building || map?.location_name || buildings[0] || '';
  const buildingMaps = (maps || [])
    .filter((m) => m.location_name === currentBuilding)
    .sort((a, b) => String(a.floor ?? '').localeCompare(String(b.floor ?? ''), undefined, { numeric: true }) || a.name.localeCompare(b.name));

  // Once the map picked from search results has loaded, zoom to the room.
  useEffect(() => {
    if (pendingFocus && data?.map?.id === pendingFocus.mapId) {
      setFocus({ ...pendingFocus, key: Date.now() });
      setPendingFocus(null);
    }
  }, [data, pendingFocus]);

  // Room search across all maps (debounced).
  useEffect(() => {
    const q = findQ.trim();
    if (q.length < 2) { setFound([]); return undefined; }
    const timer = setTimeout(() => { findOnMaps(q).then(setFound).catch(() => setFound([])); }, 250);
    return () => clearTimeout(timer);
  }, [findQ]);

  const goToFound = (r) => {
    setFindQ('');
    setFound([]);
    setBuilding(r.location_name);
    const target = { x: r.x, y: r.y, shapeId: r.shape_id, mapId: r.map_id };
    if (r.map_id === mapId) setFocus({ ...target, key: Date.now() });
    else { setPendingFocus(target); setMapId(r.map_id); }
  };

  const setShapes = (fn) => setData((prev) => prev && ({ ...prev, shapes: fn(prev.shapes || []) }));
  const addShape = async (shape) => {
    if (shape.kind === 'label') { setModal({ kind: 'label', shape }); return; }
    try {
      const created = await createShape(map.id, shape);
      setShapes((list) => [...list, created]);
    } catch (e) { fail(e); }
  };
  const saveLabel = async (text, size) => {
    const { shape } = modal;
    try {
      if (shape.id) {
        const saved = await updateShape(map.id, shape.id, { text, size });
        setShapes((list) => list.map((x) => (x.id === saved.id ? saved : x)));
      } else {
        const created = await createShape(map.id, { ...shape, text, size });
        setShapes((list) => [...list, created]);
      }
      setModal(null);
    } catch (e) { fail(e); }
  };
  const removeShape = async (id) => {
    try {
      await deleteShape(map.id, id);
      setShapes((list) => list.filter((x) => x.id !== id));
      setShapeSel(null);
    } catch (e) { fail(e); }
  };
  const selectedShapeObj = shapes.find((x) => x.id === shapeSel) || null;

  const showOnly = (type) => setHiddenTypes(new Set(Object.keys(typeCounts).filter((x) => x !== type)));

  const patchDevices = (changes) => setData((prev) => prev && ({
    ...prev,
    devices: prev.devices.map((d) => (changes[d.id] ? { ...d, ...changes[d.id] } : d)),
  }));

  // ---------- actions ----------
  const move = async (positions, recordUndo = true) => {
    const before = positions.map((p) => {
      const d = devices.find((x) => x.id === p.device_id);
      return { device_id: p.device_id, x: d?.map_x ?? null, y: d?.map_y ?? null };
    });
    patchDevices(Object.fromEntries(positions.map((p) => [p.device_id, { map_x: p.x, map_y: p.y }])));
    try {
      await savePositions(map.id, positions);
      if (recordUndo) setUndo((u) => [...u.slice(-29), { mapId: map.id, positions: before }]);
      say(positions.length > 1 ? t('maps.movedMany', { n: positions.length }) : t('maps.movedOne'));
    } catch (e) {
      fail(e);
      loadMap(map.id, true);
    }
  };

  const doUndo = async () => {
    const last = undo[undo.length - 1];
    if (!last) return;
    setUndo((u) => u.slice(0, -1));
    if (last.mapId !== map?.id) { setMapId(last.mapId); return; }
    await move(last.positions, false);
  };

  const startPlacing = (ids, fromMapId = map?.id, newDevice = null) => {
    const src = devices.filter((d) => ids.includes(d.id) && d.map_x != null);
    const cx = src.length ? src.reduce((a, d) => a + d.map_x, 0) / src.length : 0;
    const cy = src.length ? src.reduce((a, d) => a + d.map_y, 0) / src.length : 0;
    const offsets = Object.fromEntries(ids.map((id) => {
      const d = src.find((x) => x.id === id);
      return [id, d && src.length > 1 ? [d.map_x - cx, d.map_y - cy] : [0, 0]];
    }));
    setPlacing({ ids, fromMapId, offsets, newDevice });
  };

  const place = async (x, y) => {
    const p = placing;
    setPlacing(null);
    try {
      if (p.newDevice) {
        const created = await createMapDevice(map.id, { ...p.newDevice, x: round4(x), y: round4(y) });
        await loadMap(map.id, true);
        setSelected(new Set([created.id]));
        say(t('maps.added'));
        return;
      }
      const positions = p.ids.map((id) => ({
        device_id: id,
        x: round4(clamp01(x + p.offsets[id][0])),
        y: round4(clamp01(y + p.offsets[id][1])),
      }));
      if (p.fromMapId === map.id) {
        await move(positions);
      } else {
        await savePositions(map.id, positions);
        await Promise.all([loadMap(map.id, true), loadMaps(map.id)]);
        say(t('maps.movedMany', { n: positions.length }));
      }
      setSelected(new Set(p.ids));
    } catch (e) {
      fail(e);
    }
  };

  const saveDevice = async (device, body) => {
    try {
      if (!device.id) {
        setModal(null);
        startPlacing([], map.id, body);
        return;
      }
      const updated = await updateMapDevice(map.id, device.id, body);
      setData((prev) => ({
        ...prev,
        devices: prev.devices.map((d) => (d.id === updated.id ? updated : d)),
        locationDevices: prev.locationDevices.map((d) => (d.id === updated.id ? { ...d, type: updated.type, label: updated.label, category: updated.category } : d)),
      }));
      setModal(null);
      say(t('common.saved'));
    } catch (e) {
      fail(e);
    }
  };

  const setParents = async (device, parents) => {
    try {
      const updated = await updateMapDevice(map.id, device.id, { parents });
      patchDevices({ [updated.id]: updated });
    } catch (e) { fail(e); }
  };

  const unplace = (ids) => move(ids.map((id) => ({ device_id: id, x: null, y: null })));

  const removeDevices = async (ids) => {
    setModal(null);
    try {
      setBusy(true);
      for (const id of ids) {
        // eslint-disable-next-line no-await-in-loop
        await deleteDevice(id);
      }
      setSelected(new Set());
      await Promise.all([loadMap(map.id), loadMaps(map.id)]);
      say(t('maps.deleted', { n: ids.length }));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const mountComponent = async (componentId, device) => {
    try {
      const c = await updateComponent(componentId, { device_id: device ? device.id : null });
      setData((prev) => ({ ...prev, components: prev.components.map((x) => (x.id === c.id ? c : x)) }));
    } catch (e) { fail(e); }
  };

  const addComponent = async (body) => {
    try {
      const c = await createComponent({ ...body, location_id: map.location_id });
      setData((prev) => ({ ...prev, components: [...prev.components, c] }));
      say(t('common.saved'));
    } catch (e) { fail(e); }
  };

  const openAddMap = async () => {
    try {
      const [places, locations] = await Promise.all([
        isAdmin ? fetchAllPlaces() : fetchPlaces(user?.location_id),
        fetchLocations(),
      ]);
      const locName = Object.fromEntries(locations.map((l) => [l.id, l.name]));
      const used = new Set((maps || []).map((m) => m.place_id));
      setModal({
        kind: 'mapForm',
        places: places.filter((p) => !used.has(p.id)).map((p) => ({ ...p, location_name: locName[p.location_id] })),
        locations: isAdmin ? locations : locations.filter((l) => l.id === user?.location_id),
      });
    } catch (e) { fail(e); }
  };

  const saveMap = async (f) => {
    try {
      setBusy(true);
      if (modal.map) {
        await updateMap(modal.map.id, { name: f.name, floor: f.floor });
        await Promise.all([loadMaps(modal.map.id), loadMap(modal.map.id, true)]);
      } else {
        // A new place typed in the form is created first, then the map is added to it.
        const placeId = f.new_place ? (await createPlace(f.location_id, f.new_place)).id : f.place_id;
        const form = new FormData();
        form.append('place_id', placeId);
        if (f.name) form.append('name', f.name);
        if (f.floor) form.append('floor', f.floor);
        form.append('image', f.file);
        const created = await createMap(form);
        await loadMaps(created.id);
      }
      setModal(null);
      say(t('common.saved'));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const importInput = useRef(null);
  const runImport = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('package', file);
      const r = await importMapsPackage(form);
      await loadMaps();
      say(t('maps.imported', { maps: r.maps, devices: r.devices }) + (r.skipped.length ? ` ${t('maps.importSkipped', { n: r.skipped.length })}` : ''));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      if (importInput.current) importInput.current.value = '';
    }
  };

  const runExport = async (kind) => {
    if (!data || !imageUrl) return;
    setBusy(true);
    try {
      const mod = await import('./exportMap');
      const args = { data, names, t, lang, dir, imageUrl };
      if (kind === 'xlsx') await mod.exportExcel(args);
      if (kind === 'pdf') await mod.exportPdf(args);
      if (kind === 'docx') await mod.exportWord(args);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  // Keyboard: Esc, Ctrl+Z, arrows nudge the selection, Delete removes (admin).
  useEffect(() => {
    const onKey = (e) => {
      if (modal || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
      if (e.key === 'Escape') {
        if (placing) setPlacing(null);
        else setSelected(new Set());
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); return; }
      const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (dirs[e.key] && selected.size && canEdit) {
        e.preventDefault();
        const step = e.shiftKey ? 0.01 : 0.002;
        const [dx, dy] = dirs[e.key];
        const positions = devices.filter((d) => selected.has(d.id) && d.map_x != null)
          .map((d) => ({ device_id: d.id, x: round4(clamp01(d.map_x + dx * step)), y: round4(clamp01(d.map_y + dy * step)) }));
        if (positions.length) move(positions, !e.repeat);
      }
      if (e.key === 'Delete' && drawTool && shapeSel && canEdit) { removeShape(shapeSel); return; }
      if ((e.key === 'Delete') && selected.size && canEdit && isAdmin) {
        setModal({ kind: 'confirmDelete', ids: [...selected] });
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // ---------- render ----------
  if (maps === null) return <p className="fm-muted">{t('common.loading')}</p>;

  const list = devices
    .filter((d) => !query || matches(d, names[d.id], query, t))
    .sort((a, b) => (a.map_x == null) - (b.map_x == null) || a.type.localeCompare(b.type) || a.id - b.id);

  return (
    <div className="fm" dir={dir}>
      <div className="fm-top">
        <div className="fm-pick">
          {buildings.length > 1 && (
            <label className="fm-building">{t('maps.building')}
              <select value={currentBuilding} onChange={(e) => setBuilding(e.target.value)}>
                {buildings.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </label>
          )}
          <div className="fm-find">
            <input
              type="search"
              value={findQ}
              onChange={(e) => setFindQ(e.target.value)}
              placeholder={t('maps.findRoom')}
              aria-label={t('maps.findRoom')}
            />
            {found.length > 0 && (
              <ul className="fm-found" role="listbox" aria-label={t('maps.findRoom')}>
                {found.map((r) => (
                  <li key={r.shape_id}>
                    <button type="button" onClick={() => goToFound(r)}>
                      <strong>{r.label}</strong><small>{r.location_name} · {r.map_name}</small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {findQ.trim().length >= 2 && !found.length && <span className="fm-found-none">{t('maps.findNone')}</span>}
          </div>
        </div>
        <nav className="fm-maps" aria-label={t('maps.title')}>
          {buildingMaps.map((m) => (
            <button key={m.id} type="button" aria-current={m.id === mapId} onClick={() => { setPlacing(null); setMapId(m.id); }}>
              {m.name} <small>{m.device_count}</small>
            </button>
          ))}
          {!maps.length && <span className="fm-muted">{t('maps.noMaps')}</span>}
        </nav>
        <div className="fm-row" style={{ marginBlockStart: 0 }}>
          {isAdmin && (
            <label className="cancel-btn fm-import" title={t('maps.importHint')}>
              {t('maps.import')}
              <input ref={importInput} type="file" accept=".zip,application/zip" hidden disabled={busy} onChange={(e) => runImport(e.target.files[0])} />
            </label>
          )}
          {!isViewer && <button type="button" className="add-btn" onClick={openAddMap}>+ {t('maps.addMap')}</button>}
        </div>
      </div>

      {map && (
        <>
          <div className="fm-bar">
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('maps.search')} aria-label={t('maps.search')} />
            <div className="fm-seg" role="group" aria-label={t('maps.mouseMode')}>
              <button type="button" aria-pressed={mode === 'pan'} onClick={() => setMode('pan')}>{t('maps.modePan')}</button>
              <button type="button" aria-pressed={mode === 'box'} onClick={() => setMode('box')}>{t('maps.modeSelect')}</button>
            </div>
            <button type="button" className="cancel-btn" aria-pressed={showLabels} onClick={() => setShowLabels((v) => !v)}>{t('maps.labels')}</button>
            <label className="fm-range">{t('maps.iconSize')}<input type="range" min="0.6" max="1.8" step="0.1" value={iconScale} onChange={(e) => setIconScale(Number(e.target.value))} /></label>
            <button type="button" className="cancel-btn" disabled={!undo.length} onClick={doUndo} title="Ctrl+Z">{t('maps.undo')}</button>
            {canEdit && (
              <button type="button" className="cancel-btn" aria-pressed={!!drawTool} onClick={() => { setDrawTool((v) => (v ? null : 'line')); setShapeSel(null); setSelected(new Set()); }}>
                {t('maps.draw')}
              </button>
            )}
            {canEdit && <button type="button" className="add-btn" onClick={() => setModal({ kind: 'device', device: { place_id: map.place_id, specs: [] } })}>+ {t('maps.addDevice')}</button>}
            <div className="fm-export" role="group" aria-label={t('maps.export')}>
              <span>{t('maps.export')}:</span>
              <button type="button" className="cancel-btn" disabled={busy} onClick={() => runExport('xlsx')}>Excel</button>
              <button type="button" className="cancel-btn" disabled={busy || !imageUrl} onClick={() => runExport('pdf')}>PDF</button>
              <button type="button" className="cancel-btn" disabled={busy || !imageUrl} onClick={() => runExport('docx')}>Word</button>
            </div>
          </div>
          <p className="fm-info">
            <strong>{map.name}</strong> · {map.location_name}{map.floor ? ` · ${t('maps.floor')} ${map.floor}` : ''} · {canEdit ? t('maps.canEdit') : <span className="fm-ro">{t('maps.viewOnly')}</span>}
            {canEdit && <> · <button type="button" className="fm-link" onClick={() => setModal({ kind: 'mapForm', map, places: [] })}>{t('maps.editMap')}</button></>}
            {isAdmin && <> · <button type="button" className="fm-link" onClick={() => setModal({ kind: 'access' })}>{t('maps.access')}</button></>}
            {isAdmin && <> · <button type="button" className="fm-link fm-danger" onClick={() => setModal({ kind: 'confirmMapDelete' })}>{t('maps.deleteMap')}</button></>}
          </p>

          {drawTool && (
            <div className="fm-drawbar" role="toolbar" aria-label={t('maps.draw')}>
              <div className="fm-seg" role="group" aria-label={t('maps.drawTool')}>
                {['select', 'line', 'rect', 'label'].map((tool) => (
                  <button key={tool} type="button" aria-pressed={drawTool === tool} onClick={() => setDrawTool(tool)}>{t(`maps.tool.${tool}`)}</button>
                ))}
              </div>
              <div className="fm-swatches" role="group" aria-label={t('maps.drawColor')}>
                {DRAW_COLORS.map((c) => (
                  <button key={c} type="button" className="fm-swatch" style={{ background: c }} aria-pressed={drawColor === c} aria-label={c} onClick={() => setDrawColor(c)} />
                ))}
              </div>
              {selectedShapeObj && (
                <>
                  {selectedShapeObj.kind === 'label' && (
                    <button type="button" className="cancel-btn" onClick={() => setModal({ kind: 'label', shape: selectedShapeObj })}>{t('maps.editText')}</button>
                  )}
                  <button type="button" className="cancel-btn fm-danger" onClick={() => removeShape(selectedShapeObj.id)}>{t('maps.deleteDrawing')}</button>
                </>
              )}
              <span className="fm-muted fm-drawhint">{t(`maps.toolHint.${drawTool}`)}</span>
              <button type="button" className="add-btn" onClick={() => { setDrawTool(null); setShapeSel(null); }}>{t('maps.doneDrawing')}</button>
            </div>
          )}

          <div className="fm-grid">
            <div className="fm-card fm-mapcard">
              <div className="fm-stage-wrap">
                <MapStage
                  imageUrl={imageUrl}
                  width={map.image_width}
                  height={map.image_height}
                  devices={visible}
                  names={names}
                  selected={selected}
                  related={related}
                  dimmed={dimmed}
                  canEdit={canEdit}
                  mode={mode}
                  placing={!!placing}
                  showLabels={showLabels}
                  iconScale={iconScale}
                  onSelect={setSelected}
                  onMove={(changes) => move(changes)}
                  onPlace={place}
                  t={t}
                  shapes={shapes}
                  tool={drawTool}
                  color={drawColor}
                  selectedShape={shapeSel}
                  onShapeSelect={setShapeSel}
                  onShapeCreate={addShape}
                  focus={focus}
                />
                {placing && (
                  <div className="fm-hint" role="status">
                    <span>{placing.newDevice ? t('maps.placeNew') : t('maps.placeHint', { n: placing.ids.length })}</span>
                    <button type="button" onClick={() => setPlacing(null)}>{t('common.cancel')}</button>
                  </div>
                )}
                {selected.size > 1 && canEdit && (
                  <div className="fm-selbar">
                    <strong>{t('maps.selectedCount', { n: selected.size })}</strong>
                    <button type="button" className="cancel-btn" onClick={() => setModal({ kind: 'moveToMap', ids: [...selected] })}>{t('maps.moveToMap')}</button>
                    <button type="button" className="cancel-btn" onClick={() => unplace([...selected])}>{t('maps.removeFromMap')}</button>
                    {isAdmin && <button type="button" className="cancel-btn fm-danger" onClick={() => setModal({ kind: 'confirmDelete', ids: [...selected] })}>{t('common.delete')}</button>}
                    <button type="button" className="cancel-btn" onClick={() => setSelected(new Set())}>{t('maps.clearSelection')}</button>
                  </div>
                )}
              </div>
              <div className="fm-legend" aria-label={t('maps.legend')}>
                <div className="fm-legend-head">
                  <span>{t('maps.legendHint')}</span>
                  {hiddenTypes.size > 0 && <button type="button" className="fm-link" onClick={() => setHiddenTypes(new Set())}>{t('maps.showAll')}</button>}
                </div>
                {Object.keys(typeCounts).sort().map((type) => {
                  const onMap = devices.filter((d) => d.type === type && d.map_x != null).map((d) => d.id);
                  return (
                    <div key={type} className={`fm-legend-item${hiddenTypes.has(type) ? ' is-off' : ''}`}>
                      <button
                        type="button"
                        aria-pressed={!hiddenTypes.has(type)}
                        title={t('maps.toggleType')}
                        onClick={() => setHiddenTypes((s) => { const n = new Set(s); if (n.has(type)) n.delete(type); else n.add(type); return n; })}
                      >
                        <DeviceIcon device={{ type }} />{typeLabel(t, type)} <span>{typeCounts[type]}</span>
                      </button>
                      <button type="button" className="fm-legend-only" onClick={() => showOnly(type)} aria-label={t('maps.onlyTypeNamed', { name: typeLabel(t, type) })}>{t('maps.onlyType')}</button>
                      {canEdit && onMap.length > 0 && (
                        <button
                          type="button"
                          className="fm-legend-only fm-danger"
                          onClick={() => setModal({ kind: 'confirmUnplaceType', type, ids: onMap })}
                          aria-label={t('maps.removeTypeNamed', { name: typeLabel(t, type) })}
                          title={t('maps.removeTypeNamed', { name: typeLabel(t, type) })}
                        >
                          {t('maps.removeType')}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="fm-help">{t('maps.help')}</p>
            </div>

            <aside className="fm-side">
              <DevicePanel
                selected={selected}
                devices={devices}
                locationDevices={data.locationDevices}
                components={data.components}
                names={names}
                canEdit={canEdit}
                isAdmin={isAdmin}
                t={t}
                onPick={(id) => {
                  const d = data.locationDevices.find((x) => x.id === id);
                  if (d && !devices.some((x) => x.id === id)) {
                    const target = maps.find((m) => m.place_id === d.place_id);
                    if (target) setMapId(target.id);
                  }
                  setSelected(new Set([id]));
                }}
                onClear={() => setSelected(new Set())}
                onTickets={onTickets}
                onEdit={(d) => setModal({ kind: 'device', device: d })}
                onPlace={(ids) => startPlacing(ids)}
                onMoveToMap={(ids) => setModal({ kind: 'moveToMap', ids })}
                onUnplace={unplace}
                onDelete={(ids) => setModal({ kind: 'confirmDelete', ids })}
                onLink={(d, pid) => setParents(d, [...new Set([...(d.parents || []), pid])])}
                onUnlink={(d, pid) => setParents(d, (d.parents || []).filter((x) => x !== pid))}
                onMount={(cid, d) => mountComponent(cid, d)}
                onUnmount={(c) => mountComponent(c.id, null)}
                onCreateComponent={addComponent}
              />
              <div className="fm-card">
                <div className="fm-tabs" role="tablist">
                  <button type="button" role="tab" aria-selected={tab === 'devices'} onClick={() => setTab('devices')}>{t('maps.tabDevices')}</button>
                  <button type="button" role="tab" aria-selected={tab === 'inventory'} onClick={() => setTab('inventory')}>{t('maps.tabInventory')}</button>
                </div>
                {tab === 'devices' ? (
                  <ul className="fm-list fm-scroll">
                    {list.map((d) => (
                      <li key={d.id}>
                        <button type="button" className={`fm-row-btn${selected.has(d.id) ? ' is-on' : ''}`} onClick={() => setSelected(new Set([d.id]))}>
                          <DeviceIcon device={d} />
                          <span className="fm-grow">{names[d.id]}<small>{typeLabel(t, d.type)}{d.status !== 'active' ? ` · ${t(`status.${d.status}`)}` : ''}</small></span>
                          {d.map_x == null && <em className="fm-tag is-warn">{t('maps.notOnMap')}</em>}
                          {d.category === 'dependent' && !(d.parents || []).length && <em className="fm-tag">{t('maps.notLinkedShort')}</em>}
                        </button>
                      </li>
                    ))}
                    {!list.length && <li className="fm-muted">{t('maps.noDevices')}</li>}
                  </ul>
                ) : (
                  <ul className="fm-list fm-scroll">
                    {data.components.map((c) => (
                      <li key={c.id}>
                        <span className="fm-grow">{c.name}<small>{t(`component.${c.kind}`)}{c.spec ? ` · ${c.spec}` : ''}{c.serial_number ? ` · ${c.serial_number}` : ''}</small></span>
                        {c.device_id ? <button type="button" className="fm-link" onClick={() => setSelected(new Set([c.device_id]))}>{names[c.device_id] || `#${c.device_id}`}</button> : <em className="fm-tag">{t('maps.inStock')}</em>}
                        {canEdit && <button type="button" className="cancel-btn" aria-label={t('common.delete')} onClick={() => deleteComponent(c.id).then(() => setData((p) => ({ ...p, components: p.components.filter((x) => x.id !== c.id) }))).catch(fail)}>×</button>}
                      </li>
                    ))}
                    {!data.components.length && <li className="fm-muted">{t('maps.inventoryEmpty')}</li>}
                  </ul>
                )}
              </div>
            </aside>
          </div>
        </>
      )}

      {modal?.kind === 'device' && (
        <DeviceEditModal device={modal.device} types={types} locationDevices={data.locationDevices} names={names} t={t} onSave={(body) => saveDevice(modal.device, body)} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'mapForm' && (
        <MapFormModal map={modal.map} places={modal.places} locations={modal.locations || []} t={t} onSave={saveMap} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'access' && (
        <AccessModal
          map={map}
          t={t}
          onError={onError}
          onClose={() => setModal(null)}
          onSave={async (grants) => {
            try {
              if (grants.length) await saveMapAccess(map.id, grants);
              setModal(null);
              say(t('common.saved'));
            } catch (e) { fail(e); }
          }}
        />
      )}
      {modal?.kind === 'moveToMap' && (
        <MoveToMapModal
          count={modal.ids.length}
          maps={data.otherMaps}
          t={t}
          onClose={() => setModal(null)}
          onSave={(target) => {
            const { ids } = modal;
            setModal(null);
            startPlacing(ids, map.id);
            setMapId(target);
          }}
        />
      )}
      {modal?.kind === 'confirmDelete' && (
        <ConfirmModal t={t} title={t('maps.deleteDevices', { n: modal.ids.length })} message={t('maps.deleteDevicesHint')} confirmLabel={t('common.delete')} onConfirm={() => removeDevices(modal.ids)} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'confirmUnplaceType' && (
        <ConfirmModal
          t={t}
          title={t('maps.removeTypeNamed', { name: typeLabel(t, modal.type) })}
          message={t('maps.removeTypeHint', { n: modal.ids.length })}
          confirmLabel={t('maps.removeType')}
          onClose={() => setModal(null)}
          onConfirm={() => { unplace(modal.ids); setModal(null); }}
        />
      )}
      {modal?.kind === 'label' && (
        <LabelModal shape={modal.shape} t={t} onSave={saveLabel} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'confirmMapDelete' && (
        <ConfirmModal
          t={t}
          title={t('maps.deleteMap')}
          message={t('maps.deleteMapHint', { name: map.name })}
          confirmLabel={t('common.delete')}
          onClose={() => setModal(null)}
          onConfirm={async () => {
            try {
              await deleteMap(map.id);
              setModal(null);
              setMapId(null);
              await loadMaps();
            } catch (e) { fail(e); }
          }}
        />
      )}
      {toast && <div className="fm-toast" role="status">{toast}</div>}
      {busy && <div className="fm-busy" role="status">{t('common.working')}</div>}
    </div>
  );
}

export default FloorMaps;
