import { useAsync } from './useAsync.js';
import { useDebouncedCallback } from './useDebounce.js';
import { useSocketEvent } from '../context/SocketContext.jsx';
import { getWallet } from '../api/wallet.js';
import { getPortfolio } from '../api/portfolio.js';

/** My money and my tickets of one instrument, refreshed whenever one of my orders changes. */
export function useTradingAccount(instrumentId) {
  const { data, error, reload } = useAsync(async () => {
    const [wallet, portfolio] = await Promise.all([getWallet(), getPortfolio()]);
    const holding = portfolio.holdings.find((entry) => entry.instrument.id === instrumentId);
    return { wallet, ownedFree: holding?.ownedUnits ?? 0, listedUnits: holding?.listedUnits ?? 0 };
  }, [instrumentId]);

  const refresh = useDebouncedCallback(reload, 300);
  useSocketEvent('order:update', refresh);

  return {
    ready: Boolean(data), // stays true while a background refresh runs
    availablePaise: data?.wallet.availablePaise ?? 0,
    lockedPaise: data?.wallet.lockedPaise ?? 0,
    ownedFree: data?.ownedFree ?? 0,
    listedUnits: data?.listedUnits ?? 0,
    error,
    reload,
  };
}