import React, { useEffect, useState } from 'react';
import { ImageOff, Trash2, X } from 'lucide-react';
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
  /** The repair's photos; the first one is shown as the thumbnail. */
  images?: string[];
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

/** A small photo of the item; click it to see the photo larger. */
const Thumbnail: React.FC<{ src?: string; label: string; onView: () => void }> = ({ src, label, onView }) => {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return (
      <div
        aria-hidden="true"
        className="flex h-12 w-12 items-center justify-center rounded border border-gray-200 bg-gray-50 text-gray-300"
      >
        <ImageOff size={16} />
      </div>
    );
  }
  return (
    <button
      type="button"
      aria-label={`View photo for ${label}`}
      title="View photo"
      onClick={event => {
        event.stopPropagation();
        onView();
      }}
      className="block h-12 w-12 overflow-hidden rounded border border-gray-200 bg-gray-50 hover:ring-2 hover:ring-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
    >
      <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setBroken(true)} />
    </button>
  );
};

/** The repairs list: one row per repair, click a row to open it. */
const RepairsTable: React.FC<RepairsTableProps> = ({ rows, getTag, onOpen, onDelete }) => {
  const [preview, setPreview] = useState<{ src: string; label: string } | null>(null);

  useEffect(() => {
    if (!preview) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreview(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview]);

  return (
  <div className="bg-white rounded-lg border border-gray-200 shadow-sm overflow-x-auto">
    <table className="w-full border-collapse min-w-[980px]">
      <thead>
        <tr className="border-b-2 border-gray-200">
          <th className={`${headCell} w-[72px]`}>Photo</th>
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
          const label = row.rmaId || row.repairNumber || row.customerName;
          const photo = row.images?.[0];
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
              <td className="px-4 py-3 align-middle">
                <Thumbnail
                  src={photo}
                  label={label}
                  onView={() => photo && setPreview({ src: photo, label })}
                />
              </td>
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

    {preview && (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Photo for ${preview.label}`}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6"
        onClick={() => setPreview(null)}
      >
        <div className="relative" onClick={event => event.stopPropagation()}>
          <img
            src={preview.src}
            alt={`Photo for ${preview.label}`}
            className="max-h-[85vh] max-w-[90vw] rounded-lg bg-white shadow-2xl"
          />
          <button
            type="button"
            aria-label="Close photo"
            onClick={() => setPreview(null)}
            className="absolute -right-3 -top-3 flex h-9 w-9 items-center justify-center rounded-full bg-white text-gray-700 shadow-lg hover:bg-gray-100"
          >
            <X size={18} />
          </button>
        </div>
      </div>
    )}
  </div>
  );
};

export default RepairsTable;
