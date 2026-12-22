import { createHash, randomUUID } from 'crypto';

/** Longest text the cloud accepts: three text parts. */
export const SMS_MAX_LENGTH = 459;

/** Namespace for conversation IDs, fixed by the Truedesk Cloud contract. */
const THREAD_NAMESPACE = 'b8d2f0a4-3c1e-4e7b-9a56-0d4c2e8f1a37';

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

/** The conversation ID for a number: UUID v5 of the E.164 number. */
export function conversationId(e164: string): string {
  const namespace = Buffer.from(THREAD_NAMESPACE.replace(/-/g, ''), 'hex');
  const hash = createHash('sha1')
    .update(namespace)
    .update(Buffer.from(e164, 'utf8'))
    .digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

/** A new random ID (UUID v4) for a message or a change. */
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

/** ISO 8601 with offset, as the cloud expects for `sentAt`. */
export const isoWithOffset = (date: Date): string =>
  date.toISOString().replace('Z', '+00:00');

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
