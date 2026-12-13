import { useState } from 'react';
import { Modal, Input, Button } from './ui';
import { useAuth } from './AuthContext';
import { apiFetch, getAuthHeaders } from '../utils/api';
import { validatePassword } from '../utils/validation';
import { config } from '../config';

export default function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { token } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  const close = () => {
    setDone(false);
    setError(null);
    onClose();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const invalid = validatePassword(next);
    if (invalid) { setError(invalid); return; }
    setLoading(true);
    try {
      const res = await apiFetch(`${config.apiUrl}/auth/password`, {
        method: 'PUT',
        headers: getAuthHeaders(token),
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Failed to change password');
      setDone(true);
      setCurrent('');
      setNext('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change password');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open={open} onClose={close} title="Change password" size="sm">
      {done ? <p className="text-text-primary">Password changed.</p> : (
        <form onSubmit={submit} className="space-y-4">
          <Input type="password" label="Current password" value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" required fullWidth />
          <Input type="password" label="New password" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" helperText="At least 8 characters" required fullWidth />
          {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
          <Button type="submit" loading={loading} fullWidth>Change password</Button>
        </form>
      )}
    </Modal>
  );
}
