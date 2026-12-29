import React, { useState } from 'react';
import { Home, Mail, Pencil, Phone, PhoneCall, User } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import CustomerDetailsFields from '@/components/customers/CustomerDetailsFields';
import { customerService } from '@/services/customerService';
import {
  CustomerDetails,
  customerAddressLine,
  customerDetailsErrors,
  customerFullName,
} from '@/utils/customerDetails';

export interface RepairCustomer {
  id: string;
  title?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  landline?: string | null;
  email?: string | null;
  houseNumber?: string | null;
  address?: string | null;
  postalCode?: string | null;
}

interface RepairCustomerCardProps {
  customer: RepairCustomer | null;
  loading?: boolean;
  /** Shown when the customer record could not be loaded. */
  fallbackName?: string;
  onSaved: (customer: RepairCustomer) => void;
}

const toDetails = (customer: RepairCustomer): CustomerDetails => ({
  title: customer.title ?? '',
  firstName: customer.firstName ?? '',
  surname: customer.lastName ?? '',
  mobile: customer.phone ?? '',
  landline: customer.landline ?? '',
  email: customer.email ?? '',
  houseNumber: customer.houseNumber ?? '',
  street: customer.address ?? '',
  postcode: customer.postalCode ?? '',
});

/** The customer on a repair: who they are, how to reach them, and a way to fix their details. */
const RepairCustomerCard: React.FC<RepairCustomerCardProps> = ({ customer, loading, fallbackName, onSaved }) => {
  const [editing, setEditing] = useState(false);
  const [details, setDetails] = useState<CustomerDetails | null>(null);
  const [errors, setErrors] = useState<ReturnType<typeof customerDetailsErrors>>({});
  const [saving, setSaving] = useState(false);

  const startEdit = () => {
    if (!customer) return;
    setDetails(toDetails(customer));
    setErrors({});
    setEditing(true);
  };

  const save = async () => {
    if (!customer || !details) return;
    const found = customerDetailsErrors(details);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      // Empty strings are sent on purpose, so clearing a field clears it.
      const changes = {
        title: details.title || undefined,
        firstName: details.firstName.trim(),
        lastName: details.surname.trim(),
        phone: details.mobile.trim(),
        landline: details.landline.trim(),
        email: details.email.trim() || undefined,
        houseNumber: details.houseNumber.trim(),
        address: details.street.trim(),
        postalCode: details.postcode.trim().toUpperCase(),
      };
      const saved = await customerService.updateCustomer(customer.id, changes as any);
      onSaved({ ...customer, ...changes, ...(saved as any) });
      setEditing(false);
      toast.success('Customer details saved');
    } catch (error: any) {
      toast.error(error?.message || 'The customer details were not saved.');
    } finally {
      setSaving(false);
    }
  };

  const address = customer ? customerAddressLine(customer) : '';

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <User size={16} />
            Customer Details
          </span>
          {customer && !editing && (
            <Button type="button" variant="ghost" size="sm" onClick={startEdit} className="flex items-center gap-1">
              <Pencil size={14} />
              Edit
            </Button>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {editing && details ? (
          <div className="space-y-4">
            <CustomerDetailsFields value={details} onChange={setDetails} errors={errors} idPrefix="repair-customer" />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={saving}>
                Cancel
              </Button>
              <Button type="button" onClick={save} disabled={saving}>
                {saving ? 'Saving…' : 'Save customer'}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <p className="font-medium">
              {loading ? 'Loading...' : (customer && customerFullName(customer)) || fallbackName || 'Unknown customer'}
            </p>
            {customer?.phone && (
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <Phone size={14} />
                <span>Mobile: {customer.phone}</span>
              </div>
            )}
            {customer?.landline && (
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <PhoneCall size={14} />
                <span>Landline: {customer.landline}</span>
              </div>
            )}
            {customer?.email && (
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <Mail size={14} />
                {customer.email}
              </div>
            )}
            {address && (
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <Home size={14} />
                {address}
              </div>
            )}
            {!loading && !customer?.phone && !customer?.landline && (
              <div className="text-xs text-amber-600">No phone number available</div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
};

export default RepairCustomerCard;
