import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '../components/ui/Card.jsx';
import { Input } from '../components/ui/Input.jsx';
import { Button } from '../components/ui/Button.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { validateEmail } from '../utils/validators.js';

export default function Login() {
  const { login } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const update = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    setErrors((current) => ({ ...current, [field]: null }));
  };

  async function onSubmit(event) {
    event.preventDefault();
    const found = { email: validateEmail(form.email), password: form.password ? null : 'Password is required' };
    if (found.email || found.password) {
      setErrors(found);
      return;
    }

    setSubmitting(true);
    setFormError('');
    try {
      await login({ email: form.email.trim(), password: form.password });
      toast.success('Welcome back!');
      // GuestRoute notices we are signed in and redirects, so no navigate() is needed here.
    } catch (error) {
      setFormError(error.message); // wrong password, rate limit, server down...
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-4 py-8">
      <div className="space-y-1 text-center">
        <h1 className="text-2xl font-semibold">Sign in</h1>
        <p className="text-sm text-muted">Welcome back to the exchange.</p>
      </div>

      <Card>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError && (
            <p role="alert" className="rounded-lg border border-sell/40 bg-sell/10 px-3 py-2 text-sm text-sell">
              {formError}
            </p>
          )}
          <Input
            label="Email"
            type="email"
            autoComplete="email"
            value={form.email}
            onChange={update('email')}
            error={errors.email}
          />
          <Input
            label="Password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            value={form.password}
            onChange={update('password')}
            error={errors.password}
            right={
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((shown) => !shown)}
                className="px-2 text-xs text-muted hover:text-ink"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            }
          />
          <Button type="submit" loading={submitting} className="w-full">
            {submitting ? 'Signing in…' : 'Sign in'}
          </Button>

          {import.meta.env.DEV && (
            <button
              type="button"
              onClick={() => setForm({ email: 'demo.trader1@darkhold.local', password: 'DemoTrader#2027' })}
              className="w-full text-center text-xs text-muted hover:text-ink"
            >
              Fill in the demo trader (development only)
            </button>
          )}
        </form>
      </Card>

      <p className="text-center text-sm text-muted">
        New here?{' '}
        <Link to="/register" className="text-accent-hover hover:underline">Create an account</Link>
      </p>
    </div>
  );
}