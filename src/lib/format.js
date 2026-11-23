// Human-readable route formatting shared by the dashboard, trade history, and logs.
export function formatRoute(route) {
  if (!route || route.length === 0) return '';
  const parts = [route[0].tokenIn.symbol];
  for (const e of route) {
    parts.push(`→[${e.dexName}${e.stable ? '/s' : ''}]→`);
    parts.push(e.tokenOut.symbol);
  }
  return parts.join(' ');
}

export function formatRouteCompact(route) {
  if (!route || route.length === 0) return '';
  return route.map(e => `${e.tokenIn.symbol}→${e.tokenOut.symbol}(${e.dexName})`).join(' | ');
}