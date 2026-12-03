// Profit events the executor emitted, in log order. A batch emits one per route, so a single
// receipt can settle every route it carried.
import { keccak_256 } from 'js-sha3';
import { strip } from './abi';

export const ARB_EXECUTED_EVENT = `0x${keccak_256('ArbExecuted(address,uint256,uint256,uint8)')}`.toLowerCase();
const WORD = 64;

// Compiled ArbExecutor ABI: ArbExecuted(address indexed asset, uint256 amount,
// uint256 profit, uint8 provider). Asset is topic[1]; data contains exactly 3 ABI words.
export function readArbExecutions(receipt, executor) {
  const out = [];
  const target = String(executor || '').toLowerCase();
  for (const log of receipt?.logs || []) {
    if (String(log.address || '').toLowerCase() !== target) continue;
    if (String(log.topics?.[0] || '').toLowerCase() !== ARB_EXECUTED_EVENT) continue;
    const assetTopic = strip(log.topics?.[1]);
    const data = strip(log.data);
    if (assetTopic.length !== WORD || data.length !== WORD * 3 || !/^[\da-f]+$/i.test(data)) continue;
    const provider = BigInt(`0x${data.slice(WORD * 2, WORD * 3)}`);
    if (provider > 255n) continue;
    out.push({
      asset: `0x${assetTopic.slice(-40)}`,
      amount: BigInt(`0x${data.slice(0, WORD)}`).toString(),
      profit: BigInt(`0x${data.slice(WORD, WORD * 2)}`).toString(),
      provider: Number(provider),
    });
  }
  return out;
}
