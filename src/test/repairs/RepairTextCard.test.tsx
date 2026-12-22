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
import { smsStatusLabel } from '@/services/smsService';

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
const ready = { canSend: true, number: '+447908000000', message: null };

const pick = (value: string) =>
  fireEvent.change(screen.getByLabelText('Message Template'), { target: { value } });
const sendButton = () => screen.getByRole('button', { name: /Send Text to Customer/ });

beforeEach(() => {
  vi.clearAllMocks();
  api.getStatus.mockResolvedValue(ready);
  api.getRepairMessages.mockResolvedValue({ messages: [] });
  api.send.mockResolvedValue({ success: true, messageId: 'm1' });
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
  it('shows the result in plain words', () => {
    const base = { id: 'm', text: 't', senderName: null, sentAt: '', repairId: null } as const;
    expect(smsStatusLabel({ ...base, status: 'sent', statusDetail: null })).toBe('Sent');
    expect(smsStatusLabel({ ...base, status: 'failed', statusDetail: 'The text account is out of credit.' })).toBe(
      'Not sent: The text account is out of credit.',
    );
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
    api.getStatus.mockResolvedValue({ canSend: false, number: null, message: "Texts aren't set up. Ask Truedesk." });
    render(<RepairTextCard repair={repair} customer={customer} />);
    expect(await screen.findByText("Texts aren't set up. Ask Truedesk.")).toBeInTheDocument();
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

  it('lists the texts already sent for the repair, with the reason for one that failed', async () => {
    api.getRepairMessages.mockResolvedValue({
      messages: [
        { id: 'm1', text: 'Ready to collect. A-1042', senderName: 'Rachel', sentAt: '2026-12-22T14:05:00Z', status: 'sent', statusDetail: null, repairId: 'r1' },
        { id: 'm2', text: 'Second try', senderName: 'Rachel', sentAt: '2026-12-22T14:09:00Z', status: 'failed', statusDetail: 'The text account is out of credit.', repairId: 'r1' },
      ],
    });
    render(<RepairTextCard repair={repair} customer={customer} />);
    expect(await screen.findByText('Ready to collect. A-1042')).toBeInTheDocument();
    expect(screen.getByText(/^Sent ·/)).toBeInTheDocument();
    expect(screen.getByText(/Not sent: The text account is out of credit\./)).toBeInTheDocument();
  });

  it('says so when a text is refused, and keeps the message to try again', async () => {
    api.send.mockResolvedValue({ success: false, error: 'The text account is out of credit.' });
    render(<RepairTextCard repair={repair} customer={customer} />);
    await waitFor(() => expect(api.getStatus).toHaveBeenCalled());
    pick('readyForCollection');
    await waitFor(() => expect(sendButton()).not.toBeDisabled());
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.send).toHaveBeenCalled());
    expect((screen.getByLabelText('Message Content') as HTMLTextAreaElement).value).toContain('A-1042');
  });
});
