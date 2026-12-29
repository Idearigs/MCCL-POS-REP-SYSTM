/** The floating shift button steps aside while a form is being filled in. */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import { isFormInUse, useFormInUse } from '@/hooks/useFormInUse';

const Probe = () => <div data-testid="state">{useFormInUse() ? 'in-use' : 'free'}</div>;

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('form in use', () => {
  it('is free on a plain page', () => {
    render(<Probe />);
    expect(screen.getByTestId('state').textContent).toBe('free');
  });

  it('is in use while a pop-up form is open, and free again when it closes', async () => {
    render(<Probe />);
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    await act(async () => {
      document.body.appendChild(dialog);
      await Promise.resolve();
    });
    expect(screen.getByTestId('state').textContent).toBe('in-use');

    await act(async () => {
      dialog.remove();
      await Promise.resolve();
    });
    expect(screen.getByTestId('state').textContent).toBe('free');
  });

  it('is in use while typing in a form field, and free again on leaving it', () => {
    render(
      <>
        <Probe />
        <form>
          <input aria-label="Surname" />
        </form>
        <button>Elsewhere</button>
      </>,
    );
    act(() => screen.getByLabelText('Surname').focus());
    expect(screen.getByTestId('state').textContent).toBe('in-use');
    act(() => screen.getByRole('button', { name: 'Elsewhere' }).focus());
    expect(screen.getByTestId('state').textContent).toBe('free');
  });

  it('ignores search boxes, so the till keeps its shift button while scanning', () => {
    render(
      <>
        <input aria-label="Scan" />
        <form>
          <input type="search" aria-label="Find" />
        </form>
      </>,
    );
    act(() => screen.getByLabelText('Scan').focus());
    expect(isFormInUse()).toBe(false);
    act(() => screen.getByLabelText('Find').focus());
    expect(isFormInUse()).toBe(false);
  });
});
