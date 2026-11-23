import React, { useCallback } from 'react';
import { FileCode } from 'lucide-react';
import { useConfig } from '@/hooks/useConfig';
import { useSigner } from '@/hooks/useSigner';
import { useToast } from '@/components/ui/use-toast';
import SignerCard from '@/components/arb/SignerCard';
import CdpSetupWizard from '@/components/arb/CdpSetupWizard';
import CredentialsPanel from '@/components/arb/CredentialsPanel';
import ContractDeployer from '@/components/arb/ContractDeployer';
import ConfigSaveStatus from '@/components/arb/ConfigSaveStatus';
import UserOpPreview from '@/components/arb/UserOpPreview';

export default function ContractManagementPage() {
  const { toast } = useToast();
  const { config, save, loading, saving, error } = useConfig();
  const { signer } = useSigner();
  const addLog = useCallback((type, msg) => console.log(`[${type}] ${msg}`), []);
  if (loading) return <div className="flex items-center justify-center py-24"><div className="w-8 h-8 border-4 border-muted border-t-foreground rounded-full animate-spin" /></div>;
  const handleSave = async (next) => {
    const ok = await save(next);
    toast(ok ? { title: 'Saved to account', duration: 3000 } : { title: 'Account sync failed — browser copy retained', variant: 'destructive', duration: 5000 });
    return ok;
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <FileCode className="w-5 h-5 text-muted-foreground" />
        <h2 className="text-lg font-semibold">Contract & Signer Management</h2>
      </div>
      <ConfigSaveStatus error={error} saving={saving} onRetry={handleSave} />
      <SignerCard config={config} />
      <CredentialsPanel config={config} onSave={handleSave} />
      <CdpSetupWizard config={config} signer={signer} onSave={handleSave} addLog={addLog} />
      <UserOpPreview config={config} signer={signer} />
      <ContractDeployer config={config} signer={signer} onSave={handleSave} addLog={addLog} />
    </div>
  );
}