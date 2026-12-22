import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, MessageSquare, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/contexts/AuthContext';
import { SmsStatus, smsService } from '@/services/smsService';

/**
 * Whether this shop can text customers, and — for the owner — where to enter
 * the one-time connection code the Truedesk team gives out.
 */
const SmsConnectionCard: React.FC = () => {
  const { auth } = useAuth();
  const isOwner = auth.user?.role === 'OWNER';
  const [status, setStatus] = useState<SmsStatus | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [code, setCode] = useState('');
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    smsService
      .getStatus()
      .then(setStatus)
      .catch(() => setLoadError(true));
  }, []);

  const connect = async () => {
    const pairingCode = code.trim();
    if (!pairingCode) {
      toast.error('Enter the connection code from Truedesk.');
      return;
    }
    setConnecting(true);
    try {
      const result = await smsService.connect(pairingCode);
      setStatus(result);
      setCode('');
      toast.success(
        result.canSend
          ? 'Texts are connected.'
          : 'Connected. Truedesk still needs to switch texting on for this shop.',
      );
    } catch (error: any) {
      toast.error(error?.message || 'Could not connect. Check the code and try again.');
    } finally {
      setConnecting(false);
    }
  };

  const ready = status?.canSend === true;
  // "Connected, but texting is off" needs Truedesk, not a new code.
  const needsCode = status?.state === 'not_connected' || status?.state === 'disconnected';

  return (
    <div className="rounded-lg border p-4 space-y-3">
      <div className="space-y-0.5">
        <p className="text-base font-medium flex items-center gap-2">
          <MessageSquare size={16} />
          Texts to Customers
        </p>
        <p className="text-sm text-muted-foreground">
          Texts are sent through Truedesk Cloud from the shop's own number. Customers can reply YES or NO.
        </p>
      </div>

      {!status && !loadError && (
        <p className="text-sm text-muted-foreground flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> Checking…
        </p>
      )}
      {loadError && <p className="text-sm text-red-600">Couldn't check the texts connection. Reload to try again.</p>}

      {status && (
        <p className={`text-sm flex items-center gap-2 ${ready ? 'text-green-700' : 'text-amber-700'}`}>
          {ready ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
          {ready
            ? `Connected${status.shopName ? ` to ${status.shopName}` : ''}. Texts are sent from ${status.number ?? "the shop's number"}.`
            : status.state === 'off'
              ? `Connected${status.shopName ? ` to ${status.shopName}` : ''}, but texting isn't switched on yet. Ask Truedesk.`
              : status.message}
        </p>
      )}

      {status && needsCode && isOwner && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Ask Truedesk for a connection code. It works once and expires after 24 hours.
          </p>
          <div className="flex gap-2">
            <Input
              placeholder="e.g. ABCDE-23456"
              value={code}
              onChange={e => setCode(e.target.value)}
              className="max-w-xs"
              autoComplete="off"
            />
            <Button type="button" variant="outline" onClick={connect} disabled={connecting} className="flex items-center gap-2">
              {connecting && <Loader2 size={16} className="animate-spin" />}
              Connect
            </Button>
          </div>
        </div>
      )}
      {status && needsCode && !isOwner && (
        <p className="text-sm text-muted-foreground">Only the owner can connect texts.</p>
      )}
    </div>
  );
};

export default SmsConnectionCard;
