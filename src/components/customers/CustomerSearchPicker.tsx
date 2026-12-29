import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Search, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { customerService } from '@/services/customerService';
import { customerFullName } from '@/utils/customerDetails';

export interface PickedCustomer {
  id: string;
  title?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  landline?: string | null;
  email?: string | null;
}

interface CustomerSearchPickerProps {
  onPick: (customer: PickedCustomer) => void;
  onAddNew: () => void;
  /** Shown under the box, e.g. "Choose a customer or add a new one". */
  error?: string;
}

const RESULTS = 8;

/**
 * Find an existing customer. The search runs on the server over every
 * customer, so one added a moment ago is found like any other. With nothing
 * typed it shows the most recently added customers.
 */
const CustomerSearchPicker: React.FC<CustomerSearchPickerProps> = ({ onPick, onAddNew, error }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PickedCustomer[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    const request = ++latest.current;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const found = await customerService.getCustomers(query.trim() || undefined, 1, RESULTS);
        if (request !== latest.current) return; // a newer search has started
        setResults((Array.isArray(found) ? found : found.data || []) as PickedCustomer[]);
        setFailed(false);
      } catch {
        if (request !== latest.current) return;
        setResults([]);
        setFailed(true);
      } finally {
        if (request === latest.current) setLoading(false);
      }
    }, query ? 300 : 0);
    return () => clearTimeout(timer);
  }, [query]);

  const typed = query.trim().length > 0;

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <Input
          type="search"
          aria-label="Search customers"
          placeholder="Search by name, phone, email or postcode…"
          value={query}
          onChange={event => setQuery(event.target.value)}
          className={`pl-9 ${error ? 'border-red-500' : ''}`}
          autoComplete="off"
        />
        {loading && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-gray-400" />}
      </div>

      {failed ? (
        <p role="alert" className="text-sm text-red-600">Couldn't search customers. Check the connection and try again.</p>
      ) : results.length > 0 ? (
        <div>
          {!typed && <p className="mb-1 text-xs text-muted-foreground">Recently added</p>}
          <ul className="max-h-56 overflow-y-auto rounded-md border divide-y">
            {results.map(customer => (
              <li key={customer.id}>
                <button
                  type="button"
                  onClick={() => onPick(customer)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-gray-50 focus:bg-gray-50 focus:outline-none"
                >
                  <span className="font-medium">{customerFullName(customer) || 'Unnamed customer'}</span>
                  <span className="text-sm text-muted-foreground">{customer.phone || customer.landline || customer.email || ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        !loading && typed && <p className="text-sm text-muted-foreground">No customers found for "{query.trim()}".</p>
      )}

      <Button type="button" variant="outline" size="sm" onClick={onAddNew}>
        <UserPlus className="mr-1 h-3 w-3" />
        Add a new customer
      </Button>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
};

export default CustomerSearchPicker;
