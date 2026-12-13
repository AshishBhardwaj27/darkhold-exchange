export function Spinner({ size = 'md' }) {
    const dimension = size === 'sm' ? 'h-4 w-4' : 'h-6 w-6';
    return (
      <svg role="status" aria-label="Loading" className={`${dimension} animate-spin text-accent`} viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" className="opacity-25" />
        <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
    );
  }
  
  export function PageSpinner() {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }