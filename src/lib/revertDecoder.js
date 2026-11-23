// Decode revert data from the ArbExecutor (custom errors), Error(string), and Panic(uint256).
import { selector, strip } from './abi';

const SIGS = [
  'HopSlippage(uint256,uint256,uint256)',
  'Unprofitable(uint256,uint256,uint256)',
  'NotAuthorized()', 'InvalidCallback()', 'InvalidRoute()',
  'ProviderUnavailable()', 'Reentrancy()', 'TokenCallFailed(address)',
];
const BY_SEL = Object.fromEntries(SIGS.map(s => [selector(s), s.split('(')[0]]));

const TEXT = {
  HopSlippage: (a) => `hop ${Number(a[0]) + 1} returned less than its minimum`,
  Unprofitable: (a) => `final balance ${a[0]} below loan debt ${a[1]} + min profit`,
  NotAuthorized: () => 'caller is not the executor owner/operator',
  InvalidCallback: () => 'invalid flash-loan callback',
  InvalidRoute: () => 'route failed contract validation',
  ProviderUnavailable: () => 'flash-loan provider not available on this chain',
  Reentrancy: () => 'reentrancy guard',
  TokenCallFailed: (a) => `token transfer/approve failed (0x${a[0].toString(16).padStart(40, '0')})`,
};

export function decodeRevert(data) {
  const s = strip(data || '');
  if (s.length < 8) return { name: 'Unknown', text: 'reverted without a reason', args: [] };
  const sel = s.slice(0, 8);
  const body = s.slice(8);
  const args = [];
  for (let i = 0; i + 64 <= body.length; i += 64) args.push(BigInt('0x' + body.slice(i, i + 64)));
  if (sel === '08c379a0' && args.length >= 2) {
    const len = Number(args[1]);
    const hex = body.slice(128, 128 + len * 2);
    const msg = (hex.match(/.{2}/g) || []).map(b => String.fromCharCode(parseInt(b, 16))).join('');
    return { name: 'Error', text: msg || 'reverted', args };
  }
  if (sel === '4e487b71') return { name: 'Panic', text: `panic 0x${(args[0] || 0n).toString(16)}`, args };
  const name = BY_SEL[sel];
  if (name) return { name, text: TEXT[name](args), args };
  return { name: 'Unknown', text: `reverted (0x${sel})`, args };
}