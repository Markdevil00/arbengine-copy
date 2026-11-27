import { useState, useCallback, useEffect, useRef } from 'react';
import { CHAINS } from '@/lib/chainConfig';
import { rpc, isContract } from '@/lib/rpcProvider';
import { getMergedTokens, verifyToken, addCustomToken, removeCustomToken } from '@/lib/tokenProvisioning';
import { audit } from '@/lib/auditLog';
import { getSmartAccountAddress } from '@/lib/paymaster';
import { isWalletAddress, policyConfirmed, isCdpEndpoint } from '@/lib/cdpPolicy';
import { executesOnChain, chainMode, paymasterUrl, EXECUTION_MODE_LABELS } from '@/lib/chainExecution';
import { selector } from '@/lib/abi';

// Check readiness for a single chain: RPC, signer, executor, flash loan, CDP, tokens.
async function checkChain(chain, config, signer) {
  const cc = CHAINS[chain];
  const rpcUrl = config?.rpc_urls?.[chain];
  const checks = { chain, steps: [], ready: false, scanOnly: !executesOnChain(config, chain) };

  // 1. RPC connectivity
  let rpcOk = false;
  if (rpcUrl) {
    try { await rpc(rpcUrl, 'eth_blockNumber', [], 5000); rpcOk = true; }
    catch {}
  }
  checks.steps.push({ id: 'rpc', label: 'RPC connected', status: rpcOk ? 'pass' : 'fail', detail: rpcUrl ? rpcUrl.slice(0, 30) + '…' : 'No URL set' });

  if (!rpcOk) { checks.ready = false; return checks; }
  // Scan-only chains deliberately skip every submission prerequisite.
  if (checks.scanOnly) {
    checks.steps.push({ id: 'mode', label: 'Execution mode', status: 'pass', detail: 'Scan only — switch it to an execution mode to submit' });
    checks.steps.push({ id: 'tokens', label: 'Token catalog', status: 'pass', detail: `${Object.keys(cc.tokens).length} built-in + ${(config?.custom_tokens?.[chain] || []).filter(t => t.verified).length} custom` });
    return checks;
  }

  // 2. Signer
  const signerOk = !!signer;
  checks.steps.push({ id: 'signer', label: 'Signer unlocked', status: signerOk ? 'pass' : 'pending', detail: signer ? signer.address.slice(0, 10) + '…' : 'Unlock in Signer tab' });

  // 3. Executor contract deployed
  const execAddr = config?.executor_contracts?.[chain];
  let execOk = false;
  if (execAddr) {
    try { execOk = await isContract(rpcUrl, execAddr); } catch {}
  }
  checks.steps.push({ id: 'executor', label: 'Executor deployed', status: execOk ? 'pass' : 'pending', detail: execOk ? execAddr.slice(0, 10) + '…' : 'Not deployed' });

  // 4. Flash loan provider available
  const flashProvider = config?.flash_loan_provider || 'balancer';
  const flashConfig = cc.flashLoanProviders[flashProvider];
  let flashOk = false;
  if (flashConfig) {
    try { flashOk = await isContract(rpcUrl, flashConfig.vault || flashConfig.pool); } catch {}
  }
  checks.steps.push({ id: 'flash_loan', label: `${flashProvider} available`, status: flashOk ? 'pass' : 'fail', detail: flashOk ? 'Ready' : 'Provider contract not found' });

  // 5. Submission path for this chain
  const cdpUrl = paymasterUrl(config, chain);
  const mode = chainMode(config, chain);
  const direct = mode === 'direct_eoa';
  const needsPaymaster = mode === 'cdp_paymaster' || mode === 'custom_paymaster';
  const cdpOk = !needsPaymaster || (config?.gas_sponsorship_mode === 'cdp_paymaster' && !!cdpUrl);
  checks.steps.push({
    id: 'cdp', label: `${EXECUTION_MODE_LABELS[mode]} path`, status: cdpOk ? 'pass' : 'pending',
    detail: direct ? 'Signer EOA pays this chain’s gas; no CDP portal needed' : cdpOk ? 'Endpoint configured; the paymaster must approve each operation' : `Add a paymaster or bundler endpoint for ${chain}`,
  });
  let account = '';
  let accountAuthorized = false;
  if (signer && (cdpOk || direct)) {
    try {
      account = direct ? signer.address : await getSmartAccountAddress(rpcUrl, signer.address);
      if (execOk) {
        const values = await Promise.all(['owner()', 'operator()'].map(async signature => {
          const value = await rpc(rpcUrl, 'eth_call', [{ to: execAddr, data: '0x' + selector(signature) }, 'latest']);
          return '0x' + value.slice(-40).toLowerCase();
        }));
        accountAuthorized = values.includes(account.toLowerCase());
      }
    } catch { /* The checklist remains pending; submission cannot bypass it. */ }
  }
  // Only a CDP-hosted endpoint has a CDP policy to acknowledge locally. Pimlico, Alchemy and
  // any other bundler govern sponsorship in their own dashboard.
  const needsPolicy = !direct && isCdpEndpoint(cdpUrl);
  const policyOk = !needsPolicy || (!!account && policyConfirmed(config, chain, account, execAddr));
  checks.steps.push({
    id: 'policy', label: direct || !needsPolicy ? 'No CDP policy needed' : 'User-confirmed CDP allowlist',
    status: policyOk ? 'pass' : 'pending',
    detail: direct
      ? 'Direct EOA execution is atomic and needs no paymaster policy'
      : !needsPolicy
        ? 'Your own bundler governs sponsorship; no CDP policy to acknowledge'
        : policyOk ? 'Acknowledged by user; independently checked by CDP' : 'Allowlist and confirm the smart account and target contracts',
  });
  checks.steps.push({
    id: 'account', label: direct ? 'Signer EOA authorized' : 'Smart account authorized',
    status: accountAuthorized ? 'pass' : 'pending',
    detail: accountAuthorized ? account : direct ? 'Relaunch the executor from the signer EOA' : 'Deploy through CDP so the smart account owns the executor',
  });

  // 6. Token provisioning
  const customTokens = (config?.custom_tokens?.[chain] || []).filter(t => t.verified);
  const builtTokenCount = Object.keys(cc.tokens).length;
  checks.steps.push({ id: 'tokens', label: 'Token catalog', status: 'pass', detail: `${builtTokenCount} built-in + ${customTokens.length} custom` });

  // 7. Profit destination
  const profitDest = config?.profit_destination_wallet;
  const profitOk = isWalletAddress(profitDest);
  checks.steps.push({ id: 'profit_dest', label: 'Profit destination', status: profitOk ? 'pass' : 'pending', detail: profitOk ? profitDest.slice(0, 10) + '…' : 'Save a valid destination wallet' });

  checks.ready = execOk && flashOk && signerOk && cdpOk && policyOk && accountAuthorized && profitOk;
  return checks;
}

