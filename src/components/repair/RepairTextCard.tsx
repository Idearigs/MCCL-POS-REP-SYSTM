import React, { useCallback, useEffect, useState } from 'react';
import { Check, CheckCheck, Clock, MessageSquare, Phone, RefreshCw, User, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useRepairMessages } from '@/contexts/RepairMessagesContext';
import {
  SMS_MAX_LENGTH,
  SmsConversation,
  SmsMessage,
  SmsStatus,
  smsReplyLabel,
  smsService,
  smsStatusLabel,
} from '@/services/smsService';
import {
  BUILT_IN_TEMPLATES,
  builtInMessage,
  fillSavedTemplate,
  repairReference,
} from '@/utils/repairMessages';

interface RepairTextCardProps {
  repair: {
    id: string;
    rmaId?: string | null;
    repairNumber?: string | null;
    itemDescription?: string | null;
  };
  customer: { id?: string; firstName?: string; lastName?: string; phone?: string | null } | null;
  loadingCustomer?: boolean;
}

const BLANK = 'custom';
const SAVED_PREFIX = 'saved:';

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const StatusIcon = ({ message }: { message: SmsMessage }) => {
  if (message.status === 'failed') return <XCircle size={14} className="text-red-600" />;
  if (message.status === 'delivered') return <CheckCheck size={14} className="text-green-600" />;
  if (message.status === 'sent') return <Check size={14} className="text-green-600" />;
  return <Clock size={14} className="text-gray-400" />;
};

/**
 * Text the customer about a repair. Texts go through Truedesk Cloud from the
 * shop's own number; delivery and the customer's YES / NO reply come back here.
 */
