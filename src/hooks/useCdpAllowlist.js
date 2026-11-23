import { useEffect, useState } from 'react';
import { getSmartAccountAddress, CREATE2_PROXY } from '@/lib/paymaster';
import { compileContract, predictCreate2Address } from '@/lib/deploy';
import { isWalletAddress, policyConfirmed } from '@/lib/cdpPolicy';
import { CHAINS } from '@/lib/chainConfig';

export default function useCdpAllowlist(config, signer, onSave) {
  const [details, setDetails] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const endpoint = config?.cdp_paymaster_urls?.base || config?.cdp_paymaster_url || '';
  useEffect(() => {
    let active = true;
    setDetails(null); setError(''); setBusy(false);
    if (!signer || !config?.rpc_urls?.base) return;
    setBusy(true);
    (async () => {
      const sender = await getSmartAccountAddress(config.rpc_urls.base, signer.address);
      const targets = [CREATE2_PROXY];
      if (config.executor_contracts?.base) targets.push(config.executor_contracts.base);
      let predicted = '';
      if (isWalletAddress(config.profit_destination_wallet)) {
        const { bytecode } = await compileContract();
        const providers = CHAINS.base.flashLoanProviders;
        predicted = await predictCreate2Address(config.rpc_urls.base, sender, providers.aave_v3.pool, providers.balancer.vault, config.profit_destination_wallet, bytecode, '0x' + '0'.repeat(63) + '1');
        targets.push(predicted);
      }
      if (active) setDetails({ sender, targets: [...new Set(targets.map(t => t.toLowerCase()))], predicted });
    })().catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [signer?.address, config?.rpc_urls?.base, config?.executor_contracts?.base, config?.profit_destination_wallet]);
  const confirmed = !!details && details.targets.every(target => policyConfirmed(config, 'base', details.sender, target));
  const confirm = async () => {
    setSaving(true);
    try {
      const ok = await onSave({ cdp_allowlist_confirmations: { base: { sender: details.sender, endpoint: endpoint.trim(), policy_id: config.cdp_policy_id || '', targets: details.targets, confirmed_at: new Date().toISOString() } } });
      if (!ok) setError('Confirmation retained in browser, but account sync failed. Retry saving before execution.');
    } finally { setSaving(false); }
  };
  return { details, error, busy, saving, confirmed, confirm, endpoint };
}