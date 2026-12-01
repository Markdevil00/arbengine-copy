// The chain's own gas record for a sponsored operation. The UserOperationEvent emitted by
// EntryPoint v0.6 carries the exact actualGasUsed and actualGasCost the paymaster charged,
// which is the only figure that reconciles with the explorer.
import { keccak_256 } from 'js-sha3';
import { strip } from './abi';

export const USER_OPERATION_EVENT = `0x${keccak_256('UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)')}`.toLowerCase();

const topicAddress = (topic) => (topic ? '0x' + strip(topic).slice(-40) : '');

// Returns null when the receipt carries no UserOperationEvent (a plain transaction).
export function readUserOperationEvent(receipt, entryPoint) {
  for (const log of receipt?.logs || []) {
    if (entryPoint && String(log.address || '').toLowerCase() !== String(entryPoint).toLowerCase()) continue;
    if (String(log.topics?.[0] || '').toLowerCase() !== USER_OPERATION_EVENT) continue;
    const data = strip(log.data);
    if (data.length < 256) continue;
    return {
      userOpHash: log.topics?.[1] || '',
      sender: topicAddress(log.topics?.[2]),
      paymaster: topicAddress(log.topics?.[3]),
      nonce: BigInt('0x' + data.slice(0, 64)).toString(),
      success: BigInt('0x' + data.slice(64, 128)) === 1n,
      actualGasCostWei: BigInt('0x' + data.slice(128, 192)).toString(),
      actualGasUsed: Number(BigInt('0x' + data.slice(192, 256))),
    };
  }
  return null;
}