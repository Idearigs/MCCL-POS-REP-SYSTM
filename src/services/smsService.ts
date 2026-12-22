import { apiClient } from './apiClient';

/** Longest text allowed (three text parts). */
export const SMS_MAX_LENGTH = 459;

export interface SmsStatus {
  canSend: boolean;
  number: string | null;
  message: string | null;
}

export interface SmsSendResult {
  success: boolean;
  messageId?: string;
  message?: string;
  error?: string;
}

export interface SmsMessage {
  id: string;
  text: string;
  senderName: string | null;
  sentAt: string;
  status: 'sent' | 'failed';
  statusDetail: string | null;
  repairId: string | null;
}

/** What staff see for a text the shop sent. */
export const smsStatusLabel = (message: SmsMessage): string =>
  message.status === 'sent'
    ? 'Sent'
    : message.statusDetail
      ? `Not sent: ${message.statusDetail}`
      : 'Not sent';

export const smsService = {
  getStatus: () => apiClient.get<SmsStatus>('/sms/status'),

  send: (input: { to: string; message: string; repairId?: string; customerId?: string }) =>
    apiClient.post<SmsSendResult>('/sms/send', input),

  getRepairMessages: (repairId: string) =>
    apiClient.get<{ messages: SmsMessage[] }>('/sms/messages', { repairId }),
};
