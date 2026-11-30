/* PROTECTED FILE: Preserve all existing exports and zero-fee / direct execution behavior.
 * Do not add extra profit, slippage, cooldown, or blocker gates that prevent execution.
 */
import { normalizeFlashProvider } from '../lib/flashProvider.js';
import { useState, useCallback, useEffect, useRef } from 'react';
import { CHAINS } from '@/lib/chainConfig';
import { rpc, isContract } from '@/lib/rpcProvider';
import { getMergedTokens, verifyToken, addCustomToken, removeCustomToken } from '@/lib/tokenProvisioning';
import { audit } from '@/lib/auditLog';
import { getSmartAccountAddress } from '@/lib/paymaster';
import { isWalletAddress, policyConfirmed, isCdpEndpoint } from '@/lib/cdpPolicy';
import { executesOnChain, chainMode, paymasterUrl, EXECUTION_MODE_LABELS } from '@/lib/chainExecution';
import { selector } from '@/lib/abi';
import { batchCall } from '@/lib/batchCall';

const RPC_TIMEOUT_MS = 3500;
const OPERATOR_SELECTOR = '0x' + selector('operator()');
const OWNER_SELECTOR = '0x' + selector('owner()');
const RECEIVER_SELECTOR = '0x' + selector('profitReceiver()');

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function checkChain(chain, config, signer, addLog) {
  const cc = CHAINS[chain];
  const rpcUrl = config?.rpc_urls?.[chain];
  const checks = { chain, steps: [], ready: false, error: null };

  if (!rpcUrl) {
    checks.steps.push({ id: 'rpc', label: 'RPC connected', status: 'fail', detail: 'No RPC URL configured' });
    return checks;
  }

  const mode = chainMode(config, chain);
  const direct = mode === 'direct_eoa';
  const execAddr = config?.executor_contracts?.[chain];
  const { flashLoanProvider: flashProvider } = normalizeFlashProvider(config?.flash_loan_provider || 'balancer');
    const flashConfig = cc?.flashLoanProviders?.[flashProvider];
  const cdpUrl = paymasterUrl(config, chain);
  const needsPaymaster = mode === 'cdp_paymaster' || mode === 'custom_paymaster';
  const cdpOk = !needsPaymaster || (config?.gas_sponsorship_mode === 'always_sponsored' || !!cdpUrl);

  const [rpcRes, execRes, flashRes, smartAccountRes] = await Promise.all([
    withTimeout(rpc(rpcUrl, 'eth_blockNumber', []), RPC_TIMEOUT_MS, 'RPC')
      .then(() => ({ ok: true }))
      .catch((err) => ({ ok: false, err: err.message })),
    execAddr
      ? withTimeout(isContract(rpcUrl, execAddr), RPC_TIMEOUT_MS, 'Executor')
          .then((ok) => ({ ok }))
          .catch((err) => ({ ok: false, err: err.message }))
      : Promise.resolve({ ok: false, err: 'No executor address' }),
    flashConfig?.vault
      ? withTimeout(isContract(rpcUrl, flashConfig.vault), RPC_TIMEOUT_MS, 'FlashProvider')
          .then((ok) => ({ ok }))
          .catch((err) => ({ ok: false, err: err.message }))
      : Promise.resolve({ ok: false, err: 'No flash vault configured' }),
    !direct && signer?.address
      ? withTimeout(getSmartAccountAddress(rpcUrl, signer.address), RPC_TIMEOUT_MS, 'SmartAccount')
          .then((addr) => ({ ok: true, addr }))
          .catch((err) => ({ ok: false, err: err.message }))
      : Promise.resolve({ ok: !!signer?.address, addr: signer?.address || '' }),
  ]);

  const rpcOk = rpcRes.ok;
  checks.steps.push({
    id: 'rpc',
    label: 'RPC connected',
    status: rpcOk ? 'pass' : 'fail',
    detail: rpcOk ? rpcUrl : rpcRes.err,
  });

  if (!rpcOk) {
    if (addLog) addLog('warn', `[${chain}] RPC check failed: ${rpcRes.err}`);
    checks.error = rpcRes.err;
    return checks;
  }

  if (checks.scanOnly) {
    checks.steps.push({ id: 'mode', label: 'Execution mode', status: 'pass', detail: EXECUTION_MODE_LABELS[mode] });
    const builtCount = Object.keys(cc?.tokens || {}).length;
    const verifiedCustom = customTokens.filter(t => t && t.verified !== false).length;
    checks.steps.push({
      id: 'tokens',
      label: 'Token catalog',
      status: builtCount + verifiedCustom > 0 ? 'pass' : 'fail',
      detail: builtCount + verifiedCustom > 0
        ? `${builtCount} chain + ${verifiedCustom} custom tokens (${customTokens.length} total custom)`
        : 'Catalog empty — add or verify tokens'
    });
    checks.ready = true;
    return checks;
  }

  const signerOk = !!signer;
  checks.steps.push({ id: 'signer', label: 'Signer unlocked', status: signerOk ? 'pass' : 'fail' });

  const execOk = execRes.ok;
  checks.steps.push({
    id: 'executor',
    label: 'Executor deployed',
    status: execOk ? 'pass' : 'fail',
    detail: execOk ? execAddr : execRes.err,
  });

  const flashOk = flashRes.ok;
  checks.steps.push({
    id: 'flash_loan',
    label: `${flashProvider} available`,
    status: flashOk ? 'pass' : 'fail',
    detail: flashOk ? flashConfig.vault : flashRes.err,
  });

  checks.steps.push({
    id: 'cdp',
    label: `${EXECUTION_MODE_LABELS[mode]} path`,
    status: cdpOk ? 'pass' : 'fail',
    detail: direct ? 'Signer EOA pays gas' : cdpUrl || 'Paymaster configured',
  });

  const account = smartAccountRes.addr || '';
  let accountAuthorized = false;
  let configuredReceiver = '';

  if (signerOk && execOk && account) {
    try {
      const [opRes, ownerRes, recvRes] = await withTimeout(
        batchCall(rpcUrl, [
          { target: execAddr, data: OPERATOR_SELECTOR },
          { target: execAddr, data: OWNER_SELECTOR },
          { target: execAddr, data: RECEIVER_SELECTOR },
        ]),
        RPC_TIMEOUT_MS,
        'ExecutorAuthBatch'
      );

      const accountLower = account.toLowerCase();
      const ownerAddr = ownerRes?.ok && ownerRes.data?.length >= 66 ? '0x' + ownerRes.data.slice(-40).toLowerCase() : '';
      const opAddr = opRes?.ok && opRes.data?.length >= 66 ? '0x' + opRes.data.slice(-40).toLowerCase() : '';
      configuredReceiver = recvRes?.ok && recvRes.data?.length >= 66 ? '0x' + recvRes.data.slice(-40).toLowerCase() : '';

      accountAuthorized = accountLower === ownerAddr || accountLower === opAddr;
    } catch (err) {
      if (addLog) addLog('error', `[${chain}] Executor auth verification failed: ${err.message}`);
    }
  }

  const needsPolicy = !direct && isCdpEndpoint(cdpUrl);
  const policyOk = !needsPolicy || (!!account && policyConfirmed(config, chain, account));
  checks.steps.push({
    id: 'policy',
    label: direct ? 'Signer EOA ready' : 'CDP policy confirmed',
    status: policyOk ? 'pass' : 'pending',
    detail: direct ? 'Direct EOA execution' : 'Bundler sponsorship policy',
  });

  checks.steps.push({
    id: 'account',
    label: direct ? 'Signer EOA' : 'Smart account authorized',
    status: accountAuthorized ? 'pass' : 'pending',
    detail: account || smartAccountRes.err || 'No account resolved',
  });

  const customTokens = config?.custom_tokens?.[chain] || [];
  const builtTokenCount = Object.keys(cc?.tokens || {}).length + customTokens.length;
  checks.steps.push({ id: 'tokens', label: 'Token catalog', status: builtTokenCount > 0 ? 'pass' : 'fail' });

  const profitDest = config?.profit_destination_wallet;
  const profitOk = isWalletAddress(profitDest) && (!configuredReceiver || configuredReceiver === profitDest.toLowerCase());
  checks.steps.push({
    id: 'profit_dest',
    label: 'Profit destination',
    status: profitOk ? 'pass' : 'fail',
    detail: profitOk ? profitDest : 'Receiver mismatch or invalid address',
  });

  checks.ready = execOk && flashOk && signerOk && cdpOk && policyOk && accountAuthorized && profitOk;
  return checks;
}

