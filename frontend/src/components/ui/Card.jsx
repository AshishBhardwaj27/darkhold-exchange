export function Card({ className = '', children, ...props }) {
    return (
      <div className={`rounded-xl border border-line bg-surface p-5 ${className}`} {...props}>
        {children}
      </div>
    );
  }