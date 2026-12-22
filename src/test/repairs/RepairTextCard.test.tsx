/**
 * Texting a customer about a repair: the text must carry the shop's own
 * Repair ID (not the system's REP-… number), and sending is blocked with a
 * clear reason when texts can't go out.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import {
  builtInMessage,
  fillSavedTemplate,
  repairReference,
} from '@/utils/repairMessages';
import { smsReplyLabel, smsStatusLabel } from '@/services/smsService';

const api = vi.hoisted(() => ({
  getStatus: vi.fn(),
  getRepairMessages: vi.fn(),
  send: vi.fn(),
  connect: vi.fn(),
}));

vi.mock('@/services/smsService', async importOriginal => ({
  ...(await importOriginal<typeof import('@/services/smsService')>()),
  smsService: api,
}));
vi.mock('@/services/apiClient', () => ({ apiClient: {} }));
vi.mock('@/contexts/RepairMessagesContext', () => ({
  useRepairMessages: () => ({
    templates: [
      { id: 'ready', name: 'Item Ready for Collection', content: 'Hi {CUSTOMER} your item is ready. {RMA}', description: '' },
    ],
  }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// Radix Select doesn't run in jsdom; a plain <select> exercises the same logic.
vi.mock('@/components/ui/select', () => ({
  Select: ({ value, onValueChange, children }: any) => (
    <select aria-label="Message Template" value={value} onChange={e => onValueChange(e.target.value)}>
      <option value="" />
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ value, children }: any) => <option value={value}>{children}</option>,
}));

import RepairTextCard from '@/components/repair/RepairTextCard';

const repair = { id: 'r1', rmaId: 'A-1042', repairNumber: 'REP-202612-0007', itemDescription: 'gold ring' };
const customer = { id: 'c1', firstName: 'Grace', lastName: 'Hill', phone: '07700 900123' };
const ready = { state: 'ready', canSend: true, number: '+447908000000', shopName: 'Test', message: null };

const pick = (value: string) =>
  fireEvent.change(screen.getByLabelText('Message Template'), { target: { value } });
const sendButton = () => screen.getByRole('button', { name: /Send Text to Customer/ });

beforeEach(() => {
  vi.clearAllMocks();
  api.getStatus.mockResolvedValue(ready);
  api.getRepairMessages.mockResolvedValue({ messages: [], optedOut: false });
  api.send.mockResolvedValue({ success: true, queued: false, messageId: 'm1' });
});

describe('repair reference in a text', () => {
  it("is the shop's Repair ID, not the system number", () => {
    expect(repairReference(repair)).toBe('A-1042');
    expect(builtInMessage('readyForCollection', repair)).toContain('Reference: A-1042');
    expect(builtInMessage('readyForCollection', repair)).not.toContain('REP-202612-0007');
  });

  it('falls back to the system number only when there is no Repair ID', () => {
    expect(repairReference({ ...repair, rmaId: '  ' })).toBe('REP-202612-0007');
    expect(builtInMessage('received', { itemDescription: 'ring' })).not.toContain('Reference');
  });

  it("fills the shop's saved template", () => {
    expect(fillSavedTemplate('Hi {CUSTOMER} your item is ready. {RMA}', repair, 'Grace')).toBe(
      'Hi Grace your item is ready. A-1042',
    );
  });
});

describe('labels', () => {
  it('shows delivery in plain words', () => {
    const base = { id: 'm', direction: 'outgoing', text: 't', senderName: null, sentAt: '', reply: null, repairId: null } as const;
    expect(smsStatusLabel({ ...base, status: null, statusDetail: null })).toBe('Waiting to send');
    expect(smsStatusLabel({ ...base, status: 'delivered', statusDetail: null })).toBe('Delivered');
    expect(smsStatusLabel({ ...base, status: 'failed', statusDetail: 'The customer replied STOP' })).toBe(
      'Not sent: The customer replied STOP',
    );
  });

  it('shows the stored reply, not a guess from the text', () => {
    const base = { id: 'm', direction: 'incoming', senderName: null, sentAt: '', status: null, statusDetail: null, repairId: null } as const;
    expect(smsReplyLabel({ ...base, text: 'no thanks', reply: 'yes' })).toBe('Replied YES');
    expect(smsReplyLabel({ ...base, text: 'Can I come Friday?', reply: 'other' })).toBe('Replied: Can I come Friday?');
  });
});

describe('RepairTextCard', () => {
  it('sends the chosen template with the Repair ID, tied to the repair', async () => {
    render(<RepairTextCard repair={repair} customer={customer} />);
    await waitFor(() => expect(api.getStatus).toHaveBeenCalled());

    pick('readyForCollection');
    const box = screen.getByLabelText('Message Content') as HTMLTextAreaElement;
    expect(box.value).toContain('Reference: A-1042');

    await waitFor(() => expect(sendButton()).not.toBeDisabled());
    fireEvent.click(sendButton());

    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    expect(api.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '07700 900123',
        repairId: 'r1',
        customerId: 'c1',
        message: expect.stringContaining('A-1042'),
      }),
    );
  });

  it("offers the shop's saved templates, filled in", async () => {
    render(<RepairTextCard repair={repair} customer={customer} />);
    pick('saved:ready');
    expect((screen.getByLabelText('Message Content') as HTMLTextAreaElement).value).toBe(
      'Hi Grace your item is ready. A-1042',
    );
  });

  it('blocks sending and says why when texts are not set up', async () => {
    api.getStatus.mockResolvedValue({
      state: 'not_connected', canSend: false, number: null, shopName: null,
      message: "Texts aren't set up for this shop. Ask Truedesk.",
    });
    render(<RepairTextCard repair={repair} customer={customer} />);
    expect(await screen.findByText("Texts aren't set up for this shop. Ask Truedesk.")).toBeInTheDocument();
    pick('readyForCollection');
    expect(sendButton()).toBeDisabled();
  });

  it('blocks a text longer than 459 characters', async () => {
    render(<RepairTextCard repair={repair} customer={customer} />);
    await waitFor(() => expect(api.getStatus).toHaveBeenCalled());
    pick('custom');
    fireEvent.change(screen.getByLabelText('Message Content'), { target: { value: 'a'.repeat(460) } });
    expect(screen.getByText(/460 \/ 459 characters/)).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
  });

  it('shows delivery and the customer reply, and blocks a customer who replied STOP', async () => {
    api.getRepairMessages.mockResolvedValue({
      optedOut: true,
      messages: [
        { id: 'm1', direction: 'outgoing', text: 'Ready to collect. A-1042', senderName: 'Rachel', sentAt: '2026-12-22T14:05:00Z', status: 'delivered', statusDetail: null, reply: null, repairId: 'r1' },
        { id: 'm2', direction: 'incoming', text: 'YES', senderName: null, sentAt: '2026-12-22T14:09:00Z', status: null, statusDetail: null, reply: 'yes', repairId: null },
      ],
    });
    render(<RepairTextCard repair={repair} customer={customer} />);
    expect(await screen.findByText('Replied YES')).toBeInTheDocument();
    expect(screen.getByText(/Delivered/)).toBeInTheDocument();
    expect(screen.getByText(/replied STOP/)).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
  });
});
