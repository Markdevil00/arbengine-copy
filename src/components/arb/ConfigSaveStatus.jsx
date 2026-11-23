import React from 'react';
import { Button } from '@/components/ui/button';

export default function ConfigSaveStatus({ error, saving, onRetry }) {
  if (!error) return null;
  return <div role="status" className="rounded-lg border bg-card p-3 text-xs space-y-2">
    <p className="text-destructive">{error}</p>
    <Button size="sm" variant="outline" disabled={saving} onClick={() => onRetry({})}>{saving ? 'Syncing…' : 'Retry account sync'}</Button>
  </div>;
}