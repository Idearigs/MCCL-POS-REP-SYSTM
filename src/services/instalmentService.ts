import { apiClient } from './apiClient';

export type InstalmentStatus = 'OUTSTANDING' | 'FULLY_PAID';
export type PaymentMethod = 'CASH' | 'CARD';

export interface InstalmentCustomer {
  id: string;
  title?: string | null;
  firstName: string;
  lastName: string;
  phone?: string | null;
  landline?: string | null;
  email?: string | null;
  houseNumber?: string | null;
  address?: string | null;
  postalCode?: string | null;
}

export interface InstalmentPayment {
  id: string;
  paidAt: string;
  amount: number;
  method: PaymentMethod;
  note: string | null;
  recordedBy: string | null;
  /** What was still owed straight after this payment. */
  balanceAfter: number;
}

export interface InstalmentPlan {
  id: string;
  reference: string;
  itemDescription: string;
  agreedPlan: string;
  notes: string | null;
  startDate: string;
  depositMethod: PaymentMethod | null;
  customer: InstalmentCustomer | null;
  totalPrice: number;
  deposit: number;
  totalPaid: number;
  outstanding: number;
  status: InstalmentStatus;
  balanceAfterDeposit: number;
  lastPaymentAt: string | null;
  payments: InstalmentPayment[];
}

export interface InstalmentList {
  data: InstalmentPlan[];
  meta: { page: number; limit: number; total: number; totalPages: number };
  summary: { records: number; outstandingRecords: number; totalOutstanding: number };
}

export interface NewInstalmentPlan {
  customerId: string;
  itemDescription: string;
  reference?: string;
  totalPrice: number;
  deposit?: number;
  depositMethod?: PaymentMethod;
  agreedPlan: string;
  notes?: string;
}

/** "£1,200.00" */
export const money = (amount: number): string =>
  `£${amount.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const statusLabel = (status: InstalmentStatus): string =>
  status === 'FULLY_PAID' ? 'Fully paid' : 'Outstanding';

export const methodLabel = (method: string | null): string =>
  method === 'CASH' ? 'Cash' : method === 'CARD' ? 'Card' : '';

export const instalmentService = {
  list: (params: { search?: string; status?: 'outstanding' | 'paid'; page?: number; limit?: number }) =>
    apiClient.get<InstalmentList>('/instalments', {
      ...(params.search ? { search: params.search } : {}),
      ...(params.status ? { status: params.status } : {}),
      page: params.page ?? 1,
      limit: params.limit ?? 50,
    }),

  get: (id: string) => apiClient.get<InstalmentPlan>(`/instalments/${id}`),

  create: (plan: NewInstalmentPlan) => apiClient.post<InstalmentPlan>('/instalments', plan),

  update: (id: string, changes: { itemDescription?: string; reference?: string; agreedPlan?: string; notes?: string }) =>
    apiClient.patch<InstalmentPlan>(`/instalments/${id}`, changes),

  recordPayment: (id: string, payment: { amount: number; method: PaymentMethod; paidAt?: string; note?: string }) =>
    apiClient.post<InstalmentPlan>(`/instalments/${id}/payments`, payment),
};
