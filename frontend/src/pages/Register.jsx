import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '../components/ui/Card.jsx';
import { Input } from '../components/ui/Input.jsx';
import { Button } from '../components/ui/Button.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { fieldErrorsOf } from '../api/errors.js';
import {
  validateEmail,
  validateUsername,
  validateFullName,
  validatePassword,
  passwordChecks,
} from '../utils/validators.js';

export default function Register() {
  const { register } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ fullName: '', username: '', email: '', password: '' });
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
    const found = {
      fullName: validateFullName(form.fullName),
      username: validateUsername(form.username),
      email: validateEmail(form.email),
      password: validatePassword(form.password),
    };
    if (Object.values(found).some(Boolean)) {
      setErrors(found);
      return;
    }

    setSubmitting(true);
    setFormError('');
    try {
      // Only these four fields are sent. The server decides everything else (for example the role).
      await register({
        fullName: form.fullName.trim(),
        username: form.username.trim().toLowerCase(),
        email: form.email.trim(),
        password: form.password,
      });
      toast.success('Account created. Welcome to the exchange!');
    } catch (error) {
      if (error.code === 'EMAIL_TAKEN') setErrors({ email: error.message });
      else if (error.code === 'USERNAME_TAKEN') setErrors({ username: error.message });
      else if (error.code === 'VALIDATION_ERROR') {
        const fields = fieldErrorsOf(error);
        if (Object.keys(fields).length > 0) setErrors(fields);
        else setFormError(error.message);
      } else setFormError(error.message);
    } finally {
      setSubmitting(false);
    }
  }

  const checks = passwordChecks(form.password);

  return (
    <div className="mx-auto max-w-md space-y-4 py-8">
      <div className="space-y-1 text-center">
        <h1 className="text-2xl font-semibold">Create your account</h1>
        <p className="text-sm text-muted">It takes under a minute.</p>
      </div>

      <Card>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError && (
            <p role="alert" className="rounded-lg border border-sell/40 bg-sell/10 px-3 py-2 text-sm text-sell">
              {formError}
            </p>
          )}
          <Input label="Full name" autoComplete="name" value={form.fullName} onChange={update('fullName')} error={errors.fullName} />
          <Input
            label="Username"
            autoComplete="username"
            value={form.username}
            onChange={update('username')}
            error={errors.username}
            hint="3-20 letters, numbers or underscores"
          />
          <Input label="Email" type="email" autoComplete="email" value={form.email} onChange={update('email')} error={errors.email} />
          <div className="space-y-2">
            <Input
              label="Password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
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
            <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              {checks.map((check) => (
                <li key={check.id} data-ok={String(check.ok)} className={check.ok ? 'text-buy' : 'text-muted'}>
                  {check.ok ? '✓' : '•'} {check.label}
                </li>
              ))}
            </ul>
          </div>
          <Button type="submit" loading={submitting} className="w-full">
            {submitting ? 'Creating account…' : 'Create account'}
          </Button>
        </form>
      </Card>

      <p className="text-center text-sm text-muted">
        Already have an account?{' '}
        <Link to="/login" className="text-accent-hover hover:underline">Sign in</Link>
      </p>
    </div>
  );
}