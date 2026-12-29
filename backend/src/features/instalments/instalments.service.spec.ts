import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { InstalmentsService, instalmentTotals } from './instalments.service';

const TENANT = 'tenant-001';
const USER = 'user-001';

/** An in-memory stand-in for the tables the service uses. */
function build() {
  const plans: any[] = [];
  const payments: any[] = [];
  const customers = [
    {
      id: 'cust-1',
      tenantId: TENANT,
      title: 'Mrs',
      firstName: 'Grace',
      lastName: 'Hill',
      phone: '07700900123',
      landline: null,
      email: null,
      houseNumber: '12',
      address: 'High Road',
      postalCode: 'NG9 2JQ',
    },
    {
      id: 'cust-other',
      tenantId: 'other-shop',
      title: null,
      firstName: 'Sam',
      lastName: 'Lee',
      phone: '',
      landline: null,
      email: null,
      houseNumber: null,
      address: null,
      postalCode: null,
    },
  ];
  const withPayments = (plan: any) =>
    plan && { ...plan, payments: payments.filter((p) => p.planId === plan.id) };
  const matches = (row: any, where: any = {}) =>
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'OR') return true;
      if (value && typeof value === 'object' && 'in' in value) {
        return value.in.includes(row[key]);
      }
      if (value && typeof value === 'object' && 'not' in value) {
        return row[key] !== value.not;
      }
      return row[key] === value;
    });

  const prisma: any = {
    customers: {
      findFirst: jest.fn(({ where }: any) =>
        Promise.resolve(customers.find((c) => matches(c, where)) ?? null),
      ),
      findMany: jest.fn(({ where }: any) =>
        Promise.resolve(customers.filter((c) => matches(c, where))),
      ),
    },
    users: {
      findMany: jest.fn(() =>
        Promise.resolve([{ id: USER, firstName: 'Rachel', lastName: 'Shop' }]),
      ),
    },
    instalment_plans: {
      count: jest.fn(({ where }: any) =>
        Promise.resolve(plans.filter((p) => matches(p, where)).length),
      ),
      findFirst: jest.fn(({ where, include }: any) => {
        const plan = plans.find((p) => matches(p, where)) ?? null;
        return Promise.resolve(include?.payments ? withPayments(plan) : plan);
      }),
      findMany: jest.fn(({ where }: any) =>
        Promise.resolve(
          plans
            .filter((p) => matches(p, { tenantId: where.tenantId }))
            .map(withPayments),
        ),
      ),
      create: jest.fn(({ data }: any) => {
        const row = { createdAt: new Date(), ...data };
        plans.push(row);
        return Promise.resolve(row);
      }),
      update: jest.fn(({ where, data }: any) => {
        const row = plans.find((p) => p.id === where.id);
        Object.assign(row, data);
        return Promise.resolve(row);
      }),
    },
    instalment_payments: {
      create: jest.fn(({ data }: any) => {
        payments.push(data);
        return Promise.resolve(data);
      }),
    },
    $queryRaw: jest.fn(() => Promise.resolve([])),
    $transaction: jest.fn((run: any) => run(prisma)),
  };
  return {
    service: new InstalmentsService(prisma as unknown as PrismaService),
    prisma,
    plans,
    payments,
  };
}

const newPlan = {
  customerId: 'cust-1',
  itemDescription: '18ct diamond ring',
  totalPrice: 1200,
  deposit: 200,
  depositMethod: 'CARD',
  agreedPlan: '£100 on the 1st of each month',
};

describe('instalmentTotals', () => {
  it('adds the deposit and every payment, and works out what is owed', () => {
    expect(instalmentTotals(1200, 200, [100, 100.5])).toEqual({
      totalPrice: 1200,
      deposit: 200,
      totalPaid: 400.5,
      outstanding: 799.5,
      status: 'OUTSTANDING',
    });
  });

  it('is fully paid when nothing is left', () => {
    expect(instalmentTotals(300, 100, [100, 100]).status).toBe('FULLY_PAID');
  });

  it('does not drift on pence', () => {
    const totals = instalmentTotals(0.3, 0, [0.1, 0.1, 0.1]);
    expect(totals.outstanding).toBe(0);
    expect(totals.status).toBe('FULLY_PAID');
  });
});

