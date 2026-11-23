import React from 'react';
import { Settings as SettingsIcon } from 'lucide-react';
import { useConfig } from '@/hooks/useConfig';
import { useToast } from '@/components/ui/use-toast';
import EngineSettings from '@/components/arb/EngineSettings';
import ProfitGuardrails from '@/components/arb/ProfitGuardrails';
import ConfigSaveStatus from '@/components/arb/ConfigSaveStatus';

export default function EngineConfigurationPage() {
  const { toast } = useToast();
  const { config, save, loading, saving, error } = useConfig();
  if (loading) return <div className="flex items-center justify-center py-24"><div className="w-8 h-8 border-4 border-muted border-t-foreground rounded-full animate-spin" /></div>;
  const handleSave = async (next) => {
    const ok = await save(next);
    toast(ok ? { title: 'Configuration synced to account', duration: 3000 } : { title: 'Account sync failed — settings retained in browser', variant: 'destructive', duration: 5000 });
    return ok;
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <SettingsIcon className="w-5 h-5 text-muted-foreground" />
        <h2 className="text-lg font-semibold">Engine Configuration</h2>
      </div>
      {config && <ProfitGuardrails config={config} onSave={handleSave} />}
      <ConfigSaveStatus error={error} saving={saving} onRetry={handleSave} />
      {config && <EngineSettings config={config} onSave={handleSave} isSaving={saving} />}
    </div>
  );
}