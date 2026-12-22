/**
 * Where to send someone after they sign in.
 *
 * The destination travels in the URL (`/login?redirect=/mobile/add-repair`)
 * rather than only in router state, so it survives a full page load — the
 * expired-session redirect and the service-worker update reload both do one.
 */

/** Returns the path if it is a safe in-app destination, otherwise null. */
export const safeRedirectPath = (value: string | null | undefined): string | null => {
  if (!value) return null;
  // Must be a same-origin path: "/x", never "//host", "/\host" or a full URL.
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  // Sending someone back to the login page would loop.
  if (value === '/login' || value.startsWith('/login?') || value.startsWith('/login/')) return null;
  return value;
};

/** The login URL that remembers `path` as the place to return to. */
export const loginUrlFor = (path: string | null | undefined): string => {
  const safe = safeRedirectPath(path);
  if (!safe || safe === '/') return '/login';
  return `/login?redirect=${encodeURIComponent(safe)}`;
};
