// Full atomic EVM simulation of a trade without deploying anything. The compiled ArbExecutor
// is placed at a virtual address via eth_call state override, then execute() runs the real
// flash loan → swaps → repayment against live chain state. Calling it with an impossible
// minProfit makes the contract revert with Unprofitable(finalBalance, debt, …), which reveals
// the exact amount the trade settles with right now (profit or loss, all fees included).
import { rpc } from './rpcProvider';
import { strip, addrWord, word } from './abi';
import { CHAINS } from './chainConfig';
import { encodeExecuteCall, encodeConstructorArgs, PROVIDER_NUM } from './executorAbi';
import { loadArtifact } from './contracts/artifact';
import { decodeRevert } from './revertDecoder';

export const SIM_ADDRESS = '0x000000000000000000000000000000000000a7b1';
const SIM_OWNER = '0x00000000000000000000000000000000000a7b0e';
const ZERO = '0x0000000000000000000000000000000000000000';
const PROBE_MIN_PROFIT = 2n ** 200n;
const runtime = {};
const slot = (n) => '0x' + word(n);

async function virtualCode(chain, rpcUrl) {
  if (runtime[chain]) return runtime[chain];
  const { bytecode } = await loadArtifact();
  const fl = CHAINS[chain].flashLoanProviders;
  const init = '0x' + strip(bytecode) + encodeConstructorArgs(SIM_OWNER, fl.aave_v3?.pool || ZERO, fl.balancer?.vault || ZERO, SIM_OWNER);
  runtime[chain] = await rpc(rpcUrl, 'eth_call', [{ from: SIM_OWNER, data: init, gas: '0x989680' }, 'latest'], 15000);
  return runtime[chain];
}

export async function atomicSimulate({ candidate, config, from }) {
  const rpcUrl = config.rpc_urls[candidate.chain];
  const owner = from || SIM_OWNER;
  const code = await virtualCode(candidate.chain, rpcUrl);
  const overrides = {
    [SIM_ADDRESS]: { code, stateDiff: { [slot(0)]: '0x' + addrWord(owner), [slot(2)]: '0x' + addrWord(owner), [slot(4)]: slot(1) } },
  };
  const provider = PROVIDER_NUM[candidate.provider] ?? 0;
  const asset = candidate.startToken.address;
  const probe = encodeExecuteCall(provider, asset, candidate.amountIn, PROBE_MIN_PROFIT, candidate.steps.map(s => ({ ...s, minOut: '0' })));

  let rev;
  try {
    await rpc(rpcUrl, 'eth_call', [{ from: owner, to: SIM_ADDRESS, data: probe, gas: '0x4c4b40' }, 'latest', overrides], 20000);
    return { ok: false, reason: 'simulation returned without settling' };
  } catch (err) {
    if (!err.data) return { ok: false, reason: err.message };
    rev = decodeRevert(err.data);
  }
  if (rev.name !== 'Unprofitable') return { ok: false, reason: rev.text };

  const [finalBalance, debt] = rev.args;
  const profit = finalBalance - debt;
  let gasUsed = null;
  let gasNote = '';
  if (profit > 0n) {
    // Measure exact gas with the real slippage-protected minOuts and minProfit = 0.
    const real = encodeExecuteCall(provider, asset, candidate.amountIn, 0n, candidate.steps);
    try {
      gasUsed = parseInt(await rpc(rpcUrl, 'eth_estimateGas', [{ from: owner, to: SIM_ADDRESS, data: real }, 'latest', overrides], 20000), 16);
    } catch (err) {
      gasNote = err.data ? decodeRevert(err.data).text : 'gas measurement unavailable on this RPC';
    }
  }
  return { ok: true, finalBalance, debt, profit, gasUsed, gasNote };
}