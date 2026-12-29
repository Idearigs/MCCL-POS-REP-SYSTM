/** Customer details the shop asked for: title, first name and surname, mobile and landline, address. */
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import CustomerDetailsFields from '@/components/customers/CustomerDetailsFields';
import {
  CUSTOMER_TITLES,
  CustomerDetails,
  customerAddressLine,
  customerDetailsErrors,
  customerFullName,
  emptyCustomerDetails,
  toCustomerPayload,
} from '@/utils/customerDetails';
import { DEFAULT_REPAIR_DAYS, defaultRepairDueDate } from '@/components/repair/NewRepairJobForm';

vi.mock('@/services/customerService', () => ({ customerService: {} }));

const full: CustomerDetails = {
  title: 'Mrs', firstName: ' Grace ', surname: ' Hill ', mobile: '07700 900123', landline: '0115 496 0000',
  email: '', houseNumber: '12', street: 'High Road', postcode: 'ng9 2jq',
};

describe('customer details', () => {
  it('offers the five titles', () => {
    expect([...CUSTOMER_TITLES]).toEqual(['Mr', 'Mrs', 'Miss', 'Ms', 'Dr']);
  });

  it('needs a first name, a surname and one way to reach the customer', () => {
    expect(customerDetailsErrors(emptyCustomerDetails)).toEqual({
      firstName: 'First name is required',
      surname: 'Surname is required',
      contact: 'Enter a mobile number, a landline or an email',
    });
    expect(customerDetailsErrors(full)).toEqual({});
    expect(customerDetailsErrors({ ...full, mobile: '', email: '' })).toEqual({}); // landline alone is enough
  });

  it('sends each detail to its own field', () => {
    expect(toCustomerPayload(full, 'Created for repair job')).toMatchObject({
      title: 'Mrs', firstName: 'Grace', lastName: 'Hill', phone: '07700 900123', landline: '0115 496 0000',
      email: undefined, houseNumber: '12', address: 'High Road', postalCode: 'NG9 2JQ',
      dataProcessingConsent: true,
    });
  });

  it('writes the name and address the way staff read them', () => {
    expect(customerFullName({ title: 'Mrs', firstName: 'Grace', lastName: 'Hill' })).toBe('Mrs Grace Hill');
    expect(customerFullName({ firstName: 'Grace', lastName: 'Hill' })).toBe('Grace Hill');
    expect(customerAddressLine({ houseNumber: '12', address: 'High Road', postalCode: 'NG9 2JQ' })).toBe('12 High Road, NG9 2JQ');
    expect(customerAddressLine({})).toBe('');
  });
});

describe('CustomerDetailsFields', () => {
  const Harness = ({ onChange }: { onChange: (d: CustomerDetails) => void }) => {
    const [value, setValue] = useState(emptyCustomerDetails);
    return <CustomerDetailsFields value={value} onChange={next => { setValue(next); onChange(next); }} />;
  };

  it('has a separate box for every detail', () => {
    render(<Harness onChange={() => {}} />);
    for (const label of ['Title', 'First name *', 'Surname *', 'Mobile', 'Landline', 'Email', 'House number', 'Street name', 'Postcode']) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect([...(screen.getByLabelText('Title') as HTMLSelectElement).options].map(o => o.value)).toEqual(['', 'Mr', 'Mrs', 'Miss', 'Ms', 'Dr']);
  });

  it('keeps what is typed in each box apart', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Dr' } });
    fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Sam' } });
    fireEvent.change(screen.getByLabelText('Surname *'), { target: { value: 'Lee' } });
    fireEvent.change(screen.getByLabelText('Landline'), { target: { value: '0115 496 0000' } });
    fireEvent.change(screen.getByLabelText('Postcode'), { target: { value: 'NG1 1AA' } });
    expect(onChange).toHaveBeenLastCalledWith({
      ...emptyCustomerDetails, title: 'Dr', firstName: 'Sam', surname: 'Lee', landline: '0115 496 0000', postcode: 'NG1 1AA',
    });
  });
});

describe('repair due date', () => {
  it('is 14 days after the repair is booked in', () => {
    expect(DEFAULT_REPAIR_DAYS).toBe(14);
    const due = defaultRepairDueDate(new Date(2026, 11, 29, 10, 0));
    expect([due.getFullYear(), due.getMonth() + 1, due.getDate()]).toEqual([2027, 1, 12]);
  });
});
