/**
 * Picking a customer for a repair searches every customer on the server, so a
 * customer added with the previous repair is found for the next one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const customers = vi.hoisted(() => ({ getCustomers: vi.fn() }));
vi.mock('@/services/customerService', () => ({ customerService: customers }));

import CustomerSearchPicker from '@/components/customers/CustomerSearchPicker';

const grace = { id: 'c1', title: 'Mrs', firstName: 'Grace', lastName: 'Hill', phone: '07700 900123' };
const recent = { id: 'c2', firstName: 'Sam', lastName: 'Lee', landline: '0115 496 0000' };

beforeEach(() => {
  vi.clearAllMocks();
  customers.getCustomers.mockImplementation(async (search?: string) => ({
    data: search ? (/grace hill/i.test(search) ? [grace] : []) : [recent],
  }));
});

describe('CustomerSearchPicker', () => {
  it('shows the most recently added customers before anything is typed', async () => {
    render(<CustomerSearchPicker onPick={() => {}} onAddNew={() => {}} />);
    expect(await screen.findByText('Sam Lee')).toBeInTheDocument();
    expect(screen.getByText('Recently added')).toBeInTheDocument();
    expect(customers.getCustomers).toHaveBeenCalledWith(undefined, 1, 8);
  });

  it('asks the server for what was typed, rather than filtering a loaded list', async () => {
    const onPick = vi.fn();
    render(<CustomerSearchPicker onPick={onPick} onAddNew={() => {}} />);
    await screen.findByText('Sam Lee');

    fireEvent.change(screen.getByLabelText('Search customers'), { target: { value: 'grace hill' } });
    await waitFor(() => expect(customers.getCustomers).toHaveBeenLastCalledWith('grace hill', 1, 8));
    fireEvent.click(await screen.findByText('Mrs Grace Hill'));
    expect(onPick).toHaveBeenCalledWith(grace);
  });

  it('says when nobody matches and still offers to add a new customer', async () => {
    const onAddNew = vi.fn();
    render(<CustomerSearchPicker onPick={() => {}} onAddNew={onAddNew} />);
    fireEvent.change(screen.getByLabelText('Search customers'), { target: { value: 'nobody' } });
    expect(await screen.findByText('No customers found for "nobody".')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add a new customer' }));
    expect(onAddNew).toHaveBeenCalled();
  });

  it('says so when the search fails', async () => {
    customers.getCustomers.mockRejectedValue(new Error('offline'));
    render(<CustomerSearchPicker onPick={() => {}} onAddNew={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't search customers");
  });
});
