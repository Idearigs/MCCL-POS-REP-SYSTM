/** The repairs list is one table: a row per repair, laid out like the old repair system. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import RepairsTable, { formatCreated } from '@/components/repair/RepairsTable';

const rows = [
  {
    id: 'r1', customerName: 'Grace Hill', rmaId: 'A-1042', repairNumber: 'REP-IMP-014000',
    backendStatus: 'IN_PROGRESS', tagId: 't1', createdAt: '2026-12-21T19:18:00.000Z',
    technician: 'Rachel', itemDescription: '9ct chain', phoneNumber: '07700 900123',
    images: ['https://img.example/ring.jpg', 'https://img.example/ring-2.jpg'],
  },
  {
    id: 'r2', customerName: 'Sam Lee', rmaId: null, repairNumber: 'REP-202612-0003',
    backendStatus: 'COMPLETED', tagId: null, createdAt: '2026-12-20T10:00:00.000Z',
    technician: '', itemDescription: 'silver ring', phoneNumber: '',
  },
];
const getTag = (id: string) => (id === 't1' ? { name: 'Booked out', color: 'green' } : undefined);

const setup = () => {
  const onOpen = vi.fn(), onDelete = vi.fn();
  render(<RepairsTable rows={rows} getTag={getTag} onOpen={onOpen} onDelete={onDelete} />);
  return { onOpen, onDelete };
};

describe('RepairsTable', () => {
  it('has the columns staff know, in order', () => {
    setup();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual([
      'Photo', 'Customer name', 'RMA id', 'Status', 'Created date', 'Technician', 'Product', 'Mobile', 'Actions',
    ]);
  });

  it("shows the shop's Repair ID, the label, technician, product and mobile", () => {
    setup();
    const row = within(screen.getByText('Grace Hill').closest('tr')!);
    expect(row.getByText('A-1042')).toBeInTheDocument();
    expect(row.queryByText('REP-IMP-014000')).not.toBeInTheDocument();
    expect(row.getByText('Booked out')).toBeInTheDocument();
    expect(row.getByText('Rachel')).toBeInTheDocument();
    expect(row.getByText('9ct chain')).toBeInTheDocument();
    expect(row.getByText('07700 900123')).toBeInTheDocument();
    expect(row.getByText(formatCreated('2026-12-21T19:18:00.000Z'))).toBeInTheDocument();
  });

  it('falls back to the system number and the plain status when there is no Repair ID or label', () => {
    setup();
    const row = within(screen.getByText('Sam Lee').closest('tr')!);
    expect(row.getByText('REP-202612-0003')).toBeInTheDocument();
    expect(row.getByText('Completed')).toBeInTheDocument();
  });

  it('opens a repair when its row is clicked, or with Enter', () => {
    const { onOpen } = setup();
    fireEvent.click(screen.getByText('Grace Hill'));
    expect(onOpen).toHaveBeenCalledWith('r1');
    fireEvent.keyDown(screen.getByText('Sam Lee').closest('tr')!, { key: 'Enter' });
    expect(onOpen).toHaveBeenLastCalledWith('r2');
  });

  it('delete does not also open the repair', () => {
    const { onOpen, onDelete } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Delete repair A-1042' }));
    expect(onDelete).toHaveBeenCalledWith('r1');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('shows a small photo; clicking it opens the photo larger, not the repair', () => {
    const { onOpen } = setup();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View photo for A-1042' }));

    const dialog = screen.getByRole('dialog', { name: 'Photo for A-1042' });
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', 'https://img.example/ring.jpg');
    expect(onOpen).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close photo' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes the photo with Escape, and has no photo button for a repair without photos', () => {
    setup();
    expect(screen.queryByRole('button', { name: /View photo for REP-202612-0003/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View photo for A-1042' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('writes the created date as day/month/year with the time', () => {
    expect(formatCreated('2026-12-21T19:18:00.000Z')).toMatch(/^\d{2}\/\d{2}\/2026, \d{2}:\d{2}$/);
    expect(formatCreated('nonsense')).toBe('');
  });
});
