/** Instalment purchases: find a record, see what is owed, take a payment, keep the history. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { InstalmentPlan } from '@/services/instalmentService';

const api = vi.hoisted(() => ({
  list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), recordPayment: vi.fn(),
}));
const customers = vi.hoisted(() => ({ getCustomers: vi.fn(), createCustomer: vi.fn() }));

vi.mock('@/services/instalmentService', async importOriginal => ({
  ...(await importOriginal<typeof import('@/services/instalmentService')>()),
  instalmentService: api,
}));
vi.mock('@/services/apiClient', () => ({ apiClient: {} }));
vi.mock('@/services/customerService', () => ({ customerService: customers }));
vi.mock('@/components/layout/MainLayout', () => ({
  default: ({ children }: any) => <div>{children}</div>,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import InstalmentsPage from '@/pages/InstalmentsPage';
import InstalmentDetailDialog from '@/components/instalments/InstalmentDetailDialog';
import NewInstalmentDialog from '@/components/instalments/NewInstalmentDialog';

const plan: InstalmentPlan = {
  id: 'p1', reference: 'INS-0001', itemDescription: '18ct diamond ring', agreedPlan: '£100 a month', notes: null,
  startDate: '2026-12-01T10:00:00.000Z', depositMethod: 'CARD',
  customer: { id: 'c1', title: 'Mrs', firstName: 'Grace', lastName: 'Hill', phone: '07700 900123', houseNumber: '12', address: 'High Road', postalCode: 'NG9 2JQ' },
  totalPrice: 1200, deposit: 200, totalPaid: 300, outstanding: 900, status: 'OUTSTANDING', balanceAfterDeposit: 1000,
  lastPaymentAt: '2027-01-01T00:00:00.000Z',
  payments: [{ id: 'pay1', paidAt: '2027-01-01T00:00:00.000Z', amount: 100, method: 'CASH', note: null, recordedBy: 'Rachel Shop', balanceAfter: 900 }],
};
const paid: InstalmentPlan = { ...plan, id: 'p2', reference: 'INS-0002', itemDescription: 'Gold chain', totalPaid: 1200, outstanding: 0, status: 'FULLY_PAID' };
const listOf = (data: InstalmentPlan[]) => ({
  data, meta: { page: 1, limit: 200, total: data.length, totalPages: 1 },
  summary: { records: 2, outstandingRecords: 1, totalOutstanding: 900 },
});

beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue(listOf([plan, paid]));
});

describe('InstalmentsPage', () => {
  it('lists each record with what was paid, what is owed and its status', async () => {
    render(<InstalmentsPage />);
    const row = within((await screen.findByText('INS-0001')).closest('tr')!);
    expect(row.getByText('Mrs Grace Hill')).toBeInTheDocument();
    expect(row.getByText('18ct diamond ring')).toBeInTheDocument();
    expect(row.getByText('£1,200.00')).toBeInTheDocument();
    expect(row.getByText('£300.00')).toBeInTheDocument();
    expect(row.getByText('£900.00')).toBeInTheDocument();
    expect(row.getByText('Outstanding')).toBeInTheDocument();
    expect(within(screen.getByText('INS-0002').closest('tr')!).getByText('Fully paid')).toBeInTheDocument();
    expect(screen.getByText('Total outstanding').nextSibling?.textContent).toBe('£900.00');
  });

  it('filters to outstanding records and searches on the server', async () => {
    render(<InstalmentsPage />);
    await screen.findByText('INS-0001');
    fireEvent.click(screen.getByRole('button', { name: 'Outstanding' }));
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'outstanding' })));

    fireEvent.change(screen.getByLabelText('Search instalment records'), { target: { value: 'hill' } });
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'hill', status: 'outstanding' })));
  });

  it('opens a record when its row is clicked', async () => {
    render(<InstalmentsPage />);
    fireEvent.click(await screen.findByText('INS-0001'));
    expect(await screen.findByText('Payment history')).toBeInTheDocument();
  });
});

describe('InstalmentDetailDialog', () => {
  it('shows the full history with the balance after each payment', () => {
    render(<InstalmentDetailDialog plan={plan} onClose={() => {}} onChanged={() => {}} />);
    const rows = screen.getAllByRole('row').map(r => r.textContent);
    expect(rows.some(r => r?.includes('Deposit') && r.includes('£200.00') && r.includes('Card') && r.includes('£1,000.00'))).toBe(true);
    expect(rows.some(r => r?.includes('Payment 1') && r.includes('£100.00') && r.includes('Cash') && r.includes('Rachel Shop') && r.includes('£900.00'))).toBe(true);
    expect(screen.getByText('12 High Road, NG9 2JQ')).toBeInTheDocument();
  });

  it('records a payment with its date, amount and method', async () => {
    const onChanged = vi.fn();
    api.recordPayment.mockResolvedValue({ ...plan, totalPaid: 550, outstanding: 650 });
    render(<InstalmentDetailDialog plan={plan} onClose={() => {}} onChanged={onChanged} />);

    fireEvent.change(screen.getByLabelText('Payment date'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByLabelText('Amount received (£)'), { target: { value: '250' } });
    fireEvent.change(screen.getByLabelText('Payment method'), { target: { value: 'CARD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));

    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledWith('p1', { amount: 250, method: 'CARD', paidAt: '2026-12-20' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ outstanding: 650 })));
  });

  it('refuses more than is owed without calling the server', () => {
    render(<InstalmentDetailDialog plan={plan} onClose={() => {}} onChanged={() => {}} />);
    fireEvent.change(screen.getByLabelText('Amount received (£)'), { target: { value: '900.01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(screen.getByRole('alert').textContent).toBe('Only £900.00 is outstanding.');
    expect(api.recordPayment).not.toHaveBeenCalled();
  });

  it('takes no more payments once fully paid', () => {
    render(<InstalmentDetailDialog plan={paid} onClose={() => {}} onChanged={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Record payment' })).not.toBeInTheDocument();
    expect(screen.getByText(/fully paid\. No more payments/)).toBeInTheDocument();
  });
});

describe('NewInstalmentDialog', () => {
  it('creates a record for a new customer with the price, deposit and plan', async () => {
    const onCreated = vi.fn();
    customers.createCustomer.mockResolvedValue({ id: 'c-new' });
    api.create.mockResolvedValue({ ...plan, reference: 'INS-0003' });
    render(<NewInstalmentDialog open onClose={() => {}} onCreated={onCreated} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add a new customer' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Mr' } });
    fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Tom' } });
    fireEvent.change(screen.getByLabelText('Surname *'), { target: { value: 'Reed' } });
    fireEvent.change(screen.getByLabelText('Landline'), { target: { value: '0115 496 0000' } });
    fireEvent.change(screen.getByLabelText('Item description *'), { target: { value: 'Gold watch' } });
    fireEvent.change(screen.getByLabelText('Total purchase price (£) *'), { target: { value: '800' } });
    fireEvent.change(screen.getByLabelText('Initial deposit (£)'), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('Deposit paid by'), { target: { value: 'CARD' } });
    fireEvent.change(screen.getByLabelText('Agreed payment plan *'), { target: { value: '£50 a fortnight' } });
    expect(screen.getByText('£650.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create record' }));

    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(customers.createCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Mr', firstName: 'Tom', lastName: 'Reed', landline: '0115 496 0000', phone: '' }),
    );
    expect(api.create).toHaveBeenCalledWith({
      customerId: 'c-new', itemDescription: 'Gold watch', reference: undefined,
      totalPrice: 800, deposit: 150, depositMethod: 'CARD', agreedPlan: '£50 a fortnight',
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
  });

  it('says what is missing and creates nothing', async () => {
    render(<NewInstalmentDialog open onClose={() => {}} onCreated={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create record' }));
    expect(await screen.findByText('Choose a customer or add a new one')).toBeInTheDocument();
    expect(screen.getByText('Item description is required')).toBeInTheDocument();
    expect(screen.getByText('Enter the total purchase price')).toBeInTheDocument();
    expect(screen.getByText('Enter the agreed payment plan')).toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
  });
});
