import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../i18n';
import { useTableView, SortTh, TableSearch } from './TableTools';

const ROWS = [
  { id: 1, name: 'Switch 10', floor: 'B' },
  { id: 2, name: 'Switch 2', floor: 'A' },
  { id: 3, name: 'Camera', floor: '' },
];
const COLUMNS = { name: (r) => r.name, floor: (r) => r.floor };

function Table() {
  const view = useTableView(ROWS, COLUMNS);
  return (
    <>
      <TableSearch view={view} />
      <table>
        <thead><tr><SortTh view={view} col="name">Name</SortTh><SortTh view={view} col="floor">Floor</SortTh></tr></thead>
        <tbody>{view.rows.map((r) => <tr key={r.id}><td>{r.name}</td><td>{r.floor}</td></tr>)}</tbody>
      </table>
    </>
  );
}

const names = () => screen.getAllByRole('row').slice(1).map((r) => r.firstChild.textContent);
const setup = () => render(<I18nProvider><Table /></I18nProvider>);

test('sorts A to Z, Z to A, then back to the original order (numbers in natural order)', async () => {
  setup();
  const btn = screen.getByRole('button', { name: /name/i });
  await userEvent.click(btn);
  expect(names()).toEqual(['Camera', 'Switch 2', 'Switch 10']);
  await userEvent.click(btn);
  expect(names()).toEqual(['Switch 10', 'Switch 2', 'Camera']);
  await userEvent.click(btn);
  expect(names()).toEqual(['Switch 10', 'Switch 2', 'Camera']);
});

test('empty values sort last', async () => {
  setup();
  await userEvent.click(screen.getByRole('button', { name: /floor/i }));
  expect(names()).toEqual(['Switch 2', 'Switch 10', 'Camera']);
});

test('search filters on any column', async () => {
  setup();
  await userEvent.type(screen.getByRole('searchbox'), 'switch');
  expect(names()).toEqual(['Switch 10', 'Switch 2']);
});
