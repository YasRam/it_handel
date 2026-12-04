import { typeLabel } from '../../i18n';
import { iconKey, iconSvg } from './icons';

// Exports of one floor map: Excel (data), PDF and Word (drawing with icons + device table).
// The heavy libraries are loaded on demand so they do not slow down the first page load.

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const safeName = (s) => String(s || 'map').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** One row per device, with headers in the current language. */
/** Numbers shown next to each icon in PDF/Word so the drawing stays readable; the table lists them. */
export const exportNumbers = (data) => Object.fromEntries(data.devices.map((d, i) => [d.id, i + 1]));

export function deviceRows({ data, names, t }) {
  const byId = Object.fromEntries(data.locationDevices.map((d) => [d.id, d]));
  const nameOf = (id) => names[id] || (byId[id] ? typeLabel(t, byId[id].type) : `#${id}`);
  const num = exportNumbers(data);
  return data.devices.map((d) => {
    const comps = data.components.filter((c) => c.device_id === d.id);
    return {
      '#': num[d.id],
      [t('maps.col.name')]: names[d.id],
      [t('maps.col.type')]: typeLabel(t, d.type),
      [t('maps.col.category')]: t(`category.${d.category}`),
      [t('maps.col.status')]: t(`status.${d.status}`),
      [t('maps.col.model')]: d.model || '',
      [t('maps.col.serial')]: d.serial_number || '',
      [t('maps.col.user')]: d.user || '',
      [t('maps.col.onMap')]: d.map_x == null ? t('common.no') : t('common.yes'),
      [t('maps.col.internet')]: d.net_type ? t(`net.${d.net_type}`) : '',
      [t('maps.col.via')]: d.net_via_id ? nameOf(d.net_via_id) : '',
      [t('maps.col.dependsOn')]: (d.parents || []).map(nameOf).join(', '),
      [t('maps.col.specs')]: (d.specs || []).map((s) => `${s.key}: ${s.value}`).join(' | '),
      [t('maps.col.components')]: comps.map((c) => (c.spec ? `${c.name} (${c.spec})` : c.name)).join(', '),
      [t('maps.col.notes')]: d.notes || '',
    };
  });
}

export async function exportExcel({ data, names, t, lang }) {
  const { default: writeExcelFile } = await import('write-excel-file/browser');
  const toSheet = (objects) => {
    const headers = Object.keys(objects[0] || {});
    return [headers, ...objects.map((o) => headers.map((h) => (o[h] === '' || o[h] == null ? null : o[h])))];
  };
  const rows = deviceRows({ data, names, t });
  const comps = data.components.map((c) => ({
    [t('maps.componentName')]: c.name,
    [t('maps.componentKind')]: t(`component.${c.kind}`),
    [t('maps.componentSpec')]: c.spec || '',
    [t('maps.serial')]: c.serial_number || '',
    [t('maps.col.installedOn')]: c.device_id ? (names[c.device_id] || `#${c.device_id}`) : t('maps.inStock'),
  }));
  const rightToLeft = lang === 'ar';
  await writeExcelFile([
    { data: rows.length ? toSheet(rows) : [[t('maps.noDevices')]], sheet: t('maps.sheet.devices').slice(0, 31), rightToLeft },
    { data: comps.length ? toSheet(comps) : [[t('maps.inventoryEmpty')]], sheet: t('maps.sheet.components').slice(0, 31), rightToLeft },
  ]).toFile(`${safeName(data.map.name)}-${stamp()}.xlsx`);
}

const loadImage = (src) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('Image failed to load'));
  img.src = src;
});

/** Draws the drawing with every placed device icon on a canvas (max 3000px wide). */
export async function renderMapCanvas({ imageUrl, data }) {
  const num = exportNumbers(data);
  const base = await loadImage(imageUrl);
  const scale = Math.min(1, 3000 / base.naturalWidth);
  const W = Math.round(base.naturalWidth * scale);
  const H = Math.round(base.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(base, 0, 0, W, H);

  const size = Math.max(16, W * 0.027);
  const cache = {};
  const icon = async (key) => {
    if (!cache[key]) cache[key] = loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconSvg(key, '#17263a', 96))}`);
    return cache[key];
  };
  ctx.font = `bold ${Math.round(size * 0.38)}px "IBM Plex Sans Arabic", "DM Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const d of data.devices.filter((x) => x.map_x != null)) {
    const x = d.map_x * W;
    const y = d.map_y * H;
    const r = size * 0.24;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(x - size / 2, y - size / 2, size, size, r) : ctx.rect(x - size / 2, y - size / 2, size, size);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.lineWidth = Math.max(1, size * 0.05);
    ctx.strokeStyle = d.status === 'maintenance' ? '#e0a100' : d.status === 'inactive' ? '#e8432e' : '#7d918d';
    ctx.stroke();
    // eslint-disable-next-line no-await-in-loop
    const img = await icon(iconKey(d));
    ctx.drawImage(img, x - size * 0.37, y - size * 0.37, size * 0.74, size * 0.74);
    // Number badge at the top corner of the icon, matching the "#" column of the table.
    const label = String(num[d.id]);
    const bw = Math.max(size * 0.5, ctx.measureText(label).width + size * 0.2);
    const bx = x + size / 2 - bw / 2;
    const by = y - size / 2 - size * 0.28;
    ctx.fillStyle = '#0e7490';
    ctx.fillRect(bx - bw / 2, by, bw, size * 0.5);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, bx, by + size * 0.04);
  }
  return canvas;
}

