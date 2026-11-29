import { strip, addrWord, word } from './abi';
import { CHAINS } from './chainConfig';
import { rpc } from './rpcProvider';
import { encodeExecuteCall, encodeConstructorArgs, PROVIDER_NUM } from './executorAbi';
import { loadArtifact } from './contracts/artifact';
import { decodeRevert } from './revertDecoder';

export const SIM_ADDRESS = '0x000000000000000000000000000000000000a7b1';
export const SIM_OWNER = '0x000000000000000000000000000000000000a7b0e';
export const ZERO = '0x0000000000000000000000000000000000000000';
export const PROBE_MIN_PROFIT = 1n; // Enforce strictly positive return without zeroing bounds

const runtime = {};
const slot = (n) => '0x' + word(n);

async function virtualCode(chain, rpcUrl) {
  if (runtime[chain]) return runtime[chain];
  const { bytecode } = await loadArtifact();
  const fl = CHAINS[chain].flashLoanProviders;
  const init = '0x' + strip(bytecode) + encodeConstructorArgs(
    SIM_OWNER, fl.aave_v3?.pool || ZERO, fl.balancer?.vault || ZERO, SIM_OWNER
  );

  try {
    runtime[chain] = await rpc(rpcUrl, 'eth_call', [{
      from: SIM_OWNER,
      data: init,
      gas: '0x989680',
    }, 'latest']);
  } catch (err) {
    throw new Error(`Failed to initialize virtual execution code on ${chain}: ${err.message}`);
  }
  return runtime[chain];
}

export async function atomicExecuteSim({ candidate, config, from }) {
  const rpcUrl = config.rpc_urls?.[candidate.chain];
  if (!rpcUrl) throw new Error(`Missing RPC URL for chain: ${candidate.chain}`);
  
  const owner = from || SIM_OWNER;
  const code = await virtualCode(candidate.chain, rpcUrl);

  const overrides = {
    [SIM_ADDRESS]: {
      code,
      stateDiff: {
        [slot(0)]: '0x' + addrWord(owner),
        [slot(2)]: '0x' + addrWord(owner),
        [slot(4)]: slot(1),
      },
    },
  };

  const provider = PROVIDER_NUM[candidate.provider] ?? 0;
  const asset = candidate.startToken.address;
  
  // Preserve actual slippage constraints (`minOut`) to accurately gauge real-world execution risks
  const probeData = encodeExecuteCall(
    provider,
    asset,
    candidate.amountIn,
    candidate.steps
  );

  let rev;
  try {
    await rpc(rpcUrl, 'eth_call', [
      {
        from: SIM_OWNER,
        to: SIM_ADDRESS,
        data: probeData,
        gas: '0x4c4b40',
      },
      'latest',
      overrides,
    ]);
    throw new Error('Simulation completed without triggering profit revert');
  } catch (err) {
    if (!err.data && err.message?.includes('execution reverted')) {
      throw err;
    }
    rev = decodeRevert(err.data);
    if (!rev || rev.name !== 'Unprofitable') {
      throw new Error(`Simulation aborted due to non-target revert: ${rev?.name || err.message}`);
    }
  }

  const [finalBalance, debt] = rev.args;
  const grossProfit = finalBalance - debt;

  return {
    ok: true,
    finalBalance: finalBalance.toString(),
    debt: debt.toString(),
    grossProfit: grossProfit.toString(),
  };
}
