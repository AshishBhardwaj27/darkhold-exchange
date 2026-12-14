import { useSocket } from '../../context/SocketContext.jsx';

export default function ConnectionBadge() {
  const { connected } = useSocket();
  return (
    <span
      title={connected ? 'Live updates are connected' : 'Live updates are disconnected. Reconnecting…'}
      className="inline-flex items-center gap-1.5 text-xs text-muted"
    >
      <span className={`h-2 w-2 rounded-full ${connected ? 'bg-buy' : 'bg-warn'}`} />
      {connected ? 'Live' : 'Offline'}
    </span>
  );
}