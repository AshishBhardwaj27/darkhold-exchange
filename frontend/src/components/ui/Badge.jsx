const STYLES = {
    neutral: 'border-line text-muted',
    accent: 'border-accent/50 bg-accent/10 text-accent-hover',
    warn: 'border-warn/50 bg-warn/10 text-warn',
    buy: 'border-buy/50 bg-buy/10 text-buy',
    sell: 'border-sell/50 bg-sell/10 text-sell',
  };
  
  export function Badge({ tone = 'neutral', children }) {
    return (
      <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${STYLES[tone]}`}>
        {children}
      </span>
    );
  }