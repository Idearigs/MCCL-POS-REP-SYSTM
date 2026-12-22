import { randomUUID } from 'crypto';

/** Longest text allowed: three text parts. */
export const SMS_MAX_LENGTH = 459;

/**
 * A phone number in E.164 (`+447700900123`), or null when it can't be one.
 * UK numbers typed nationally become `+44…`.
 */
export function toE164(input: string | null | undefined): string | null {
  if (!input) return null;
  // Strip spaces, brackets, dots and dashes.
  let value = String(input).replace(/[\s().-]/g, '');
  if (value.startsWith('00')) {
    value = `+${value.slice(2)}`; // 0044… → +44…
  } else if (value.startsWith('0')) {
    value = `+44${value.slice(1)}`; // 07700… → +447700…
  } else if (/^44\d{10}$/.test(value)) {
    value = `+${value}`; // 447700900123, as older records were saved
  }
  if (value.startsWith('+440')) {
    value = `+44${value.slice(4)}`; // +44 (0)7700… → +447700…
  }
  return /^\+\d{7,15}$/.test(value) ? value : null;
}

/** A new random ID (UUID v4) for a text. */
export const newId = (): string => randomUUID();

/** The trimmed text if it can be sent, otherwise why not. */
export function checkText(
  text: string | null | undefined,
): { ok: true; text: string } | { ok: false; error: string } {
  const trimmed = (text ?? '').trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'The text is empty.' };
  }
  if (trimmed.length > SMS_MAX_LENGTH) {
    return {
      ok: false,
      error: `The text is ${trimmed.length} characters. The longest allowed is ${SMS_MAX_LENGTH}.`,
    };
  }
  return { ok: true, text: trimmed };
}

export interface RepairStatusSMSData {
  customerName: string;
  customerPhone: string;
  /** What the customer knows the job by: the shop's Repair ID, else the repair number. */
  repairNumber: string;
  oldStatus: string;
  newStatus: string;
  itemDescription: string;
  estimatedCompletionDate?: string;
  shopName: string;
  shopPhone: string;
}

/** The text sent to a customer when a repair's status changes. */
export function buildRepairStatusMessage(data: RepairStatusSMSData): string {
  const templates: Record<string, string> = {
    RECEIVED: `Your jewelry repair (${data.repairNumber}) for "${data.itemDescription}" has been received and is being assessed.`,
    QUOTED: `A quote is ready for repair ${data.repairNumber} - "${data.itemDescription}". Please contact us to approve.`,
    APPROVED: `Repair ${data.repairNumber} approved and work will begin shortly. "${data.itemDescription}".`,
    IN_PROGRESS: `Your repair ${data.repairNumber} is now in progress. "${data.itemDescription}" is being worked on.`,
    COMPLETED: `Great news! Your repair ${data.repairNumber} is complete. "${data.itemDescription}" is ready for collection.`,
    READY_FOR_COLLECTION: `Your repair ${data.repairNumber} - "${data.itemDescription}" is ready for collection at our shop.`,
    COLLECTED: `Thank you! Repair ${data.repairNumber} has been collected. We hope you love your restored "${data.itemDescription}".`,
    CANCELLED: `Repair ${data.repairNumber} for "${data.itemDescription}" has been cancelled.`,
  };

  let msg =
    templates[data.newStatus] ??
    `Update for repair ${data.repairNumber} - "${data.itemDescription}": ${data.newStatus}`;

  if (
    data.estimatedCompletionDate &&
    ['IN_PROGRESS', 'APPROVED'].includes(data.newStatus)
  ) {
    msg += ` Est. completion: ${data.estimatedCompletionDate}.`;
  }

  msg += ` ${data.shopName}${data.shopPhone ? ` - ${data.shopPhone}` : ''}`;

  if (msg.length > SMS_MAX_LENGTH) {
    msg = msg.substring(0, SMS_MAX_LENGTH - 3) + '...';
  }
  return msg;
}
