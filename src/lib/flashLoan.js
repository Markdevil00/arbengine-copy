// Live flash-loan terms per chain: provider availability, fee, and borrowable liquidity.
// Balancer liquidity = token.balanceOf(vault), fee from the protocol fees collector (1e18 = 100%).
// Aave liquidity = underlying.balanceOf(aToken) (aToken is word 8 of getReserveData).
import { multicall } from './rpcProvider';
import { selector, addrWord, strip } from './abi';
import { CHAINS } from './chainConfig';

const FLASHLOAN_PREMIUM = selector('FLASHLOAN_PREMIUM_TOTAL()');
const GET_COLLECTOR = selector('getProtocolFeesCollector()');
const GET_FEE_PCT = selector('getFlashLoanFeePercentage()');
const GET_RESERVE = selector('getReserveData(address)');
const BALANCE_OF = selector('balanceOf(address)');
const ZERO = '0x0000000000000000000000000000000000000000';

const cache = {};
const big = (h) => { const s = strip(h); return s.length ? BigInt('0x' + s) : 0n; };
const addrAt = (h, i) => '0x' + strip(h).slice(i * 64 + 24, (i + 1) * 64);

export async function getFlashTerms(rpcUrl, chain, startAddrs) {
  const key = chain + ':' + startAddrs.map(a => a.toLowerCase()).sort().join(',');
  if (cache[key] && Date.now() - cache[key].ts < 60000) return cache[key].data;
  const cc = CHAINS[chain];
  const aavePool = cc.flashLoanProviders.aave_v3?.pool;
  const balVault = cc.flashLoanProviders.balancer?.vault;

  const r1 = [];
  if (aavePool) {
    r1.push({ target: aavePool, data: '0x' + FLASHLOAN_PREMIUM });
    for (const a of startAddrs) r1.push({ target: aavePool, data: '0x' + GET_RESERVE + addrWord(a) });
  }
  if (balVault) {
    r1.push({ target: balVault, data: '0x' + GET_COLLECTOR });
    for (const a of startAddrs) r1.push({ target: a, data: '0x' + BALANCE_OF + addrWord(balVault) });
  }
  const res = r1.length ? await multicall(rpcUrl, r1) : [];
  let i = 0;
  let aaveFee = 0;
  const aTokens = {};
  if (aavePool) {
    const p = res[i++];
    aaveFee = p?.success ? Number(big(p.data)) : 0;
    for (const a of startAddrs) {
      const r = res[i++];
      const at = r?.success && strip(r.data).length >= 9 * 64 ? addrAt(r.data, 8) : ZERO;
      if (at !== ZERO) aTokens[a.toLowerCase()] = at;
    }
  }
  let collector = null;
  const balBalances = {};
  if (balVault) {
    const c = res[i++];
    if (c?.success && strip(c.data).length >= 64) collector = addrAt(c.data, 0);
    for (const a of startAddrs) { const r = res[i++]; balBalances[a.toLowerCase()] = r?.success ? big(r.data) : 0n; }
  }

  const r2 = [];
  const tags = [];
  if (collector && collector !== ZERO) { r2.push({ target: collector, data: '0x' + GET_FEE_PCT }); tags.push(null); }
  for (const [a, at] of Object.entries(aTokens)) { r2.push({ target: a, data: '0x' + BALANCE_OF + addrWord(at) }); tags.push(a); }
  const res2 = r2.length ? await multicall(rpcUrl, r2) : [];
  let balFeeBps = 0;
  const aaveBalances = {};
  res2.forEach((r, j) => {
    if (tags[j] === null) {
      const pct = r?.success ? big(r.data) : 0n;
      balFeeBps = Number((pct * 10000n + 10n ** 18n - 1n) / 10n ** 18n);
    } else aaveBalances[tags[j]] = r?.success ? big(r.data) : 0n;
  });

  const data = {
    balancer: { available: !!collector && collector !== ZERO, feeBps: balFeeBps, balances: balBalances },
    aave_v3: { available: !!aavePool && Object.keys(aTokens).length > 0, feeBps: aaveFee, balances: aaveBalances },
  };
  cache[key] = { ts: Date.now(), data };
  return data;
}

const canBorrow = (t, a, amt) => !!t?.available && (t.balances[a] ?? 0n) >= amt;

export function pickProvider(terms, preferred, tokenAddr, amountWei) {
  const a = tokenAddr.toLowerCase();
  const amt = BigInt(amountWei);
  if (canBorrow(terms[preferred], a, amt)) return { provider: preferred, feeBps: terms[preferred].feeBps };
  const alt = Object.keys(terms)
    .filter(n => n !== preferred && canBorrow(terms[n], a, amt))
    .sort((x, y) => terms[x].feeBps - terms[y].feeBps)[0];
  return alt ? { provider: alt, feeBps: terms[alt].feeBps } : null;
}

// Largest amount (base units) any available provider can lend for this token.
export function maxBorrowable(terms, tokenAddr) {
  const a = tokenAddr.toLowerCase();
  let best = 0n;
  for (const t of Object.values(terms)) {
    if (t.available && (t.balances[a] ?? 0n) > best) best = t.balances[a];
  }
  return best;
}