describe('InstalmentsService', () => {
  it('starts a record with a reference, the deposit counted as paid', async () => {
    const { service } = build();
    const plan = await service.create(TENANT, USER, newPlan as any);
    expect(plan).toMatchObject({
      reference: 'INS-0001',
      itemDescription: '18ct diamond ring',
      agreedPlan: '£100 on the 1st of each month',
      totalPrice: 1200,
      deposit: 200,
      totalPaid: 200,
      outstanding: 1000,
      status: 'OUTSTANDING',
      customer: { title: 'Mrs', firstName: 'Grace', lastName: 'Hill' },
      payments: [],
    });
  });

  it("uses the shop's own reference and refuses one already in use", async () => {
    const { service } = build();
    const first = await service.create(TENANT, USER, {
      ...newPlan,
      reference: 'LAY-77',
    } as any);
    expect(first.reference).toBe('LAY-77');
    await expect(
      service.create(TENANT, USER, { ...newPlan, reference: 'LAY-77' } as any),
    ).rejects.toThrow(ConflictException);
  });

  it('refuses a customer from another shop', async () => {
    const { service } = build();
    await expect(
      service.create(TENANT, USER, {
        ...newPlan,
        customerId: 'cust-other',
      } as any),
    ).rejects.toThrow(NotFoundException);
  });

  it('refuses a deposit larger than the price, or one with no method', async () => {
    const { service } = build();
    await expect(
      service.create(TENANT, USER, { ...newPlan, deposit: 1300 } as any),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create(TENANT, USER, {
        ...newPlan,
        depositMethod: undefined,
      } as any),
    ).rejects.toThrow(/cash or card/);
  });

  it('keeps every payment, with the balance after each one', async () => {
    const { service } = build();
    const plan = await service.create(TENANT, USER, newPlan as any);

    await service.recordPayment(TENANT, USER, plan.id, {
      amount: 100,
      method: 'CASH',
      paidAt: '2027-01-01',
    } as any);
    const after = await service.recordPayment(TENANT, USER, plan.id, {
      amount: 250.5,
      method: 'CARD',
      paidAt: '2027-02-01',
    } as any);

    expect(
      after.payments.map((p) => [p.amount, p.method, p.balanceAfter]),
    ).toEqual([
      [100, 'CASH', 900],
      [250.5, 'CARD', 649.5],
    ]);
    expect(after.payments[0].recordedBy).toBe('Rachel Shop');
    expect(after).toMatchObject({
      totalPaid: 550.5,
      outstanding: 649.5,
      status: 'OUTSTANDING',
    });
    expect(after.lastPaymentAt).toBe(new Date('2027-02-01').toISOString());
  });

  it('becomes fully paid on the last payment, then takes no more', async () => {
    const { service } = build();
    const plan = await service.create(TENANT, USER, newPlan as any);
    const paid = await service.recordPayment(TENANT, USER, plan.id, {
      amount: 1000,
      method: 'CARD',
    } as any);
    expect(paid).toMatchObject({ outstanding: 0, status: 'FULLY_PAID' });

    await expect(
      service.recordPayment(TENANT, USER, plan.id, {
        amount: 1,
        method: 'CASH',
      } as any),
    ).rejects.toThrow(/already fully paid/);
  });

  it('refuses a payment larger than what is owed', async () => {
    const { service, payments } = build();
    const plan = await service.create(TENANT, USER, newPlan as any);
    await expect(
      service.recordPayment(TENANT, USER, plan.id, {
        amount: 1000.01,
        method: 'CASH',
      } as any),
    ).rejects.toThrow(/Only £1000.00 is outstanding/);
    expect(payments).toHaveLength(0);
  });

  it("does not show or change another shop's record", async () => {
    const { service } = build();
    const plan = await service.create(TENANT, USER, newPlan as any);
    await expect(service.findOne('other-shop', plan.id)).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      service.recordPayment('other-shop', USER, plan.id, {
        amount: 10,
        method: 'CASH',
      } as any),
    ).rejects.toThrow(NotFoundException);
  });

  it('lists records with a summary, and filters by paid or outstanding', async () => {
    const { service } = build();
    const a = await service.create(TENANT, USER, newPlan as any);
    await service.create(TENANT, USER, {
      ...newPlan,
      itemDescription: 'Gold chain',
      totalPrice: 300,
      deposit: 0,
      depositMethod: undefined,
    } as any);
    await service.recordPayment(TENANT, USER, a.id, {
      amount: 1000,
      method: 'CARD',
    } as any);

    const all = await service.findAll(TENANT, {});
    expect(all.summary).toEqual({
      records: 2,
      outstandingRecords: 1,
      totalOutstanding: 300,
    });
    const paid = await service.findAll(TENANT, { status: 'paid' });
    expect(paid.data.map((p) => p.itemDescription)).toEqual([
      '18ct diamond ring',
    ]);
    const owing = await service.findAll(TENANT, { status: 'outstanding' });
    expect(owing.data.map((p) => p.itemDescription)).toEqual(['Gold chain']);
  });

  it('changes the description and plan without touching the payments', async () => {
    const { service } = build();
    const plan = await service.create(TENANT, USER, newPlan as any);
    await service.recordPayment(TENANT, USER, plan.id, {
      amount: 100,
      method: 'CASH',
    } as any);
    const updated = await service.update(TENANT, plan.id, {
      agreedPlan: '£50 a fortnight',
    });
    expect(updated.agreedPlan).toBe('£50 a fortnight');
    expect(updated.payments).toHaveLength(1);
    expect(updated.totalPaid).toBe(300);
  });
});
