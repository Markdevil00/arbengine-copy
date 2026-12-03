// The executor's own authorization state, checked the same way for a single trade and a batch.
import { batchCall, addressAt } from './batchCall';
import { selector } from './abi';

const OPERATOR = selector('operator()');
const OWNER = selector('owner()');
const RECEIVER = selector('profitReceiver()');

export async function assertExecutorReady({ rpcUrl, executor, account, chain, config, direct }) {
  const [opRes, ownerRes, recvRes] = await batchCall(rpcUrl, [
    { target: executor, data: '0x' + OPERATOR },
    { target: executor, data: '0x' + OWNER },
    { target: executor, data: '0x' + RECEIVER },
  ]);
  if (!opRes?.ok || !ownerRes?.ok || !recvRes?.ok) {
    throw new Error(`Executor ${executor} did not return its authorization and receiver state on ${chain}.`);
  }
  const accountAddr = String(account).toLowerCase();
  const isOwner = addressAt(ownerRes.data) === accountAddr;
  const isOperator = addressAt(opRes.data) === accountAddr;
  if (!isOwner && !isOperator) {
    throw new Error(direct
      ? 'The executor does not authorize the signer EOA. Relaunch it from the Chain Launch panel so the EOA owns it.'
      : 'The executor must authorize the CDP smart account. Relaunch it through the sponsored launch flow.');
  }
  const configuredReceiver = addressAt(recvRes.data);
  if (configuredReceiver !== String(config.profit_destination_wallet || '').toLowerCase()) {
    throw new Error('Executor profit receiver differs from Settings. Update it in Executor Management before trading.');
  }
}