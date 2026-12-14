export const formatDateTime = (iso) =>
  new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export const formatTime = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour12: false });