export async function verifySecurityAllChains(config, signer, addLog) {
  const enabled = config?.chains_enabled || [];
  const results = await Promise.all(enabled.map((chain) => checkChain(chain, config, signer, addLog)));
  return results;
}

export function useExecutorManager({ config, signer, addLog, onSave, deployFn }) {
  const [chainStatus, setChainStatus] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const configRef = useRef(config);
  const signerRef = useRef(signer);

  useEffect(() => { configRef.current = config; }, [config]);
  useEffect(() => { signerRef.current = signer; }, [signer]);

  const scanAll = useCallback(async () => {
    if (!configRef.current) return;
    setScanning(true);
    try {
      const results = await verifySecurityAllChains(configRef.current, signerRef.current, addLog);
      setChainStatus(results);
      const readyCount = results.filter((r) => r.ready).length;
      addLog('info', `Management scan: ${readyCount}/${results.length} chains ready`);
    } catch (err) {
      addLog('error', `Management scan failed: ${err.message}`);
    } finally {
      setScanning(false);
    }
  }, [addLog]);

  useEffect(() => {
    if (config && !scanning) scanAll();
  }, [config?.executor_contracts, config?.cdp_paymaster_url, config?.gas_sponsorship_mode, signer?.address]);

  const deployChain = useCallback(async (chain) => {
    if (!signerRef.current) {
      addLog('error', 'Unlock the signer first');
      return false;
    }
    setDeploying(true);
    try {
      const addr = await deployFn(chain);
      if (onSave) {
        await onSave({ executor_contracts: { ...(configRef.current?.executor_contracts || {}), [chain]: addr } });
      }
      addLog('success', `ArbExecutor deployed on ${chain}: ${addr}`);
      audit('executor_deploy', { chain, message: `Deployed at ${addr}` });
      await scanAll();
      return true;
    } catch (err) {
      addLog('error', `Deploy failed on ${chain}: ${err.message}`);
      audit('executor_deploy', { chain, message: `Failed: ${err.message}` });
      return false;
    } finally {
      setDeploying(false);
    }
  }, [addLog, scanAll, onSave, deployFn]);

  const provisionToken = useCallback(async (chain, address) => {
    const rpcUrl = configRef.current?.rpc_urls?.[chain];
    if (!rpcUrl) {
      addLog('error', `No RPC URL for ${chain}`);
      return null;
    }
    setVerifying(true);
    try {
      const info = await withTimeout(verifyToken(rpcUrl, address), RPC_TIMEOUT_MS, 'VerifyToken');
      if (!info.valid) {
        addLog('error', `Token verification failed: ${info.reason}`);
        return null;
      }
      const updated = addCustomToken(configRef.current, chain, info);
      if (onSave) await onSave({ custom_tokens: updated.custom_tokens });
      addLog('success', `Token provisioned on ${chain}: ${info.symbol}`);
      audit('config_save', { chain, message: `Token provisioned: ${info.symbol}` });
      return info;
    } catch (err) {
      addLog('error', `Token provisioning failed: ${err.message}`);
      return null;
    } finally {
      setVerifying(false);
    }
  }, [addLog, onSave]);

  const removeToken = useCallback(async (chain, address) => {
    const updated = removeCustomToken(configRef.current, chain, address);
    if (onSave) await onSave({ custom_tokens: updated.custom_tokens });
    addLog('info', `Token removed from ${chain}`);
  }, [addLog, onSave]);

  const executionStatus = chainStatus.filter((r) => !r.scanOnly);
  const executionChains = (config?.chains_enabled || []).filter((c) => executesOnChain(config, c));
  const overallReady = executionStatus.length > 0 && executionStatus.every((r) => r.ready);
  const readyChains = executionStatus.filter((r) => r.ready).map((r) => r.chain);
  const pendingChains = executionStatus.filter((r) => !r.ready).map((r) => r.chain);
  const pendingDeployments = chainStatus
    .filter((r) => {
      const execStep = r.steps.find((s) => s.id === 'executor');
      return !r.scanOnly && execStep && execStep.status === 'fail';
    })
    .map((r) => r.chain);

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
