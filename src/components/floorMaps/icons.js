import React from 'react';

// Line icons for device types (24x24, stroke only). Used on the map, in lists and in exports.
const ICONS = {
  pc: '<rect x="2" y="5" width="13" height="10" rx="1"/><path d="M6 19h5M8.5 15v4"/><rect x="17" y="4" width="5" height="16" rx="1"/><path d="M19 8h1M19 11h1"/>',
  laptop: '<rect x="5" y="5" width="14" height="10" rx="1"/><path d="M2 19h20l-2-4H4z"/>',
  server: '<rect x="4" y="3" width="16" height="6" rx="1"/><rect x="4" y="10" width="16" height="6" rx="1"/><path d="M7 6h.01M7 13h.01M12 16v3M8 21h8"/>',
  printer: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="1"/><path d="M7 14h10v7H7z"/>',
  'printer-scanner': '<rect x="3" y="10" width="18" height="10" rx="1"/><path d="M3 10l3-5h12l3 5M7 14h10M7 17h6"/>',
  scanner: '<path d="M3 15h18v4H3zM5 15 17 5l3 3"/>',
  'barcode-printer': '<rect x="3" y="6" width="18" height="13" rx="1"/><path d="M6 9v7M8.5 9v7M11 9v7M13 9v7M15.5 9v7M18 9v7"/>',
  'barcode-scanner': '<path d="M3 6h10l-2 6H8l-2 8H3l2-8"/><path d="M16 8a4 4 0 0 1 0 5M18.5 5.5a8 8 0 0 1 0 10"/>',
  'finger-print': '<path d="M12 11v5M8.5 10a3.5 3.5 0 0 1 7 0v4.5a6 6 0 0 1-1 3.5M5.5 15v-5a6.5 6.5 0 0 1 13 0M9 20.5a7 7 0 0 1-1-3.5v-4"/>',
  monitor: '<rect x="2" y="4" width="20" height="13" rx="1"/><path d="M8 21h8M12 17v4"/>',
  'touch-screen': '<rect x="2" y="4" width="20" height="13" rx="1"/><path d="M8 21h8M12 17v4"/><circle cx="12" cy="10.5" r="2.2"/>',
  projector: '<rect x="2" y="8" width="20" height="9" rx="2"/><circle cx="16" cy="12.5" r="2.5"/><path d="M5 11h5M5 14h5M6 17v2M18 17v2"/>',
  camera: '<path d="M3 8l12-4 2.5 6.5-12 4z"/><path d="M9 13l1.5 4H5M5 14v6M17.5 8l3.5-1v4l-3 1"/>',
  'ip-camera': '<rect x="2" y="7" width="13" height="10" rx="2"/><path d="M15 11l6-3v8l-6-3"/>',
  speaker: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/>',
  volume: '<circle cx="12" cy="13" r="7"/><path d="M12 13l3.5-3.5M12 3v2M4 7l1.5 1.5M20 7l-1.5 1.5"/>',
  router: '<rect x="3" y="13" width="18" height="6" rx="1"/><path d="M7 13 5.5 5M17 13l1.5-8M7 16h.01M10 16h.01M13 16h.01"/>',
  switch: '<rect x="2" y="8" width="20" height="8" rx="1"/><path d="M5.5 12h1M9 12h1M12.5 12h1M16 12h1M19 12h.5"/>',
  'access-point': '<rect x="5" y="15" width="14" height="5" rx="1"/><path d="M8.5 11a5 5 0 0 1 7 0M5.5 8a9.5 9.5 0 0 1 13 0M12 13.5v.01"/>',
  'internet-point': '<path d="M4 21c0-6 3-7 7-7s5-2 5-6"/><rect x="13" y="3" width="7" height="5" rx="1"/>',
  'flash-internet': '<rect x="8" y="9" width="8" height="13" rx="2"/><path d="M10 9V3h4v6M10 15.5a3 3 0 0 1 4 0M12 18.5v.01"/>',
  rack: '<rect x="5" y="2" width="14" height="20" rx="1"/><path d="M5 8h14M5 14h14M8 5h3M8 11h3M8 17h3"/>',
  ups: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M13 6l-3 5h4l-3 5"/>',
  'dvr-nvr': '<rect x="2" y="10" width="20" height="8" rx="1"/><circle cx="17" cy="14" r="1.5"/><path d="M5 14h6M7 10l2-4h6l2 4"/>',
  amplifier: '<rect x="2" y="7" width="20" height="10" rx="1"/><circle cx="7" cy="12" r="2"/><circle cx="13" cy="12" r="2"/><path d="M17 10v4M19.5 10v4"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  tablet: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M11 18h2"/>',
  other: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 12h6M12 9v6"/>',
};

export const iconKey = (device) => {
  const key = device?.icon || String(device?.type || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return ICONS[key] ? key : 'other';
};

export const iconPaths = (key) => ICONS[key] || ICONS.other;

/** Standalone SVG markup for one icon (used to draw icons on a canvas for exports). */
export function iconSvg(key, color = '#17263a', size = 64) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${iconPaths(key)}</svg>`;
}

export function DeviceIcon({ device, iconName, className = 'fm-ic', title }) {
  const key = iconName || iconKey(device);
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      aria-hidden={title ? undefined : 'true'}
      role={title ? 'img' : undefined}
      aria-label={title}
      // Static, trusted markup defined in this file (no user input).
      dangerouslySetInnerHTML={{ __html: iconPaths(key) }}
    />
  );
}