const RepairTextCard: React.FC<RepairTextCardProps> = ({ repair, customer, loadingCustomer }) => {
  const { templates: savedTemplates } = useRepairMessages();
  const [status, setStatus] = useState<SmsStatus | null>(null);
  const [conversation, setConversation] = useState<SmsConversation>({ messages: [], optedOut: false });
  const [template, setTemplate] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const loadMessages = useCallback(
    async (refresh: boolean) => {
      try {
        setConversation(await smsService.getRepairMessages(repair.id, refresh));
      } catch {
        // The list is a convenience; sending still works without it.
      }
    },
    [repair.id],
  );

  useEffect(() => {
    let cancelled = false;
    setTemplate('');
    setText('');
    setConversation({ messages: [], optedOut: false });
    smsService
      .getStatus()
      .then(result => { if (!cancelled) setStatus(result); })
      .catch(() => { if (!cancelled) setStatus(null); });
    loadMessages(false);
    return () => { cancelled = true; };
  }, [repair.id, loadMessages]);

  const templateText = (value: string): string => {
    if (!value || value === BLANK) return '';
    if (value.startsWith(SAVED_PREFIX)) {
      const saved = savedTemplates.find(t => t.id === value.slice(SAVED_PREFIX.length));
      return saved ? fillSavedTemplate(saved.content, repair, customer?.firstName) : '';
    }
    return builtInMessage(value, repair);
  };

  const chooseTemplate = (value: string) => {
    setTemplate(value);
    setText(templateText(value));
  };

  const refresh = async () => {
    setRefreshing(true);
    await loadMessages(true);
    setRefreshing(false);
  };

  const customerName = `${customer?.firstName ?? ''} ${customer?.lastName ?? ''}`.trim();
  const trimmed = text.trim();
  const tooLong = trimmed.length > SMS_MAX_LENGTH;
  const blocked =
    !status ? 'Checking whether texts are set up…'
    : !status.canSend ? status.message
    : conversation.optedOut ? "This customer replied STOP, so they can't be texted until they reply START."
    : customer && !customer.phone ? 'This customer has no phone number on file.'
    : null;
  const canSend = !blocked && !!customer?.phone && !!trimmed && !tooLong && !sending;

  const send = async () => {
    if (!canSend || !customer?.phone) return;
    setSending(true);
    try {
      const result = await smsService.send({
        to: customer.phone,
        message: trimmed,
        repairId: repair.id,
        customerId: customer.id,
        customerName: customerName || undefined,
      });
      if (result.success) {
        toast.success(
          result.queued
            ? 'Text saved. It will be sent as soon as the connection is back.'
            : `Text sent to ${customerName || 'the customer'}`,
        );
        setTemplate('');
        setText('');
      } else {
        toast.error(result.error || 'The text was not sent.');
      }
      await loadMessages(false);
    } catch (error: any) {
      toast.error(error?.message || 'The text was not sent.');
    } finally {
      setSending(false);
    }
  };

  const reference = repairReference(repair);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquare size={16} />
          Text the Customer
        </CardTitle>
        <p className="text-sm text-gray-600">
          {status?.canSend && status.number
            ? `Sent from the shop's number ${status.number}. Customers can reply YES or NO.`
            : 'Send the customer a text about this repair.'}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {customer && (
          <div className="p-3 bg-blue-50 rounded-lg border border-blue-200">
            <div className="flex items-start gap-3">
              <User size={16} className="text-blue-600 mt-1" />
              <div className="flex-1">
                <p className="font-medium text-blue-900">{customerName}</p>
                {customer.phone && (
                  <p className="text-sm text-blue-700 flex items-center gap-1 mt-1">
                    <Phone size={12} />
                    {customer.phone}
                  </p>
                )}
                {reference && <p className="text-sm text-blue-700 mt-1">Repair ID: {reference}</p>}
              </div>
            </div>
          </div>
        )}
        {!customer && loadingCustomer && (
          <div className="p-3 bg-gray-50 rounded-lg text-center text-gray-500">Loading customer information...</div>
        )}
        {!customer && !loadingCustomer && (
          <div className="p-3 bg-yellow-50 rounded-lg border border-yellow-200">
            <p className="text-sm text-yellow-800">Customer information not available</p>
          </div>
        )}

        {blocked && (
          <div role="alert" className="p-3 bg-yellow-50 rounded-lg border border-yellow-200 text-sm text-yellow-800">
            {blocked}
          </div>
        )}

        <div className="space-y-3">
          <div>
            <Label htmlFor="message-template">Message Template</Label>
            <Select value={template} onValueChange={chooseTemplate}>
              <SelectTrigger id="message-template" className="w-full">
                <SelectValue placeholder="Select a message template..." />
              </SelectTrigger>
              <SelectContent>
                {savedTemplates.map(saved => (
                  <SelectItem key={saved.id} value={`${SAVED_PREFIX}${saved.id}`}>{saved.name}</SelectItem>
                ))}
                {BUILT_IN_TEMPLATES.map(item => (
                  <SelectItem key={item.key} value={item.key}>{item.label}</SelectItem>
                ))}
                <SelectItem value={BLANK}>Start from Blank</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {template && (
            <div>
              <Label htmlFor="message-content">Message Content</Label>
              <Textarea
                id="message-content"
                value={text}
                onChange={e => setText(e.target.value)}
                placeholder="Edit the message or write your own..."
                rows={5}
                className="text-sm mt-2"
              />
              <p className={`text-xs mt-1 ${tooLong ? 'text-red-600 font-medium' : 'text-gray-500'}`}>
                {trimmed.length} / {SMS_MAX_LENGTH} characters
                {tooLong && ' — too long to send'}
              </p>
            </div>
          )}

          <Button onClick={send} disabled={!canSend} className="w-full flex items-center gap-2" size="lg">
            {sending ? (
              <>
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                Sending...
              </>
            ) : (
              <>
                <MessageSquare size={16} />
                Send Text to Customer
              </>
            )}
          </Button>
        </div>

        {conversation.messages.length > 0 && (
          <div className="border-t pt-4">
            <div className="flex items-center justify-between mb-3">
              <h4 className="font-medium">Texts for this repair</h4>
              <Button variant="ghost" size="sm" onClick={refresh} disabled={refreshing} className="flex items-center gap-1">
                <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
                Refresh
              </Button>
            </div>
            <div className="space-y-2">
              {conversation.messages.map(message =>
                message.direction === 'incoming' ? (
                  <div key={message.id} className="p-3 rounded-lg bg-green-50 border border-green-200">
                    <p className="text-sm font-semibold text-green-900">{smsReplyLabel(message)}</p>
                    <p className="text-xs text-green-700 mt-1">{formatWhen(message.sentAt)}</p>
                  </div>
                ) : (
                  <div key={message.id} className="p-3 rounded-lg bg-gray-50 border border-gray-200">
                    <p className="text-sm text-gray-900 whitespace-pre-wrap">{message.text}</p>
                    <p className={`text-xs mt-1 flex items-center gap-1 ${message.status === 'failed' ? 'text-red-600' : 'text-gray-500'}`}>
                      <StatusIcon message={message} />
                      {smsStatusLabel(message)} · {formatWhen(message.sentAt)}
                      {message.senderName ? ` · ${message.senderName}` : ''}
                    </p>
                  </div>
                ),
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default RepairTextCard;
