import React, { useRef } from 'react';
import * as XLSX from 'xlsx';
import { importDevices } from '../api/deviceApi';
import { useI18n } from '../i18n';

const EXCEL_COLUMNS = [
  'type',
  'model',
  'serial_number',
  'user',
  'status',
  'location',
  'purchase_date',
  'notes',
];


function DeviceExcelActions({ devices, onImport, onError, canImport = true }) {
  const fileInputRef = useRef(null);
  const { t, lang } = useI18n();

  const handleExport = () => {
    // Headers follow the UI language; the importer understands both English and Arabic headers.
    // Type and status stay as stored values so a file can be imported back unchanged.
    const data = devices.map((d) => Object.fromEntries(
      EXCEL_COLUMNS.map((col) => [t(`excel.col.${col}`), d[col] || ''])
    ));

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, t('nav.devices').slice(0, 31));
    if (lang === 'ar') wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.writeFile(wb, `devices-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const parseExcelFile = (file) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target.result);
          const workbook = XLSX.read(data, { type: 'array' });
          const sheetName = workbook.SheetNames[0];
          const sheet = workbook.Sheets[sheetName];
          const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 });

          if (rows.length < 2) {
            resolve([]);
            return;
          }

          const headers = rows[0].map((h) => String(h || '').trim());
          const headerMap = {};
          const keyToPattern = {
            type: /^(type|النوع)$/i,
            model: /^(model|الموديل)$/i,
            serial_number: /serial|السيريال|الرقم التسلسلي/i,
            user: /^(user|المستخدم)$/i,
            status: /^(status|الحالة)$/i,
            location: /^(location|الموقع)$/i,
            purchase_date: /purchase|^date$|تاريخ الشراء/i,
            notes: /^(notes|ملاحظات)$/i,
          };
          headers.forEach((h, idx) => {
            for (const [col, pat] of Object.entries(keyToPattern)) {
              if (pat.test(h) && headerMap[col] === undefined) headerMap[col] = idx;
            }
          });

          const devices = [];
          for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            const type = headerMap.type >= 0 ? String(row[headerMap.type] || '').trim() : '';
            if (!type) continue;
            devices.push({
              type,
              model: headerMap.model >= 0 ? String(row[headerMap.model] || '').trim() : null,
              serial_number:
                headerMap.serial_number >= 0 ? String(row[headerMap.serial_number] || '').trim() : null,
              user: headerMap.user >= 0 ? String(row[headerMap.user] || '').trim() : null,
              status:
                headerMap.status >= 0 && ['active', 'inactive', 'maintenance'].includes(String(row[headerMap.status] || '').toLowerCase())
                  ? String(row[headerMap.status]).toLowerCase()
                  : 'active',
              location: headerMap.location >= 0 ? String(row[headerMap.location] || '').trim() : null,
              purchase_date:
                headerMap.purchase_date >= 0 ? String(row[headerMap.purchase_date] || '').trim() : null,
              notes: headerMap.notes >= 0 ? String(row[headerMap.notes] || '').trim() : null,
            });
          }
          resolve(devices);
        } catch (err) {
          reject(err);
        }
      };
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsArrayBuffer(file);
    });
  };

  const handleImport = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const devices = await parseExcelFile(file);
      if (devices.length === 0) {
        onError?.(t('excel.noRows'));
        return;
      }
      await importDevices(devices);
      onImport?.();
    } catch (err) {
      onError?.(err.message || t('excel.importFailed'));
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="device-excel-actions">
      <button type="button" className="excel-btn export-btn" onClick={handleExport} disabled={devices.length === 0}>
        {t('excel.export')}
      </button>
      {canImport && (
        <label className="excel-btn import-btn">
          {t('excel.import')}
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls"
            onChange={handleImport}
            style={{ display: 'none' }}
          />
        </label>
      )}
    </div>
  );
}

export default DeviceExcelActions;
