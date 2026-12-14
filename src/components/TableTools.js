import React, { useMemo, useState } from 'react';
import { useI18n } from '../i18n';

const collator = new Intl.Collator(['ar', 'en'], { numeric: true, sensitivity: 'base' });

function compare(a, b) {
  const emptyA = a === null || a === undefined || a === '';
  const emptyB = b === null || b === undefined || b === '';
  if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1; // empty cells always last
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

/**
 * Sorting and text filtering for a table.
 * `columns` maps a column key to a function that returns the row's value for that column
 * (the same text the user sees, so sorting and searching match the screen).
 */
export function useTableView(rows, columns) {
  const [sort, setSort] = useState({ key: null, dir: 'asc' });
  const [query, setQuery] = useState('');

  const view = useMemo(() => {
    const q = query.trim().toLowerCase();
    const getters = Object.values(columns);
    let out = q
      ? rows.filter((row) => getters.some((get) => String(get(row) ?? '').toLowerCase().includes(q)))
      : rows.slice();
    if (sort.key && columns[sort.key]) {
      const get = columns[sort.key];
      out.sort((x, y) => {
        const c = compare(get(x), get(y));
        return sort.dir === 'asc' ? c : -c;
      });
    }
    return out;
  }, [rows, columns, query, sort]);

  const toggleSort = (key) => setSort((s) => (
    s.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : { key: null, dir: 'asc' }
  ));

  return { rows: view, total: rows.length, sort, toggleSort, query, setQuery };
}

/** Column header that sorts the table: first click A→Z, second Z→A, third back to the original order. */
export function SortTh({ view, col, children }) {
  const active = view.sort.key === col;
  const dir = active ? view.sort.dir : null;
  return (
    <th aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}>
      <button type="button" className={`sort-btn${active ? ' is-active' : ''}`} onClick={() => view.toggleSort(col)}>
        {children}
        <svg className="sort-ind" viewBox="0 0 12 16" width="10" height="13" aria-hidden="true" focusable="false">
          <path d="M6 2 2 6h8z" opacity={dir === 'desc' ? 0.25 : dir === 'asc' ? 1 : 0.45} />
          <path d="M6 14 2 10h8z" opacity={dir === 'asc' ? 0.25 : dir === 'desc' ? 1 : 0.45} />
        </svg>
      </button>
    </th>
  );
}

/** Search box above a table, with how many rows match. */
export function TableSearch({ view }) {
  const { t } = useI18n();
  return (
    <div className="table-search">
      <input
        type="search"
        value={view.query}
        onChange={(e) => view.setQuery(e.target.value)}
        placeholder={t('table.search')}
        aria-label={t('table.search')}
      />
      {view.query && (
        <span className="table-search-count" role="status">
          {t('table.matches', { shown: view.rows.length, total: view.total })}
        </span>
      )}
    </div>
  );
}
