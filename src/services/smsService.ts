import { apiClient } from './apiClient';

/** Longest text Truedesk Cloud accepts (three text parts). */
export const SMS_MAX_LENGTH = 459;

export interface SmsStatus {
  state: 'not_connected' | 'disconnected' | 'off' | 'ready';
  canSend: boolean;
  number: string | null;
  shopName: string | null;
  message: string | null;
}

export interface SmsSendResult {
  success: boolean;
  queued: boolean;
  messageId?: string;
  message?: string;
  error?: string;
}

export interface SmsMessage {
  id: string;
  direction: 'outgoing' | 'incoming';
  text: string;
  senderName: string | null;
  sentAt: string;
  status: 'queued' | 'sent' | 'delivered' | 'failed' | null;
  statusDetail: string | null;
  reply: 'yes' | 'no' | 'stop' | 'start' | 'other' | null;
  repairId: string | null;
}

export interface SmsConversation {
  messages: SmsMessage[];
  optedOut: boolean;
}

/** What staff see for a text the shop sent. */
export const smsStatusLabel = (message: SmsMessage): string => {
  switch (message.status) {
    case 'sent':
      return 'Sent';
    case 'delivered':
      return 'Delivered';
    case 'failed':
      return message.statusDetail ? `Not sent: ${message.statusDetail}` : 'Not sent';
    default:
      return 'Waiting to send';
  }
};

/** What staff see for a customer's reply. Uses the stored answer, never the text. */
export const smsReplyLabel = (message: SmsMessage): string => {
  switch (message.reply) {
    case 'yes':
      return 'Replied YES';
    case 'no':
      return 'Replied NO';
    case 'stop':
      return 'Replied STOP';
    case 'start':
      return 'Replied START';
    default:
      return `Replied: ${message.text}`;
  }
};

export const smsService = {
  getStatus: () => apiClient.get<SmsStatus>('/sms/status'),

  connect: (pairingCode: string) =>
    apiClient.post<SmsStatus>('/sms/connect', { pairingCode }),

  send: (input: {
    to: string;
    message: string;
    repairId?: string;
    customerId?: string;
    customerName?: string;
  }) => apiClient.post<SmsSendResult>('/sms/send', input),

  getRepairMessages: (repairId: string, refresh = false) =>
    apiClient.get<SmsConversation>('/sms/messages', {
      repairId,
      ...(refresh ? { refresh: 'true' } : {}),
    }),
};
