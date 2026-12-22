import {
  SMS_MAX_LENGTH,
  buildRepairStatusMessage,
  checkText,
  toE164,
} from './sms.util';

describe('toE164', () => {
  it('turns UK numbers typed any usual way into +44…', () => {
    expect(toE164('07700 900123')).toBe('+447700900123');
    expect(toE164('+44 (0)7700 900123')).toBe('+447700900123');
    expect(toE164('0044 7700 900123')).toBe('+447700900123');
    expect(toE164('07700.900-123')).toBe('+447700900123');
    expect(toE164('447700900123')).toBe('+447700900123');
  });

  it('keeps other international numbers', () => {
    expect(toE164('+1 (415) 555-0100')).toBe('+14155550100');
  });

  it('refuses anything that is not + and 7 to 15 digits', () => {
    expect(toE164('12345')).toBeNull();
    expect(toE164('+12345')).toBeNull();
    expect(toE164('+1234567890123456')).toBeNull();
    expect(toE164('not a number')).toBeNull();
    expect(toE164('')).toBeNull();
    expect(toE164(null)).toBeNull();
  });
});

describe('checkText', () => {
  it('accepts 459 characters and refuses 460', () => {
    expect(checkText('a'.repeat(SMS_MAX_LENGTH)).ok).toBe(true);
    expect(checkText('a'.repeat(SMS_MAX_LENGTH + 1)).ok).toBe(false);
  });

  it('trims, and refuses an empty text', () => {
    expect(checkText('  hello  ')).toEqual({ ok: true, text: 'hello' });
    expect(checkText('   ').ok).toBe(false);
  });
});

describe('buildRepairStatusMessage', () => {
  const base = {
    customerName: 'Grace Hill',
    customerPhone: '+447700900123',
    repairNumber: 'RMA-2026-001',
    oldStatus: 'IN_PROGRESS',
    newStatus: 'READY_FOR_COLLECTION',
    itemDescription: 'Gold ring',
    shopName: 'Test Jewellers',
    shopPhone: '0115 000 0000',
  };

  it('uses the reference it is given and the shop name', () => {
    const text = buildRepairStatusMessage(base);
    expect(text).toContain('RMA-2026-001');
    expect(text).toContain('Test Jewellers');
  });

  it('never exceeds the longest text allowed', () => {
    const text = buildRepairStatusMessage({
      ...base,
      itemDescription: 'x'.repeat(900),
    });
    expect(text.length).toBeLessThanOrEqual(SMS_MAX_LENGTH);
  });
});
