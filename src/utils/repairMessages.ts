/**
 * Texts to a customer about a repair.
 *
 * The reference in a text is the shop's own Repair ID (the one written on the
 * customer's ticket). Only when a repair has none do we fall back to the
 * system's REP-… number.
 */

export interface RepairForMessage {
  rmaId?: string | null;
  repairNumber?: string | null;
  itemDescription?: string | null;
}

export const repairReference = (repair: RepairForMessage): string =>
  repair.rmaId?.trim() || repair.repairNumber?.trim() || '';

const referenceLine = (repair: RepairForMessage): string => {
  const reference = repairReference(repair);
  return reference ? ` Reference: ${reference}` : '';
};

export const BUILT_IN_TEMPLATES: { key: string; label: string }[] = [
  { key: 'received', label: 'Repair Received' },
  { key: 'quoted', label: 'Quote Prepared' },
  { key: 'approved', label: 'Repair Approved' },
  { key: 'inProgress', label: 'In Progress' },
  { key: 'completed', label: 'Completed' },
  { key: 'readyForCollection', label: 'Ready for Collection' },
];

export const builtInMessage = (key: string, repair: RepairForMessage): string => {
  const item = repair.itemDescription?.trim() || 'item';
  const ref = referenceLine(repair);
  switch (key) {
    case 'received':
      return `Hello, we have received your ${item} for repair. We will contact you shortly with an estimate.${ref}`;
    case 'quoted':
      return `We have prepared a quote for your ${item} repair. Please contact us to discuss the details.${ref}`;
    case 'approved':
      return `Thank you for approving the repair. We will begin work on your ${item} shortly.${ref}`;
    case 'inProgress':
      return `Your ${item} repair is now in progress. We will notify you when it's ready for collection.${ref}`;
    case 'completed':
      return `Good news! Your ${item} repair is complete and ready for collection. Please contact us to arrange pickup.${ref}`;
    case 'readyForCollection':
      return `Your ${item} is ready for collection! Please visit us at your earliest convenience.${ref}`;
    default:
      return '';
  }
};

/**
 * Fill a shop's saved template: {CUSTOMER} is the customer's first name and
 * {RMA} is the Repair ID.
 */
export const fillSavedTemplate = (
  content: string,
  repair: RepairForMessage,
  customerFirstName?: string | null,
): string =>
  content
    .replace(/\{CUSTOMER\}/gi, customerFirstName?.trim() || '')
    .replace(/\{RMA\}/gi, repairReference(repair))
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
