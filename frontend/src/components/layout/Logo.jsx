import { Link } from 'react-router-dom';

export default function Logo({ to = '/' }) {
  return (
    <Link to={to} className="flex items-center gap-2 font-semibold tracking-tight">
      <svg viewBox="0 0 32 32" className="h-6 w-6 drop-shadow-[0_0_8px_rgba(124,58,237,0.8)]" aria-hidden="true">
        <path d="M16 2l12 14-12 14L4 16z" fill="#7c3aed" />
        <path d="M16 8l6 8-6 8-6-8z" fill="#0a0a0f" opacity="0.5" />
      </svg>
      <span>
        Darkhold <span className="text-accent-hover">Exchange</span>
      </span>
    </Link>
  );
}