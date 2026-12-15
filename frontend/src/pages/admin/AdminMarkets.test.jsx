import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminMarkets from './AdminMarkets.jsx';
import { listCategories, listInstruments } from '../../api/instruments.js';
import { updateCategory, haltMarket, resumeMarket } from '../../api/admin.js';
import { ApiError } from '../../api/errors.js';
import { renderWithProviders } from '../../test/render.jsx';

vi.mock('../../api/instruments.js');
vi.mock('../../api/admin.js');

const category = { id: 'c1', slug: 'event-tickets', name: 'Event Tickets', maxResaleBps: 12_000, isSeed: true };
const market = (over = {}) => ({
  id: 'i1', code: 'ARENA', name: 'Arena Cup Final', status: 'ACTIVE', isSeed: true, faceValuePaise: 200_000, tickSizePaise: 100,
  category: { id: 'c1', slug: 'event-tickets', name: 'Event Tickets' },
  pricing: { multiplierBps: 12_000, multiplierSource: 'CATEGORY', minPricePaise: 100, maxResalePricePaise: 240_000 },
  supply: { totalUnits: 5, listedUnits: 1 }, ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  listCategories.mockResolvedValue([category]);
  listInstruments.mockResolvedValue({ items: [market()], nextCursor: null });
});

describe('Admin markets and pricing', () => {
  it('shows each category multiplier and each market\'s price cap', async () => {
    renderWithProviders(<AdminMarkets />);

    expect((await screen.findAllByText('Event Tickets')).length).toBeGreaterThan(0); // the category row and the market's category column
    expect(await screen.findByText('Arena Cup Final')).toBeInTheDocument();
    expect(screen.getByText('₹2,400.00')).toBeInTheDocument();
    expect(screen.getAllByText(/1\.20x/).length).toBeGreaterThan(0);
  });

  it('changes a category multiplier, converting 1.5 to basis points', async () => {
    const user = userEvent.setup();
    updateCategory.mockResolvedValue({});
    renderWithProviders(<AdminMarkets />);

    await user.click(await screen.findByRole('button', { name: 'Edit multiplier' }));
    const dialog = screen.getByRole('dialog');
    const box = within(dialog).getByLabelText('Multiplier');
    expect(box).toHaveValue('1.20');

    await user.clear(box);
    await user.type(box, '1.5');
    await user.click(within(dialog).getByRole('button', { name: 'Save multiplier' }));

    await waitFor(() => expect(updateCategory).toHaveBeenCalledWith('c1', { maxResaleBps: 15_000 }));
  });

  it('refuses an invalid multiplier without calling the server', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AdminMarkets />);

    await user.click(await screen.findByRole('button', { name: 'Edit multiplier' }));
    const dialog = screen.getByRole('dialog');
    const box = within(dialog).getByLabelText('Multiplier');
    await user.clear(box);
    await user.type(box, '9');
    await user.click(within(dialog).getByRole('button', { name: 'Save multiplier' }));

    expect(within(dialog).getByText(/from 1.00 to 5.00/)).toBeInTheDocument();
    expect(updateCategory).not.toHaveBeenCalled();
  });

  it('halts a market only after confirmation', async () => {
    const user = userEvent.setup();
    haltMarket.mockResolvedValue({});
    renderWithProviders(<AdminMarkets />);

    await user.click(await screen.findByRole('button', { name: 'Halt' }));
    expect(haltMarket).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Halt trading' }));

    await waitFor(() => expect(haltMarket).toHaveBeenCalledWith('i1'));
    await waitFor(() => expect(listInstruments).toHaveBeenCalledTimes(2)); // the table refreshed
  });

  it('explains why a market could not be resumed', async () => {
    const user = userEvent.setup();
    listInstruments.mockResolvedValue({ items: [market({ status: 'HALTED' })], nextCursor: null });
    resumeMarket.mockRejectedValue(
      new ApiError({ status: 409, code: 'MARKET_INCONSISTENT', message: 'The market failed its consistency checks', details: { problems: ['sell order X holds 0 tickets'] } })
    );
    renderWithProviders(<AdminMarkets />);

    await user.click(await screen.findByRole('button', { name: 'Resume' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Resume trading' }));

    expect(await screen.findByText(/consistency checks: sell order X holds 0 tickets/)).toBeInTheDocument();
  });
});