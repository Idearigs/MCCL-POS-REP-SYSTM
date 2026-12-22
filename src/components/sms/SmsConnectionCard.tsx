import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, MessageSquare, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SmsStatus, smsService } from '@/services/smsService';

/** Whether this shop can text customers, with a box to send a test text. */
const SmsConnectionCard: React.FC = () => {
  const [status, setStatus] = useState<SmsStatus | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [phone, setPhone] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    smsService
      .getStatus()
      .then(setStatus)
      .catch(() => setLoadError(true));
  }, []);

  const sendTest = async () => {
    const to = phone.trim();
    if (!to) {
      toast.error('Enter a phone number to send the test text to.');
      return;
    }
    setSending(true);
    try {
      const result = await smsService.send({
        to,
        message: 'This is a test text from your Truedesk POS. Texts are working.',
      });
      if (result.success) toast.success(`Test text sent to ${to}`);
      else toast.error(result.error || 'The test text was not sent.');
    } catch (error: any) {
      toast.error(error?.message || 'The test text was not sent.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="rounded-lg border p-4 space-y-3">
      <div className="space-y-0.5">
        <p className="text-base font-medium flex items-center gap-2">
          <MessageSquare size={16} />
          Texts to Customers
        </p>
        <p className="text-sm text-muted-foreground">
          Texts about repairs are sent to customers from the shop's number.
        </p>
      </div>

      {!status && !loadError && (
        <p className="text-sm text-muted-foreground flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> Checking…
        </p>
      )}
      {loadError && <p className="text-sm text-red-600">Couldn't check whether texts are set up. Reload to try again.</p>}

      {status && (
        <p className={`text-sm flex items-center gap-2 ${status.canSend ? 'text-green-700' : 'text-amber-700'}`}>
          {status.canSend ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
          {status.canSend
            ? `Texts are set up${status.number ? ` and sent from ${status.number}` : ''}.`
            : status.message}
        </p>
      )}

      {status?.canSend && (
        <div className="flex gap-2">
          <Input
            aria-label="Phone number for a test text"
            placeholder="e.g. 07700 900123"
            value={phone}
            onChange={e => setPhone(e.target.value)}
            className="max-w-xs"
          />
          <Button type="button" variant="outline" onClick={sendTest} disabled={sending} className="flex items-center gap-2">
            {sending ? <Loader2 size={16} className="animate-spin" /> : <MessageSquare size={16} />}
            Send Test Text
          </Button>
        </div>
      )}
    </div>
  );
};

export default SmsConnectionCard;
