import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminUsers from './AdminUsers.jsx';
import { listUsers, setUserStatus } from '../../api/admin.js';
import { renderWithProviders } from '../../test/render.jsx';

vi.mock('../../api/admin.js');

const users = [
  { id: 'u1', username: 'boss', fullName: 'Boss Admin', email: 'boss@example.com', role: 'ADMIN', status: 'ACTIVE', createdAt: '2026-12-01T10:00:00Z' },
  { id: 'u2', username: 'alice', fullName: 'Alice Doe', email: 'alice@example.com', role: 'USER', status: 'ACTIVE', createdAt: '2026-12-02T10:00:00Z' },
];
const setup = () => renderWithProviders(<AdminUsers />, { auth: { user: { id: 'u1', role: 'ADMIN' } } });

beforeEach(() => {
  vi.resetAllMocks();
  listUsers.mockResolvedValue({ items: users, nextCursor: null });
});

describe('Admin users', () => {
  it('lists users, and you cannot change your own status', async () => {
    setup();
    expect(await screen.findByText('Alice Doe')).toBeInTheDocument();
    const [mine, theirs] = screen.getAllByRole('button', { name: 'Suspend' });
    expect(mine).toBeDisabled();
    expect(theirs).toBeEnabled();
  });

  it('suspends a user after confirmation and refreshes the list', async () => {
    const user = userEvent.setup();
    setUserStatus.mockResolvedValue({});
    setup();
    await screen.findByText('Alice Doe');

    await user.click(screen.getAllByRole('button', { name: 'Suspend' })[1]);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/signed out immediately/)).toBeInTheDocument();
    expect(setUserStatus).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Suspend user' }));
    await waitFor(() => expect(setUserStatus).toHaveBeenCalledWith('u2', 'SUSPENDED'));
    await waitFor(() => expect(listUsers).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/alice was suspended/)).toBeInTheDocument();
  });

  it('searches on the server after the typing pauses', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByText('Alice Doe');

    await user.type(screen.getByLabelText('Search'), 'ali');
    await waitFor(() => expect(listUsers).toHaveBeenCalledWith(expect.objectContaining({ q: 'ali' })));
  });
});