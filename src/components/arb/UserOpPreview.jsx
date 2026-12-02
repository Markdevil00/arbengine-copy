import React, { useState } from 'react';
import { Cpu, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { prepareUserOperation, ENTRY_POINT } from '@/lib/paymaster';
import { cdpEndpoint } from '@/lib/cdpPolicy';
import { selector, addrWord } from '@/lib/abi';

const Row = ({ label, value, mono = true }) => (
  <div className="flex flex-col gap-0.5 border-b border-border/60 py-1.5 last:border-0">
    <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</span>
    <span className={`text-[11px] break-all ${mono ? 'font-mono' : ''}`}>{value}</span>
  </div>
);

export default function UserOpPreview({ config, signer }) {
  const [state, setState] = useState({ loading: false, error: '', prepared: null });

  const build = async () => {
    setState({ loading: true, error: '', prepared: null });
    try {
      const rpcUrl = config?.rpc_urls?.base;
      const cdpUrl = cdpEndpoint(config, 'base');
      const executor = config?.executor_contracts?.base;
      const target = executor || signer.address;
      const callData = executor
        ? '0x' + selector('setProfitReceiver(address)') + addrWord(config.profit_destination_wallet)
        : '0x';
      const prepared = await prepareUserOperation({
        config, chain: 'base', cdpUrl, rpcUrl, owner: signer.address,
        target, callData, ownerPriv: signer.priv, chainId: 8453, preview: true,
      });
      setState({ loading: false, error: '', prepared });
    } catch (err) {
      setState({ loading: false, error: err.message, prepared: null });
    }
  };

  if (!signer || !config?.chains_enabled?.includes('base')) return null;
  const op = state.prepared?.op;

  return (
    <section className="rounded-lg border bg-card p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold flex items-center gap-1.5"><Cpu className="w-4 h-4 text-primary" />Provisioned UserOperation</h4>
        <Button size="sm" variant="outline" onClick={build} disabled={state.loading} className="gap-1.5">
          {state.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          {state.loading ? 'Provisioning…' : 'Provision'}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Previews a signed Base settings operation, not a trade: the v0.6 account batch is decoded and checked, every gas field is the bundler's own estimate verbatim, and the signature is verified against your system signer. EntryPoint {ENTRY_POINT.slice(0, 10)}… supplies the hash. Nothing is submitted.
      </p>
      {state.error && <p role="alert" className="text-xs text-destructive">{state.error}</p>}
      {!op && !state.loading && !state.error && <p className="text-xs text-muted-foreground">Provision to inspect the live payload.</p>}
      {op && (
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Row label="sender" value={op.sender} />
          <Row label="nonce" value={String(BigInt(op.nonce))} />
          <Row label="initCode" value={state.prepared.initCode === '0x' ? '0x (account deployed)' : `${state.prepared.initCode.slice(0, 42)}… (${state.prepared.initCode.length / 2 - 1} bytes)`} />
          <Row label="factory" value={state.prepared.factory || '—'} />
          <Row label={`callData — verified batch (${state.prepared.calls.length} calls)`} value={op.callData} />
          <Row label="callGasLimit" value={String(BigInt(op.callGasLimit))} />
          <Row label="verificationGasLimit" value={String(BigInt(op.verificationGasLimit))} />
          <Row label="preVerificationGas" value={String(BigInt(op.preVerificationGas))} />
          <Row label="paymaster verification gas — bundler reported" value={state.prepared.bundlerGas?.paymaster?.paymasterVerificationGasLimit ?? 'not reported by this bundler'} />
          <Row label="paymaster postOp gas — bundler reported" value={state.prepared.bundlerGas?.paymaster?.paymasterPostOpGasLimit ?? 'not reported by this bundler'} />
          <Row label="maxFeePerGas" value={String(BigInt(op.maxFeePerGas))} />
          <Row label="maxPriorityFeePerGas" value={String(BigInt(op.maxPriorityFeePerGas))} />
          <Row label="paymasterAndData" value={`${op.paymasterAndData.slice(0, 42)}… (${(op.paymasterAndData.length - 2) / 2} bytes)`} />
          <Row label="system signer signature — verified, 65 bytes" value={op.signature} />
          <Row label="userOpHash (EntryPoint)" value={state.prepared.opHash} />
          <Row label="account deployed" value={state.prepared.accountDeployed ? 'yes' : 'no — initCode included'} />
        </div>
      )}
    </section>
  );
}