import { NotFoundException } from '@nestjs/common';
import {
  CustomersService,
  customerSearchWhere,
  phoneSearchDigits,
} from './customers.service';
import { CustomersRepository } from './customers.repository';
import { CacheService } from '../../core/cache/cache.service';
import type {
  CustomerQueryDto,
  CreateCustomerDto,
  UpdateCustomerDto,
} from './dto/customer.dto';

// ──────────────────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────────────────
const mockCustomer = {
  id: 'cust-001',
  tenantId: 'tenant-001',
  firstName: 'Jane',
  lastName: 'Smith',
  email: 'jane.smith@example.com',
  phone: '+44 7700 900001',
  dateOfBirth: null,
  address: '10 High Street',
  city: 'London',
  postcode: 'SW1A 1AA',
  country: 'UK',
  totalSpent: 500,
  visitCount: 3,
  loyaltyPoints: 50,
  isActive: true,
  gdprConsent: true,
  marketingEmail: false,
  marketingSms: false,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
};

const mockCustomersRepository = {
  findMany: jest.fn(),
  findIdsByPhoneDigits: jest.fn(),
  findFirst: jest.fn(),
  findUnique: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  count: jest.fn(),
  aggregate: jest.fn(),
  groupBy: jest.fn(),
  $transaction: jest.fn(),
};

const mockCacheService = {
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn().mockResolvedValue(undefined),
  del: jest.fn().mockResolvedValue(undefined),
  getTenantData: jest.fn().mockResolvedValue(null),
  setTenantData: jest.fn().mockResolvedValue(undefined),
  delTenantData: jest.fn().mockResolvedValue(undefined),
};

