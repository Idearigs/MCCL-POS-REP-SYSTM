import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import MainLayout from '@/components/layout/MainLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import NewInstalmentDialog from '@/components/instalments/NewInstalmentDialog';
import InstalmentDetailDialog, { StatusBadge } from '@/components/instalments/InstalmentDetailDialog';
import { InstalmentList, InstalmentPlan, instalmentService, money } from '@/services/instalmentService';
import { customerFullName } from '@/utils/customerDetails';

type Filter = 'all' | 'outstanding' | 'paid';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'outstanding', label: 'Outstanding' },
  { key: 'paid', label: 'Fully paid' },
];

const formatDate = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';

const headCell = 'px-4 py-4 text-left text-[15px] font-semibold text-gray-900';
const cell = 'px-4 py-4 text-[15px] text-gray-800 align-middle';

/** Purchases being paid for in instalments: find a customer's record, see what is owed, take a payment. */
const InstalmentsPage: React.FC = () => {
  const [list, setList] = useState<InstalmentList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<InstalmentPlan | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (term: string, which: Filter) => {
    setLoading(true);
    setError(null);
    try {
      setList(
        await instalmentService.list({
          search: term.trim() || undefined,
          status: which === 'all' ? undefined : which,
          limit: 200,
        }),
      );
    } catch (err: any) {
      setError(err?.message || 'The instalment records could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load('', 'all');
  }, [load]);

  const onSearch = (value: string) => {
    setSearch(value);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => load(value, filter), 350);
  };

  const onFilter = (which: Filter) => {
    setFilter(which);
    load(search, which);
  };

  const rows = list?.data ?? [];

  return (
    <MainLayout pageTitle="Instalments">
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            ['Instalment records', list ? String(list.summary.records) : '—'],
            ['Still outstanding', list ? String(list.summary.outstandingRecords) : '—'],
            ['Total outstanding', list ? money(list.summary.totalOutstanding) : '—'],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
              <p className="text-sm text-gray-500">{label}</p>
              <p className="text-2xl font-semibold text-gray-900">{value}</p>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
            <Input
              type="search"
              aria-label="Search instalment records"
              placeholder="Search by customer, phone, reference or item…"
              className="pl-10 bg-white"
              value={search}
              onChange={event => onSearch(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {FILTERS.map(option => (
              <Button
                key={option.key}
                type="button"
                variant={filter === option.key ? 'default' : 'outline'}
                size="sm"
                aria-pressed={filter === option.key}
                onClick={() => onFilter(option.key)}
              >
                {option.label}
              </Button>
            ))}
            <Button type="button" onClick={() => setCreating(true)} className="ml-1">
              <Plus size={16} className="mr-1" />
              New Instalment
            </Button>
          </div>
        </div>

        {error ? (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-6 text-center">
            <p className="text-red-700">{error}</p>
            <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => load(search, filter)}>
              Try again
            </Button>
          </div>
        ) : loading && !list ? (
          <div className="rounded-lg border border-gray-200 bg-white p-10 text-center text-gray-500">Loading instalment records…</div>
        ) : rows.length === 0 ? (
          <div className="rounded-lg border border-gray-200 bg-white p-10 text-center text-gray-500">
            {search || filter !== 'all'
              ? 'No instalment records match.'
              : 'No instalment records yet. Use "New Instalment" to add the first one.'}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white shadow-sm">
            <table className="w-full min-w-[900px] border-collapse">
              <thead>
                <tr className="border-b-2 border-gray-200">
                  <th className={headCell}>Reference</th>
                  <th className={headCell}>Customer</th>
                  <th className={headCell}>Item</th>
                  <th className={`${headCell} text-right`}>Total price</th>
                  <th className={`${headCell} text-right`}>Total paid</th>
                  <th className={`${headCell} text-right`}>Outstanding</th>
                  <th className={headCell}>Status</th>
                  <th className={headCell}>Last payment</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(plan => (
                  <tr
                    key={plan.id}
                    tabIndex={0}
                    onClick={() => setSelected(plan)}
                    onKeyDown={event => {
                      if (event.key === 'Enter') setSelected(plan);
                    }}
                    className="cursor-pointer border-b border-gray-200 last:border-b-0 hover:bg-gray-50 focus:bg-gray-50 focus:outline-none"
                  >
                    <td className={`${cell} whitespace-nowrap font-medium`}>{plan.reference}</td>
                    <td className={cell}>
                      {plan.customer ? customerFullName(plan.customer) : 'Unknown customer'}
                      <span className="block text-sm text-gray-500">{plan.customer?.phone || plan.customer?.landline || ''}</span>
                    </td>
                    <td className={`${cell} max-w-[260px]`}>{plan.itemDescription}</td>
                    <td className={`${cell} text-right whitespace-nowrap`}>{money(plan.totalPrice)}</td>
                    <td className={`${cell} text-right whitespace-nowrap`}>{money(plan.totalPaid)}</td>
                    <td className={`${cell} text-right whitespace-nowrap font-semibold`}>{money(plan.outstanding)}</td>
                    <td className={cell}><StatusBadge status={plan.status} /></td>
                    <td className={`${cell} whitespace-nowrap`}>{formatDate(plan.lastPaymentAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <NewInstalmentDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={plan => {
          setCreating(false);
          setSelected(plan);
          load(search, filter);
        }}
      />

      <InstalmentDetailDialog
        plan={selected}
        onClose={() => setSelected(null)}
        onChanged={plan => {
          setSelected(plan);
          load(search, filter);
        }}
      />
    </MainLayout>
  );
};

export default InstalmentsPage;
