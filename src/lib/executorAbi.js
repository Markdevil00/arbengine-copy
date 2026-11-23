// ABI encoding for the deployed ArbExecutor contract. Step kinds match the
// contract's _swap branches: 0 UniV2, 1 UniV3 SwapRouter02, 2 UniV3 w/ deadline,
// 3 Solidly (4-field route), 4 Camelot (fee-on-transfer).
import { addrWord, word, selector, requireAddress, requireUint } from '@/lib/abi';

const KIND_NUM = { v2: 0, v3: 1, v3_deadline: 2, solidly4: 3, camelot: 4 };

export function encodeStep(edge, amountIn, minOut) {
  const k = KIND_NUM[edge.tokenKind];
  if (k == null) throw new Error(`Unsupported executor step kind: ${edge.tokenKind}`);
  requireAddress(edge.router, 'Swap router');
  requireAddress(edge.tokenIn.address, 'Input token');
  requireAddress(edge.tokenOut.address, 'Output token');
  requireAddress(edge.factory || '0x0000000000000000000000000000000000000000', 'Factory', true);
  requireUint(edge.fee || 0, 24, 'Pool fee');
  requireUint(minOut, 256, 'Minimum output');
  if (typeof edge.stable !== 'boolean' && edge.stable != null) throw new Error('Pool stable flag must be boolean.');
  return [
    word(k),
    addrWord(edge.router),
    addrWord(edge.tokenIn.address),
    addrWord(edge.tokenOut.address),
    word(edge.fee || 0),
    word(edge.stable ? 1 : 0),
    addrWord(edge.factory || '0x0000000000000000000000000000000000000000'),
    word(minOut),
  ].join('');
}

export function encodeExecuteCall(providerNum, asset, amount, minProfit, steps) {
  requireAddress(asset, 'Flash-loan asset');
  if (providerNum !== 0 && providerNum !== 1) throw new Error('Unsupported flash-loan provider.');
  if (requireUint(amount, 256, 'Flash-loan amount') === 0n) throw new Error('Flash-loan amount must be positive.');
  requireUint(minProfit, 256, 'Minimum profit');
  if (!Array.isArray(steps) || steps.length < 2 || steps.length > 4) throw new Error('An atomic route requires 2–4 steps.');
  const start = asset.toLowerCase();
  if (steps[0].edge.tokenIn.address.toLowerCase() !== start || steps[steps.length - 1].edge.tokenOut.address.toLowerCase() !== start) throw new Error('Flash-loan route must start and end in the borrowed asset.');
  steps.forEach((step, i) => {
    const input = step.edge.tokenIn.address.toLowerCase(), output = step.edge.tokenOut.address.toLowerCase();
    if (input === output || (i < steps.length - 1 && (output === start || output !== steps[i + 1].edge.tokenIn.address.toLowerCase()))) throw new Error('Executor route has disconnected or malformed token parameters.');
  });
  const EXEC = selector('execute(uint8,address,uint256,uint256,(uint8,address,address,address,uint24,bool,address,uint256)[])');
  const stepHex = steps.map(s => encodeStep(s.edge, s.amountIn, s.minOut)).join('');
  const headLen = 32 * 5;
  const off = headLen;
  const body = word(steps.length) + stepHex;
  return '0x' + EXEC + word(providerNum) + addrWord(asset) + word(amount) + word(minProfit) + word(off) + body;
}

export function encodeConstructorArgs(owner, aavePool, balancerVault, profitReceiver) {
  return addrWord(owner) + addrWord(aavePool) + addrWord(balancerVault) + addrWord(profitReceiver || owner);
}

export function encodeSetOperator(operator) {
  return '0x' + selector('setOperator(address)') + addrWord(operator);
}

export const PROVIDER_NUM = { balancer: 0, aave_v3: 1 };