import React from 'react';
import { Trash2 } from 'lucide-react';
import RepairStatusBadge from './RepairStatusBadge';

export interface RepairsTableRow {
  id: string;
  customerName: string;
  /** The shop's own Repair ID (RMA id). */
  rmaId?: string | null;
  /** The system's REP-… number, shown only when there is no Repair ID. */
  repairNumber?: string;
  backendStatus: string;
  tagId?: string | null;
  createdAt: string;
  technician?: string;
  itemDescription: string;
  phoneNumber?: string;
}

interface RepairsTableProps {
  rows: RepairsTableRow[];
  getTag: (id: string) => { name: string; color: string } | undefined;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}

// Solid blocks, like the labels staff know from the old repair system.
const tagBlockClasses: Record<string, string> = {
  blue: 'bg-blue-500 text-white',
  yellow: 'bg-yellow-300 text-gray-900',
  orange: 'bg-orange-400 text-gray-900',
  red: 'bg-red-600 text-white',
  green: 'bg-green-300 text-gray-900',
  purple: 'bg-purple-500 text-white',
  pink: 'bg-pink-400 text-gray-900',
  gray: 'bg-gray-300 text-gray-900',
  cyan: 'bg-cyan-400 text-gray-900',
};

/** "21/12/2026, 19:18" */
export const formatCreated = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-GB', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
};

const headCell = 'px-4 py-4 text-left text-[15px] font-semibold text-gray-900 align-middle';
const cell = 'px-4 py-5 text-[15px] text-gray-800 align-middle';

/** The repairs list: one row per repair, click a row to open it. */
const RepairsTable: React.FC<RepairsTableProps> = ({ rows, getTag, onOpen, onDelete }) => (
  <div className="bg-white rounded-lg border border-gray-200 shadow-sm overflow-x-auto">
    <table className="w-full border-collapse min-w-[920px]">
      <thead>
        <tr className="border-b-2 border-gray-200">
          <th className={headCell}>Customer name</th>
          <th className={headCell}>RMA id</th>
          <th className={headCell}>Status</th>
          <th className={headCell}>Created date</th>
          <th className={headCell}>Technician</th>
          <th className={headCell}>Product</th>
          <th className={headCell}>Mobile</th>
          <th className={`${headCell} text-right`}>Actions</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(row => {
          const tag = row.tagId ? getTag(row.tagId) : undefined;
          const open = () => onOpen(row.id);
          return (
            <tr
              key={row.id}
              onClick={open}
              onKeyDown={event => {
                if (event.key === 'Enter') open();
              }}
              tabIndex={0}
              className="border-b border-gray-200 last:border-b-0 cursor-pointer hover:bg-gray-50 focus:bg-gray-50 focus:outline-none"
            >
              <td className={`${cell} max-w-[200px]`}>{row.customerName}</td>
              <td className={`${cell} whitespace-nowrap`}>{row.rmaId || row.repairNumber || ''}</td>
              <td className={cell}>
                {tag ? (
                  <span
                    className={`inline-block rounded px-3 py-1.5 font-medium leading-snug max-w-[170px] ${tagBlockClasses[tag.color] || tagBlockClasses.gray}`}
                  >
                    {tag.name}
                  </span>
                ) : (
                  <RepairStatusBadge status={row.backendStatus} />
                )}
              </td>
              <td className={`${cell} whitespace-nowrap`}>{formatCreated(row.createdAt)}</td>
              <td className={cell}>{row.technician || ''}</td>
              <td className={`${cell} max-w-[240px]`}>{row.itemDescription}</td>
              <td className={`${cell} whitespace-nowrap`}>{row.phoneNumber || ''}</td>
              <td className={`${cell} text-right`}>
                <button
                  type="button"
                  aria-label={`Delete repair ${row.rmaId || row.repairNumber || ''}`}
                  title="Delete repair"
                  onClick={event => {
                    event.stopPropagation();
                    onDelete(row.id);
                  }}
                  className="inline-flex h-9 w-9 items-center justify-center rounded text-gray-400 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 size={17} />
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
);

export default RepairsTable;
