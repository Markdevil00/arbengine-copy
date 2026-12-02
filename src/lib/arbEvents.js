// Profit events the executor emitted, in log order. A batch emits one per route, so a single
// receipt can settle every route it carried.
import { keccak_256 } from 'js-sha3';
import { strip } from './abi';

const ARB_EXECUTED = `0x${keccak_256('ArbExecuted(address,uint256,uint256,uint8)')}`.toLowerCase();

export function readArbExecutions(receipt, executor) {
  const out = [];
  const target = String(executor || '').toLowerCase();
  for (const log of receipt?.logs || []) {
    if (String(log.address || '').toLowerCase() !== target) continue;
    if (String(log.topics?.[0] || '').toLowerCase() !== ARB_EXECUTED) continue;
    const data = strip(log.data);
    if (data.length < 192) continue;
    out.push({
      asset: '0x' + strip(log.topics?.[1]).slice(-40),
      profit: BigInt('0x' + data.slice(64, 128)).toString(),
      provider: Number(BigInt('0x' + data.slice(128, 192))),
    });
  }
  return out;
}