// Run security verification across all enabled chains.
async function verifySecurityAllChains(config, signer) {
  const chains = config?.chains_enabled || [];
  const results = await Promise.all(chains.map(c => checkChain(c, config, signer)));
  return results;
}

export function useExecutorManager({ config, signer, onSave, addLog }) {
  const [chainStatus, setChainStatus] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [deploying, setDeploying] = useState(null);
  const [verifying, setVerifying] = useState(null);
  const configRef = useRef(config);
  const signerRef = useRef(signer);
  useEffect(() => { configRef.current = config; }, [config]);
  useEffect(() => { signerRef.current = signer; }, [signer]);

  const scanAll = useCallback(async () => {
    if (!config) return;
    setScanning(true);
    try {
      const results = await verifySecurityAllChains(config, signer);
      setChainStatus(results);
      const readyCount = results.filter(r => r.ready).length;
      addLog?.('info', `Management scan: ${readyCount}/${results.length} chains ready`);
    } catch (err) {
      addLog?.('error', `Management scan failed: ${err.message}`);
    }
    setScanning(false);
  }, [config, signer, addLog]);

  // Auto-scan when config or signer changes.
  useEffect(() => {
    if (config && !scanning) scanAll();
  }, [config?.executor_contracts, config?.cdp_paymaster_url, config?.cdp_paymaster_urls, config?.cdp_allowlist_confirmations, config?.profit_destination_wallet, signer]);

  const deployChain = useCallback(async (chain, deployFn) => {
    if (!signerRef.current) { addLog?.('error', 'Unlock the signer first'); return false; }
    setDeploying(chain);
    try {
      const addr = await deployFn(chain);
      if (!await onSave({ executor_contracts: { [chain]: addr } })) throw new Error('Deployed on-chain, but account sync failed; address retained in browser.');
      addLog?.('success', `ArbExecutor deployed on ${chain}: ${addr}`);
      audit('executor_deploy', { chain, message: `ArbExecutor deployed: ${addr}`, result: 'success' });
      await scanAll();
      return true;
    } catch (err) {
      addLog?.('error', `Deploy failed on ${chain}: ${err.message}`);
      audit('executor_deploy', { chain, message: `Deploy failed: ${err.message}`, result: 'failure' });
      return false;
    } finally { setDeploying(null); }
  }, [addLog, scanAll, onSave]);

  const provisionToken = useCallback(async (chain, address) => {
    const rpcUrl = configRef.current?.rpc_urls?.[chain];
    if (!rpcUrl) { addLog?.('error', `No RPC URL for ${chain}`); return null; }
    setVerifying(chain);
    try {
      const info = await verifyToken(rpcUrl, address);
      if (!info.valid) { addLog?.('error', `Token verification failed: ${info.error}`); return null; }
      const updated = addCustomToken(configRef.current, chain, info);
      if (!await onSave({ custom_tokens: { [chain]: updated.custom_tokens[chain] } })) throw new Error('Token retained in browser; account sync failed.');
      addLog?.('success', `Token provisioned on ${chain}: ${info.symbol} (${info.decimals} decimals)${info.proxy ? ' ⚠ proxy' : ''}`);
      audit('config_save', { chain, message: `Token provisioned: ${info.symbol} at ${info.address}`, result: 'success' });
      return info;
    } catch (err) {
      addLog?.('error', `Token provisioning failed: ${err.message}`);
      return null;
    }
    setVerifying(null);
  }, [addLog, onSave]);

  const removeToken = useCallback(async (chain, address) => {
    const updated = removeCustomToken(configRef.current, chain, address);
    await onSave({ custom_tokens: { [chain]: updated.custom_tokens[chain] } });
    addLog?.('info', `Token removed from ${chain}`);
  }, [onSave, addLog]);

  const executionStatus = chainStatus.filter(r => !r.scanOnly);
  const executionChains = (config?.chains_enabled || []).filter(c => executesOnChain(config, c));
  const overallReady = executionStatus.length > 0 && executionStatus.every(r => r.ready);
  const readyChains = executionStatus.filter(r => r.ready).map(r => r.chain);
  const pendingChains = executionStatus.filter(r => !r.ready).map(r => r.chain);
  const pendingDeployments = chainStatus.filter(r => {
    const execStep = r.steps.find(s => s.id === 'executor');
    return !r.scanOnly && execStep && execStep.status !== 'pass';
  }).map(r => r.chain);

  return {
    chainStatus,
    scanning,
    deploying,
    verifying,
    scanAll,
    deployChain,
    provisionToken,
    removeToken,
    overallReady,
    readyChains,
    pendingChains,
    pendingDeployments,
    executionChains,
  };
}