// ──────────────────────────────────────────────────────────────────────────────
// Test Suite
// ──────────────────────────────────────────────────────────────────────────────
describe('CustomersService', () => {
  let service: CustomersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new CustomersService(
      mockCustomersRepository as unknown as CustomersRepository,
      mockCacheService as unknown as CacheService,
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // ────────────────────────────────────────────────────────────────────────────
  // findAll()
  // ────────────────────────────────────────────────────────────────────────────

  describe('findAll()', () => {
    it('should return a paginated list of customers', async () => {
      mockCustomersRepository.findMany.mockResolvedValue([mockCustomer]);
      mockCustomersRepository.count.mockResolvedValue(1);

      const result = await service.findAll(
        { page: 1, limit: 10 } as CustomerQueryDto,
        'tenant-001',
      );

      expect(result.data).toHaveLength(1);
      expect(result.meta.total).toBe(1);
    });

    it('should scope results to the tenantId', async () => {
      mockCustomersRepository.findMany.mockResolvedValue([]);
      mockCustomersRepository.count.mockResolvedValue(0);

      await service.findAll({} as CustomerQueryDto, 'tenant-xyz');

      const findManyCall = mockCustomersRepository.findMany.mock.calls[0][0];
      expect(findManyCall.where.tenantId).toBe('tenant-xyz');
    });

    it('should apply search filter when provided', async () => {
      mockCustomersRepository.findMany.mockResolvedValue([]);
      mockCustomersRepository.count.mockResolvedValue(0);

      await service.findAll(
        { search: 'jane' } as CustomerQueryDto,
        'tenant-001',
      );

      const findManyCall = mockCustomersRepository.findMany.mock.calls[0][0];
      expect(findManyCall.where.AND).toHaveLength(1);
    });
  });

  describe('phone number search', () => {
    it('reduces a number to the same digits however it is typed', () => {
      expect(phoneSearchDigits('07700 900123')).toBe('7700900123');
      expect(phoneSearchDigits('07700900123')).toBe('7700900123');
      expect(phoneSearchDigits('+44 (0)7700 900-123')).toBe('7700900123');
      expect(phoneSearchDigits('+44 7700 900123')).toBe('7700900123');
      expect(phoneSearchDigits('0115 496')).toBe('115496');
    });

    it('is not used for names, or for one or two digits', () => {
      expect(phoneSearchDigits('grace hill')).toBeNull();
      expect(phoneSearchDigits('12')).toBeNull();
      expect(phoneSearchDigits('')).toBeNull();
    });

    it('looks customers up by digits and lists only those', async () => {
      mockCustomersRepository.findIdsByPhoneDigits.mockResolvedValue([
        'cust-7',
      ]);
      mockCustomersRepository.findMany.mockResolvedValue([]);
      mockCustomersRepository.count.mockResolvedValue(0);

      await service.findAll(
        { search: '07700900123' } as CustomerQueryDto,
        'tenant-001',
      );

      expect(mockCustomersRepository.findIdsByPhoneDigits).toHaveBeenCalledWith(
        'tenant-001',
        '7700900123',
      );
      const where = mockCustomersRepository.findMany.mock.calls.at(-1)[0].where;
      expect(where.id).toEqual({ in: ['cust-7'] });
      expect(where.tenantId).toBe('tenant-001');
    });
  });

  describe('customerSearchWhere()', () => {
    const fieldsOf = (group: any): string[] =>
      group.OR.map((cond: any) => Object.keys(cond)[0]);

    it('matches a first name and surname typed together', () => {
      const where: any = customerSearchWhere('  grace   hill ');
      // Both words must match, each against the name or any other detail.
      expect(where.AND).toHaveLength(2);
      expect(where.AND[0].OR[0]).toEqual({
        firstName: { contains: 'grace', mode: 'insensitive' },
      });
      expect(where.AND[1].OR[1]).toEqual({
        lastName: { contains: 'hill', mode: 'insensitive' },
      });
      expect(fieldsOf(where.AND[0])).toEqual([
        'firstName',
        'lastName',
        'email',
        'phone',
        'landline',
        'postalCode',
      ]);
    });

    it('leaves phone numbers to the digit search', () => {
      expect(customerSearchWhere('07700 900123')).toEqual({});
    });

    it('adds nothing when the search is empty', () => {
      expect(customerSearchWhere('   ')).toEqual({});
      expect(customerSearchWhere(undefined)).toEqual({});
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  // findOne()
  // ────────────────────────────────────────────────────────────────────────────

  describe('findOne()', () => {
    it('should return a customer by ID', async () => {
      mockCustomersRepository.findFirst.mockResolvedValue(mockCustomer);

      const result = await service.findOne('cust-001', 'tenant-001');

      expect(result).toHaveProperty('id', 'cust-001');
      expect(result).toHaveProperty('firstName', 'Jane');
    });

    it('should throw NotFoundException when customer does not exist', async () => {
      mockCustomersRepository.findFirst.mockResolvedValue(null);

      await expect(
        service.findOne('nonexistent', 'tenant-001'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  // create()
  // ────────────────────────────────────────────────────────────────────────────

  describe('create()', () => {
    const createDto = {
      firstName: 'Bob',
      lastName: 'Jones',
      email: 'bob.jones@example.com',
      phone: '+44 7700 900002',
      dataProcessingConsent: true,
    };

    it('should create and return a new customer', async () => {
      mockCustomersRepository.findFirst.mockResolvedValue(null);
      mockCustomersRepository.create.mockResolvedValue({
        ...mockCustomer,
        id: 'cust-new',
        firstName: 'Bob',
        lastName: 'Jones',
        email: 'bob.jones@example.com',
      });

      const result = await service.create(
        createDto as CreateCustomerDto,
        'tenant-001',
      );

      expect(result).toHaveProperty('firstName', 'Bob');
      expect(mockCustomersRepository.create).toHaveBeenCalled();
    });

    it('saves the title, landline and house number, and returns them', async () => {
      mockCustomersRepository.findFirst.mockResolvedValue(null);
      mockCustomersRepository.create.mockImplementation(({ data }: any) =>
        Promise.resolve({ ...mockCustomer, ...data }),
      );

      const result = await service.create(
        {
          ...createDto,
          title: 'Mrs',
          landline: '0115 496 0000',
          houseNumber: '12',
          address: 'High Road',
          postalCode: 'NG9 2JQ',
        } as CreateCustomerDto,
        'tenant-001',
      );

      expect(result).toMatchObject({
        title: 'Mrs',
        landline: '0115 496 0000',
        houseNumber: '12',
        address: 'High Road',
        postalCode: 'NG9 2JQ',
      });
    });

    it('accepts a customer with only a landline, storing an empty mobile', async () => {
      mockCustomersRepository.findFirst.mockResolvedValue(null);
      mockCustomersRepository.create.mockImplementation(({ data }: any) =>
        Promise.resolve({ ...mockCustomer, ...data }),
      );

      await service.create(
        {
          firstName: 'Ann',
          lastName: 'Lee',
          landline: '0115 496 0000',
          dataProcessingConsent: true,
        } as CreateCustomerDto,
        'tenant-001',
      );

      const data = mockCustomersRepository.create.mock.calls.at(-1)[0].data;
      expect(data.phone).toBe('');
      expect(data.landline).toBe('0115 496 0000');
    });

    it('refuses a customer with no mobile, landline or email', async () => {
      mockCustomersRepository.findFirst.mockResolvedValue(null);
      await expect(
        service.create(
          {
            firstName: 'Ann',
            lastName: 'Lee',
            dataProcessingConsent: true,
          } as CreateCustomerDto,
          'tenant-001',
        ),
      ).rejects.toThrow(/mobile number, a landline or an email/);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  // update()
  // ────────────────────────────────────────────────────────────────────────────

  describe('update()', () => {
    it('should update and return the customer', async () => {
      mockCustomersRepository.findFirst
        .mockResolvedValueOnce(mockCustomer) // existing customer
        .mockResolvedValueOnce(null); // no phone conflict
      mockCustomersRepository.update.mockResolvedValue({
        ...mockCustomer,
        phone: '+44 7700 999999',
      });

      const result = await service.update(
        'cust-001',
        { phone: '+44 7700 999999' } as UpdateCustomerDto,
        'tenant-001',
      );

      expect(result).toBeDefined();
      expect(mockCustomersRepository.update).toHaveBeenCalled();
    });

    it('should throw NotFoundException when customer does not exist', async () => {
      mockCustomersRepository.findFirst.mockResolvedValue(null);

      await expect(
        service.update('nonexistent', {} as UpdateCustomerDto, 'tenant-001'),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
