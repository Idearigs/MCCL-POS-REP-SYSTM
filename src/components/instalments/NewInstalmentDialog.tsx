import React, { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import CustomerDetailsFields from '@/components/customers/CustomerDetailsFields';
import { customerService } from '@/services/customerService';
import { InstalmentPlan, PaymentMethod, instalmentService, money } from '@/services/instalmentService';
import {
  CustomerDetails,
  customerDetailsErrors,
  customerFullName,
  emptyCustomerDetails,
  toCustomerPayload,
} from '@/utils/customerDetails';

interface PickedCustomer {
  id: string;
  title?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  landline?: string | null;
}

interface NewInstalmentDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (plan: InstalmentPlan) => void;
}

const amountOf = (text: string): number => Math.round(Number(text) * 100) / 100;

/** Start an instalment record: who is buying, what, the price, the deposit and the agreed plan. */
const NewInstalmentDialog: React.FC<NewInstalmentDialogProps> = ({ open, onClose, onCreated }) => {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<PickedCustomer[]>([]);
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [details, setDetails] = useState<CustomerDetails>(emptyCustomerDetails);
  const [detailErrors, setDetailErrors] = useState<ReturnType<typeof customerDetailsErrors>>({});
  const [itemDescription, setItemDescription] = useState('');
  const [reference, setReference] = useState('');
  const [totalPrice, setTotalPrice] = useState('');
  const [deposit, setDeposit] = useState('');
  const [depositMethod, setDepositMethod] = useState<PaymentMethod>('CASH');
  const [agreedPlan, setAgreedPlan] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A fresh form every time the window opens.
  useEffect(() => {
    if (!open) return;
    setSearch(''); setResults([]); setCustomer(null); setAddingCustomer(false);
    setDetails(emptyCustomerDetails); setDetailErrors({});
    setItemDescription(''); setReference(''); setTotalPrice(''); setDeposit('');
    setDepositMethod('CASH'); setAgreedPlan(''); setErrors({});
  }, [open]);

  const onSearch = (value: string) => {
    setSearch(value);
    if (debounce.current) clearTimeout(debounce.current);
    if (value.trim().length < 2) {
      setResults([]);
      return;
    }
    debounce.current = setTimeout(async () => {
      try {
        const found = await customerService.getCustomers(value.trim(), 1, 8);
        setResults((Array.isArray(found) ? found : found.data || []) as PickedCustomer[]);
      } catch {
        setResults([]);
      }
    }, 300);
  };

  const total = amountOf(totalPrice);
  const dep = deposit.trim() ? amountOf(deposit) : 0;
  const balance = Number.isFinite(total) && Number.isFinite(dep) ? Math.max(0, total - dep) : 0;

  const validate = (): boolean => {
    const found: Record<string, string> = {};
    if (!customer && !addingCustomer) found.customer = 'Choose a customer or add a new one';
    const customerErrors = !customer && addingCustomer ? customerDetailsErrors(details) : {};
    setDetailErrors(customerErrors);
    if (Object.keys(customerErrors).length > 0) found.customerDetails = 'Check the customer details';
    if (!itemDescription.trim()) found.itemDescription = 'Item description is required';
    if (!totalPrice.trim() || !Number.isFinite(total) || total <= 0) found.totalPrice = 'Enter the total purchase price';
    if (deposit.trim() && (!Number.isFinite(dep) || dep < 0)) found.deposit = 'Enter the deposit as an amount';
    else if (Number.isFinite(total) && dep > total) found.deposit = 'The deposit cannot be more than the total price';
    if (!agreedPlan.trim()) found.agreedPlan = 'Enter the agreed payment plan';
    setErrors(found);
    return Object.keys(found).length === 0;
  };

  const save = async () => {
    if (!validate()) return;
    setSaving(true);
    try {
      let customerId = customer?.id;
      if (!customerId) {
        const created = await customerService.createCustomer(
          toCustomerPayload(details, 'Created for an instalment purchase') as any,
        );
        customerId = created.id;
      }
      const plan = await instalmentService.create({
        customerId: String(customerId),
        itemDescription: itemDescription.trim(),
        reference: reference.trim() || undefined,
        totalPrice: total,
        deposit: dep,
        depositMethod: dep > 0 ? depositMethod : undefined,
        agreedPlan: agreedPlan.trim(),
      });
      toast.success(`Instalment record ${plan.reference} created`);
      onCreated(plan);
    } catch (error: any) {
      toast.error(error?.message || 'The instalment record was not created.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-[640px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New Instalment Purchase</DialogTitle>
          <DialogDescription>Record an item a customer is paying for in instalments.</DialogDescription>
        </DialogHeader>

        <form
          className="space-y-5"
          onSubmit={event => {
            event.preventDefault();
            save();
          }}
        >
          <div className="space-y-2">
            <Label>Customer *</Label>
            {customer ? (
              <div className="flex items-center justify-between rounded-md border border-green-200 bg-green-50 p-3">
                <div>
                  <p className="font-medium">{customerFullName(customer)}</p>
                  <p className="text-sm text-muted-foreground">{customer.phone || customer.landline || 'No phone number'}</p>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => setCustomer(null)}>Change</Button>
              </div>
            ) : addingCustomer ? (
              <div className="space-y-3 rounded-md border p-3">
                <CustomerDetailsFields value={details} onChange={setDetails} errors={detailErrors} idPrefix="instalment-customer" />
                <Button type="button" variant="outline" size="sm" onClick={() => setAddingCustomer(false)}>
                  <Search className="mr-1 h-3 w-3" />
                  Search existing customers instead
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                <Input
                  aria-label="Search customers"
                  type="search"
                  placeholder="Search by name, phone or email…"
                  value={search}
                  onChange={event => onSearch(event.target.value)}
                  className={errors.customer ? 'border-red-500' : ''}
                />
                {results.length > 0 && (
                  <ul className="max-h-48 overflow-y-auto rounded-md border divide-y">
                    {results.map(found => (
                      <li key={found.id}>
                        <button
                          type="button"
                          onClick={() => { setCustomer(found); setResults([]); setSearch(''); }}
                          className="w-full px-3 py-2 text-left hover:bg-gray-50"
                        >
                          <span className="font-medium">{customerFullName(found)}</span>
                          <span className="ml-2 text-sm text-muted-foreground">{found.phone || found.landline || ''}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <Button type="button" variant="outline" size="sm" onClick={() => setAddingCustomer(true)}>
                  Add a new customer
                </Button>
                {errors.customer && <p className="text-xs text-red-500">{errors.customer}</p>}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="instalment-item">Item description *</Label>
            <Textarea
              id="instalment-item"
              rows={2}
              value={itemDescription}
              onChange={event => setItemDescription(event.target.value)}
              className={errors.itemDescription ? 'border-red-500' : ''}
              placeholder="e.g. 18ct white gold diamond ring"
            />
            {errors.itemDescription && <p className="text-xs text-red-500">{errors.itemDescription}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="instalment-reference">Reference number</Label>
            <Input
              id="instalment-reference"
              value={reference}
              onChange={event => setReference(event.target.value)}
              placeholder="Leave empty to number it automatically"
              autoComplete="off"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="instalment-total">Total purchase price (£) *</Label>
              <Input
                id="instalment-total"
                type="number" inputMode="decimal" min="0" step="0.01"
                value={totalPrice}
                onChange={event => setTotalPrice(event.target.value)}
                className={errors.totalPrice ? 'border-red-500' : ''}
              />
              {errors.totalPrice && <p className="text-xs text-red-500">{errors.totalPrice}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="instalment-deposit">Initial deposit (£)</Label>
              <Input
                id="instalment-deposit"
                type="number" inputMode="decimal" min="0" step="0.01"
                value={deposit}
                onChange={event => setDeposit(event.target.value)}
                className={errors.deposit ? 'border-red-500' : ''}
              />
              {errors.deposit && <p className="text-xs text-red-500">{errors.deposit}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="instalment-deposit-method">Deposit paid by</Label>
              <select
                id="instalment-deposit-method"
                value={depositMethod}
                onChange={event => setDepositMethod(event.target.value as PaymentMethod)}
                disabled={!(dep > 0)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50"
              >
                <option value="CASH">Cash</option>
                <option value="CARD">Card</option>
              </select>
            </div>
          </div>

          {total > 0 && (
            <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">
              Outstanding after the deposit: <span className="font-semibold">{money(balance)}</span>
            </p>
          )}

          <div className="space-y-2">
            <Label htmlFor="instalment-plan">Agreed payment plan *</Label>
            <Textarea
              id="instalment-plan"
              rows={2}
              value={agreedPlan}
              onChange={event => setAgreedPlan(event.target.value)}
              className={errors.agreedPlan ? 'border-red-500' : ''}
              placeholder="e.g. £100 on the 1st of each month"
            />
            {errors.agreedPlan && <p className="text-xs text-red-500">{errors.agreedPlan}</p>}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Create record'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default NewInstalmentDialog;
