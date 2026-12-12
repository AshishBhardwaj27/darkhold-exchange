import { Instrument } from '../assets/instrument.model.js';
import { AppError } from '../../utils/AppError.js';
import { getMarketState } from '../orders/marketState.js';

// Milestone 7 replaces this with cached, event-driven market data.
export async function getBookSnapshot(instrumentId, depth) {
  const instrument = await Instrument.findById(instrumentId).select('status').lean();
  if (!instrument) throw AppError.notFound('Instrument not found', 'INSTRUMENT_NOT_FOUND');

  const { book } = await getMarketState(instrumentId);
  return { status: instrument.status, ...book.snapshot(depth) };
}