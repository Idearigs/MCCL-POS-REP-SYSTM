/**
 * Scanning the "add repair on mobile" QR code on a phone that has to sign in
 * must land on the repair page afterwards, not the dashboard — including when
 * the trip to the login page is a full page load (expired session).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { safeRedirectPath, loginUrlFor } from '@/utils/loginRedirect';

// apiClient reads localStorage as it loads; this test environment has none.
vi.hoisted(() => {
  if (typeof globalThis.localStorage?.getItem !== 'function') {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, String(value)),
        removeItem: (key: string) => void store.delete(key),
        clear: () => store.clear(),
      },
    });
  }
});

let ctxValue: any;
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ctxValue }));
vi.mock('@/components/auth/TenantSuspendedScreen', () => ({ default: () => <div /> }));

import PrivateRoute from '@/components/auth/PrivateRoute';
import { apiClient } from '@/services/apiClient';

const authCtx = (isAuthenticated: boolean, role = 'ADMIN') => ({
  auth: {
    user: isAuthenticated ? { id: 'u1', name: 'T', email: 'a@b.com', role } : null,
    isAuthenticated,
    tenantInfo: { status: isAuthenticated ? 'ACTIVE' : null },
    loading: false,
    error: null,
  },
  logout: vi.fn(),
});

const LoginProbe = () => {
  const location = useLocation();
  return <div data-testid="login-url">{location.pathname + location.search}</div>;
};

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<LoginProbe />} />
        <Route path="/pos" element={<div>POS Page</div>} />
        <Route path="/mobile/add-repair" element={<PrivateRoute><div>Mobile Add Repair</div></PrivateRoute>} />
      </Routes>
    </MemoryRouter>,
  );

describe('safeRedirectPath', () => {
  it('accepts in-app paths', () => {
    expect(safeRedirectPath('/mobile/add-repair')).toBe('/mobile/add-repair');
    expect(safeRedirectPath('/sales?tab=shifts')).toBe('/sales?tab=shifts');
  });

  it('rejects other sites and the login page itself', () => {
    expect(safeRedirectPath('//evil.example')).toBeNull();
    expect(safeRedirectPath('/\\evil.example')).toBeNull();
    expect(safeRedirectPath('https://evil.example')).toBeNull();
    expect(safeRedirectPath('/login')).toBeNull();
    expect(safeRedirectPath('/login?redirect=/login')).toBeNull();
    expect(safeRedirectPath('')).toBeNull();
    expect(safeRedirectPath(null)).toBeNull();
  });
});

describe('loginUrlFor', () => {
  it('remembers the page in the URL', () => {
    expect(loginUrlFor('/mobile/add-repair')).toBe('/login?redirect=%2Fmobile%2Fadd-repair');
  });

  it('is plain /login when there is nothing worth remembering', () => {
    expect(loginUrlFor('/')).toBe('/login');
    expect(loginUrlFor('/login')).toBe('/login');
    expect(loginUrlFor(undefined)).toBe('/login');
  });
});

describe('PrivateRoute — signed-out visit to a scanned page', () => {
  it('sends the phone to login with the repair page in the URL', () => {
    ctxValue = authCtx(false);
    renderAt('/mobile/add-repair');
    expect(screen.getByTestId('login-url').textContent).toBe(
      '/login?redirect=%2Fmobile%2Fadd-repair',
    );
  });

  it('lets STAFF open the mobile repair page', () => {
    ctxValue = authCtx(true, 'STAFF');
    renderAt('/mobile/add-repair');
    expect(screen.getByText('Mobile Add Repair')).toBeInTheDocument();
  });
});

describe('expired session — hard redirect to login', () => {
  const realLocation = window.location;
  let href: string;

  const setLocation = (pathname: string, search = '') => {
    href = pathname + search;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        pathname,
        search,
        origin: 'https://pos.example',
        get href() { return href; },
        set href(value: string) { href = value; },
      },
    });
  };

  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  });

  it('keeps the page the phone was opening', () => {
    setLocation('/mobile/add-repair');
    (apiClient as any).handleAuthenticationFailure();
    expect(href).toBe('/login?redirect=%2Fmobile%2Fadd-repair');
  });

  it('does not reload the login page (that would forget the destination)', () => {
    setLocation('/login', '?redirect=%2Fmobile%2Fadd-repair');
    (apiClient as any).handleAuthenticationFailure();
    expect(href).toBe('/login?redirect=%2Fmobile%2Fadd-repair');
  });
});
