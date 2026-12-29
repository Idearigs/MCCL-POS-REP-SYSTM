import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  InstalmentPlan,
  PaymentMethod,
  instalmentService,
  methodLabel,
  money,
  statusLabel,
} from '@/services/instalmentService';
import { customerAddressLine, customerFullName } from '@/utils/customerDetails';

interface InstalmentDetailDialogProps {
  plan: InstalmentPlan | null;
  onClose: () => void;
  /** Called with the fresh record after a payment is recorded. */
  onChanged: (plan: InstalmentPlan) => void;
}

const today = (): string => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const formatDate = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

export const StatusBadge: React.FC<{ status: InstalmentPlan['status'] }> = ({ status }) => (
  <span
    className={`inline-block rounded px-2.5 py-1 text-sm font-medium ${
      status === 'FULLY_PAID' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'
    }`}
  >
    {statusLabel(status)}
  </span>
);

/** One instalment record: the purchase, what is owed, the full payment history, and taking a payment. */
const InstalmentDetailDialog: React.FC<InstalmentDetailDialogProps> = ({ plan, onClose, onChanged }) => {
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [paidAt, setPaidAt] = useState(today());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setAmount(''); setMethod('CASH'); setPaidAt(today()); setError(null);
  }, [plan?.id]);

  if (!plan) return null;

  const record = async () => {
    const value = Math.round(Number(amount) * 100) / 100;
    if (!amount.trim() || !Number.isFinite(value) || value <= 0) {
      setError('Enter the amount received.');
      return;
    }
    if (value > plan.outstanding) {
      setError(`Only ${money(plan.outstanding)} is outstanding.`);
      return;
    }
    if (!paidAt) {
      setError('Enter the payment date.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const updated = await instalmentService.recordPayment(plan.id, { amount: value, method, paidAt });
      toast.success(
        updated.status === 'FULLY_PAID'
          ? `Payment recorded. ${updated.reference} is now fully paid.`
          : `Payment recorded. ${money(updated.outstanding)} still outstanding.`,
      );
      setAmount('');
      onChanged(updated);
    } catch (err: any) {
      setError(err?.message || 'The payment was not recorded.');
    } finally {
      setSaving(false);
    }
  };

  const customer = plan.customer;
  const address = customer ? customerAddressLine(customer) : '';

  return (
    <Dialog open onOpenChange={next => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-[760px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            Instalment {plan.reference}
            <StatusBadge status={plan.status} />
          </DialogTitle>
          <DialogDescription>Started {formatDate(plan.startDate)}</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="rounded-md border p-3 space-y-1">
            <p className="text-xs font-semibold uppercase text-muted-foreground">Customer</p>
            <p className="font-medium">{customer ? customerFullName(customer) : 'Unknown customer'}</p>
            {customer?.phone && <p className="text-sm text-gray-600">Mobile: {customer.phone}</p>}
            {customer?.landline && <p className="text-sm text-gray-600">Landline: {customer.landline}</p>}
            {customer?.email && <p className="text-sm text-gray-600">{customer.email}</p>}
            {address && <p className="text-sm text-gray-600">{address}</p>}
          </div>
          <div className="rounded-md border p-3 space-y-1">
            <p className="text-xs font-semibold uppercase text-muted-foreground">Item</p>
            <p className="font-medium whitespace-pre-wrap">{plan.itemDescription}</p>
            <p className="text-xs font-semibold uppercase text-muted-foreground pt-2">Agreed payment plan</p>
            <p className="text-sm whitespace-pre-wrap">{plan.agreedPlan}</p>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ['Total price', money(plan.totalPrice)],
            ['Deposit', money(plan.deposit)],
            ['Total paid', money(plan.totalPaid)],
            ['Outstanding', money(plan.outstanding)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-md bg-gray-50 p-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-lg font-semibold">{value}</dd>
            </div>
          ))}
        </dl>

        {plan.status === 'OUTSTANDING' ? (
          <form
            className="rounded-md border p-3 space-y-3"
            onSubmit={event => {
              event.preventDefault();
              record();
            }}
          >
            <p className="font-medium">Record a payment</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="space-y-1">
                <Label htmlFor="payment-date">Payment date</Label>
                <Input id="payment-date" type="date" value={paidAt} max={today()} onChange={event => setPaidAt(event.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="payment-amount">Amount received (£)</Label>
                <Input
                  id="payment-amount"
                  type="number" inputMode="decimal" min="0" step="0.01"
                  value={amount}
                  onChange={event => setAmount(event.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="payment-method">Payment method</Label>
                <select
                  id="payment-method"
                  value={method}
                  onChange={event => setMethod(event.target.value as PaymentMethod)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="CASH">Cash</option>
                  <option value="CARD">Card</option>
                </select>
              </div>
              <div className="flex items-end">
                <Button type="submit" disabled={saving} className="w-full">
                  {saving ? 'Saving…' : 'Record payment'}
                </Button>
              </div>
            </div>
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          </form>
        ) : (
          <p className="rounded-md bg-green-50 border border-green-200 px-3 py-2 text-sm text-green-800">
            This purchase is fully paid. No more payments can be recorded.
          </p>
        )}

        <div>
          <p className="font-medium mb-2">Payment history</p>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-gray-50 text-left">
                  <th className="px-3 py-2 font-semibold">Date</th>
                  <th className="px-3 py-2 font-semibold">Payment</th>
                  <th className="px-3 py-2 font-semibold text-right">Amount</th>
                  <th className="px-3 py-2 font-semibold">Method</th>
                  <th className="px-3 py-2 font-semibold">Taken by</th>
                  <th className="px-3 py-2 font-semibold text-right">Balance after</th>
                </tr>
              </thead>
              <tbody>
                {plan.deposit > 0 && (
                  <tr className="border-b">
                    <td className="px-3 py-2 whitespace-nowrap">{formatDate(plan.startDate)}</td>
                    <td className="px-3 py-2">Deposit</td>
                    <td className="px-3 py-2 text-right">{money(plan.deposit)}</td>
                    <td className="px-3 py-2">{methodLabel(plan.depositMethod)}</td>
                    <td className="px-3 py-2" />
                    <td className="px-3 py-2 text-right">{money(plan.balanceAfterDeposit)}</td>
                  </tr>
                )}
                {plan.payments.map((payment, index) => (
                  <tr key={payment.id} className="border-b last:border-b-0">
                    <td className="px-3 py-2 whitespace-nowrap">{formatDate(payment.paidAt)}</td>
                    <td className="px-3 py-2">Payment {index + 1}</td>
                    <td className="px-3 py-2 text-right">{money(payment.amount)}</td>
                    <td className="px-3 py-2">{methodLabel(payment.method)}</td>
                    <td className="px-3 py-2">{payment.recordedBy ?? ''}</td>
                    <td className="px-3 py-2 text-right">{money(payment.balanceAfter)}</td>
                  </tr>
                ))}
                {plan.deposit <= 0 && plan.payments.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-3 py-4 text-center text-muted-foreground">No payments yet.</td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t bg-gray-50 font-semibold">
                  <td className="px-3 py-2" colSpan={2}>Total paid</td>
                  <td className="px-3 py-2 text-right">{money(plan.totalPaid)}</td>
                  <td className="px-3 py-2" colSpan={2}>Outstanding</td>
                  <td className="px-3 py-2 text-right">{money(plan.outstanding)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default InstalmentDetailDialog;
