import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ToastProvider, useToast } from './ToastContext.jsx';

function Demo() {
  const toast = useToast();
  return (
    <>
      <button onClick={() => toast.success('Saved!')}>success</button>
      <button onClick={() => toast.error('Broken!')}>error</button>
      <button onClick={() => Array.from({ length: 6 }, (_, i) => toast.info(`note ${i + 1}`))}>many</button>
    </>
  );
}

afterEach(() => vi.useRealTimers());

describe('toasts', () => {
  it('shows a toast and removes it automatically', () => {
    vi.useFakeTimers();
    render(<ToastProvider><Demo /></ToastProvider>);

    fireEvent.click(screen.getByText('success'));
    expect(screen.getByRole('status')).toHaveTextContent('Saved!');

    act(() => vi.advanceTimersByTime(5000));
    expect(screen.queryByText('Saved!')).not.toBeInTheDocument();
  });

  it('announces errors as alerts and can be dismissed by hand', () => {
    render(<ToastProvider><Demo /></ToastProvider>);

    fireEvent.click(screen.getByText('error'));
    expect(screen.getByRole('alert')).toHaveTextContent('Broken!');

    fireEvent.click(screen.getByLabelText('Dismiss notification'));
    expect(screen.queryByText('Broken!')).not.toBeInTheDocument();
  });

  it('keeps at most four toasts, dropping the oldest', () => {
    render(<ToastProvider><Demo /></ToastProvider>);

    fireEvent.click(screen.getByText('many'));
    expect(screen.queryByText('note 1')).not.toBeInTheDocument();
    expect(screen.queryByText('note 2')).not.toBeInTheDocument();
    expect(screen.getByText('note 3')).toBeInTheDocument();
    expect(screen.getByText('note 6')).toBeInTheDocument();
  });

  it('refuses to be used outside its provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Demo />)).toThrow('useToast must be used inside <ToastProvider>');
    spy.mockRestore();
  });
});