/** The details taken for a new customer, as the shop asked for them. */
export const CUSTOMER_TITLES = ['Mr', 'Mrs', 'Miss', 'Ms', 'Dr'] as const;

export interface CustomerDetails {
  title: string;
  firstName: string;
  surname: string;
  mobile: string;
  landline: string;
  email: string;
  houseNumber: string;
  street: string;
  postcode: string;
}

export const emptyCustomerDetails: CustomerDetails = {
  title: '',
  firstName: '',
  surname: '',
  mobile: '',
  landline: '',
  email: '',
  houseNumber: '',
  street: '',
  postcode: '',
};

/** What is wrong with the details, keyed by field; empty when they can be saved. */
export function customerDetailsErrors(details: CustomerDetails): Partial<Record<keyof CustomerDetails | 'contact', string>> {
  const errors: Partial<Record<keyof CustomerDetails | 'contact', string>> = {};
  if (!details.firstName.trim()) errors.firstName = 'First name is required';
  if (!details.surname.trim()) errors.surname = 'Surname is required';
  if (!details.mobile.trim() && !details.landline.trim() && !details.email.trim()) {
    errors.contact = 'Enter a mobile number, a landline or an email';
  }
  return errors;
}

const clean = (value: string): string | undefined => value.trim() || undefined;

/** The body the customers API expects for a new customer. */
export function toCustomerPayload(details: CustomerDetails, notes: string) {
  return {
    title: clean(details.title),
    firstName: details.firstName.trim(),
    lastName: details.surname.trim(),
    phone: details.mobile.trim(),
    landline: clean(details.landline),
    email: clean(details.email),
    houseNumber: clean(details.houseNumber),
    address: clean(details.street),
    postalCode: clean(details.postcode)?.toUpperCase(),
    notes,
    dataProcessingConsent: true,
    marketingEmail: false,
    marketingSms: false,
    marketingPhone: false,
  };
}

interface NamedCustomer {
  title?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

/** "Mrs Grace Hill" */
export const customerFullName = (customer: NamedCustomer): string =>
  [customer.title, customer.firstName, customer.lastName]
    .map(part => (part ?? '').trim())
    .filter(Boolean)
    .join(' ');

interface AddressedCustomer {
  houseNumber?: string | null;
  address?: string | null;
  postalCode?: string | null;
}

/** "12 High Road, NG9 2JQ" */
export const customerAddressLine = (customer: AddressedCustomer): string => {
  const street = [customer.houseNumber, customer.address].map(part => (part ?? '').trim()).filter(Boolean).join(' ');
  return [street, (customer.postalCode ?? '').trim()].filter(Boolean).join(', ');
};