/** Builds an off-screen HTML table (so Arabic is shaped by the browser) and rasterises it. */
async function renderTableCanvas({ rows, dir, title }) {
  const html2canvas = (await import('html2canvas')).default;
  const wrap = document.createElement('div');
  wrap.setAttribute('dir', dir);
  wrap.style.cssText = 'position:fixed;left:-10000px;top:0;width:1600px;background:#fff;color:#111;font:14px "IBM Plex Sans Arabic","DM Sans",sans-serif;padding:16px';
  const table = document.createElement('table');
  table.style.cssText = 'border-collapse:collapse;width:100%';
  const headers = Object.keys(rows[0] || {});
  const tr = (cells, th) => {
    const row = document.createElement('tr');
    cells.forEach((c) => {
      const cell = document.createElement(th ? 'th' : 'td');
      cell.textContent = c; // text only: never inject device data as HTML
      cell.style.cssText = `border:1px solid #cfd8d5;padding:6px 8px;text-align:start;vertical-align:top;${th ? 'background:#eef3f1;font-weight:700' : ''}`;
      row.appendChild(cell);
    });
    return row;
  };
  const h = document.createElement('h2');
  h.textContent = title;
  h.style.cssText = 'margin:0 0 12px;font-size:20px';
  table.appendChild(tr(headers, true));
  rows.forEach((r) => table.appendChild(tr(headers.map((k) => r[k]))));
  wrap.appendChild(h);
  wrap.appendChild(table);
  document.body.appendChild(wrap);
  try {
    return await html2canvas(wrap, { scale: 1.5, backgroundColor: '#ffffff' });
  } finally {
    wrap.remove();
  }
}

export async function exportPdf({ imageUrl, data, names, t, dir }) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const PW = pdf.internal.pageSize.getWidth();
  const PH = pdf.internal.pageSize.getHeight();
  const M = 24;

  const title = `${data.map.name} — ${data.map.location_name}`;
  const header = await renderTableCanvas({ rows: [], dir, title });
  const map = await renderMapCanvas({ imageUrl, data });
  const headerH = (header.height / header.width) * (PW - 2 * M);
  pdf.addImage(header.toDataURL('image/jpeg', 0.85), 'JPEG', M, M, PW - 2 * M, headerH);
  const maxW = PW - 2 * M;
  const maxH = PH - 2 * M - headerH - 8;
  const ratio = Math.min(maxW / map.width, maxH / map.height);
  pdf.addImage(map.toDataURL('image/jpeg', 0.85), 'JPEG', M + (maxW - map.width * ratio) / 2, M + headerH + 8, map.width * ratio, map.height * ratio);

  const rows = deviceRows({ data, names, t });
  if (rows.length) {
    const table = await renderTableCanvas({ rows, dir, title: t('maps.sheet.devices') });
    // Slice the tall table image into page-sized pieces.
    const pxPerPt = table.width / (PW - 2 * M);
    const sliceH = Math.floor((PH - 2 * M) * pxPerPt);
    for (let y = 0; y < table.height; y += sliceH) {
      const part = document.createElement('canvas');
      part.width = table.width;
      part.height = Math.min(sliceH, table.height - y);
      part.getContext('2d').drawImage(table, 0, y, table.width, part.height, 0, 0, table.width, part.height);
      pdf.addPage();
      pdf.addImage(part.toDataURL('image/jpeg', 0.85), 'JPEG', M, M, PW - 2 * M, part.height / pxPerPt);
    }
  }
  pdf.save(`${safeName(data.map.name)}-${stamp()}.pdf`);
}

export async function exportWord({ imageUrl, data, names, t, dir }) {
  const docx = await import('docx');
  const {
    Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell,
    WidthType, PageOrientation, HeadingLevel, AlignmentType,
  } = docx;
  const rtl = dir === 'rtl';
  const map = await renderMapCanvas({ imageUrl, data });
  const png = await new Promise((resolve) => map.toBlob(resolve, 'image/png'));
  const bytes = new Uint8Array(await png.arrayBuffer());
  const imgW = 680;
  const imgH = Math.round((map.height / map.width) * imgW);

  const rows = deviceRows({ data, names, t });
  const headers = Object.keys(rows[0] || {});
  const cell = (text, bold) => new TableCell({
    children: [new Paragraph({ bidirectional: rtl, children: [new TextRun({ text: String(text ?? ''), bold, rightToLeft: rtl, size: 16 })] })],
  });
  const table = rows.length ? new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    visuallyRightToLeft: rtl,
    rows: [
      new TableRow({ tableHeader: true, children: headers.map((h) => cell(h, true)) }),
      ...rows.map((r) => new TableRow({ children: headers.map((h) => cell(r[h])) })),
    ],
  }) : null;

  const p = (text, opts = {}) => new Paragraph({
    bidirectional: rtl,
    alignment: rtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
    ...opts,
    children: [new TextRun({ text, rightToLeft: rtl })],
  });
  const doc = new Document({
    sections: [{
      properties: { page: { size: { orientation: PageOrientation.LANDSCAPE } } },
      children: [
        p(data.map.name, { heading: HeadingLevel.HEADING_1 }),
        p([data.map.location_name, data.map.floor ? `${t('maps.floor')}: ${data.map.floor}` : ''].filter(Boolean).join(' · ')),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: 'png', data: bytes, transformation: { width: imgW, height: imgH } })] }),
        p(t('maps.sheet.devices'), { heading: HeadingLevel.HEADING_2 }),
        ...(table ? [table] : [p(t('maps.noDevices'))]),
      ],
    }],
  });
  download(await Packer.toBlob(doc), `${safeName(data.map.name)}-${stamp()}.docx`);
}
