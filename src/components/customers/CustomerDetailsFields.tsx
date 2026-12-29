import React from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CUSTOMER_TITLES, CustomerDetails } from '@/utils/customerDetails';

interface CustomerDetailsFieldsProps {
  value: CustomerDetails;
  onChange: (next: CustomerDetails) => void;
  errors?: Partial<Record<keyof CustomerDetails | 'contact', string>>;
  /** Prefix for field ids, so two copies can share a page. */
  idPrefix?: string;
}

/**
 * The fields for a new customer: title, first name and surname, mobile and
 * landline, email, and the address as house number, street and postcode.
 */
const CustomerDetailsFields: React.FC<CustomerDetailsFieldsProps> = ({ value, onChange, errors = {}, idPrefix = 'customer' }) => {
  const set = (field: keyof CustomerDetails) =>
    (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      onChange({ ...value, [field]: event.target.value });
  const id = (field: string) => `${idPrefix}-${field}`;
  const bad = (field: keyof CustomerDetails | 'contact') => (errors[field] ? 'border-red-500' : '');

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-6">
      <div className="space-y-2 sm:col-span-1">
        <Label htmlFor={id('title')}>Title</Label>
        <select
          id={id('title')}
          value={value.title}
          onChange={set('title')}
          className="flex h-10 w-full rounded-md border border-input bg-background px-2 text-sm"
        >
          <option value="">—</option>
          {CUSTOMER_TITLES.map(title => (
            <option key={title} value={title}>{title}</option>
          ))}
        </select>
      </div>

      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor={id('firstName')}>First name *</Label>
        <Input id={id('firstName')} value={value.firstName} onChange={set('firstName')} className={bad('firstName')} autoComplete="off" />
        {errors.firstName && <p className="text-xs text-red-500">{errors.firstName}</p>}
      </div>

      <div className="space-y-2 sm:col-span-3">
        <Label htmlFor={id('surname')}>Surname *</Label>
        <Input id={id('surname')} value={value.surname} onChange={set('surname')} className={bad('surname')} autoComplete="off" />
        {errors.surname && <p className="text-xs text-red-500">{errors.surname}</p>}
      </div>

      <div className="space-y-2 sm:col-span-3">
        <Label htmlFor={id('mobile')}>Mobile</Label>
        <Input id={id('mobile')} type="tel" inputMode="tel" value={value.mobile} onChange={set('mobile')} className={bad('contact')} placeholder="e.g. 07700 900123" autoComplete="off" />
      </div>

      <div className="space-y-2 sm:col-span-3">
        <Label htmlFor={id('landline')}>Landline</Label>
        <Input id={id('landline')} type="tel" inputMode="tel" value={value.landline} onChange={set('landline')} className={bad('contact')} placeholder="e.g. 0115 496 0000" autoComplete="off" />
      </div>

      <div className="space-y-2 sm:col-span-6">
        <Label htmlFor={id('email')}>Email</Label>
        <Input id={id('email')} type="email" value={value.email} onChange={set('email')} className={bad('contact')} autoComplete="off" />
        {errors.contact && <p className="text-xs text-red-500">{errors.contact}</p>}
      </div>

      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor={id('houseNumber')}>House number</Label>
        <Input id={id('houseNumber')} value={value.houseNumber} onChange={set('houseNumber')} autoComplete="off" />
      </div>

      <div className="space-y-2 sm:col-span-4">
        <Label htmlFor={id('street')}>Street name</Label>
        <Input id={id('street')} value={value.street} onChange={set('street')} autoComplete="off" />
      </div>

      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor={id('postcode')}>Postcode</Label>
        <Input id={id('postcode')} value={value.postcode} onChange={set('postcode')} className="uppercase" autoComplete="off" />
      </div>
    </div>
  );
};

export default CustomerDetailsFields;
