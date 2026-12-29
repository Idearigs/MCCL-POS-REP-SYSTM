import { useEffect, useState } from 'react';

const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';
// Fields someone fills in. Search boxes and scanners are left out so the till
// (where the barcode box always has focus) is not treated as "filling a form".
const FIELD_SELECTOR =
  'form input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="search"]):not([role="combobox"]), form textarea, form select';

/** True while a pop-up form is open or someone is typing in a form field. */
export const isFormInUse = (doc: Document = document): boolean => {
  if (doc.querySelector(DIALOG_SELECTOR)) return true;
  const active = doc.activeElement;
  return !!active && active !== doc.body && active.matches(FIELD_SELECTOR);
};

/**
 * Lets floating helpers get out of the way: true while a pop-up form is open
 * or a form field has focus.
 */
export function useFormInUse(): boolean {
  const [inUse, setInUse] = useState(() => isFormInUse());

  useEffect(() => {
    const check = () => setInUse(isFormInUse());
    // Pop-ups are added to and removed from the page body.
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('focusin', check);
    document.addEventListener('focusout', check);
    check();
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', check);
      document.removeEventListener('focusout', check);
    };
  }, []);

  return inUse;
}
