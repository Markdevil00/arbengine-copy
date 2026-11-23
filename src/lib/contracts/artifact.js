// Precompiled ArbExecutor build (solc 0.8.24, optimizer 200 runs, shanghai) compiled from
// ARB_EXECUTOR_SOURCE. Served from /artifacts and integrity-checked by keccak256 before use.
import { keccak_256 } from 'js-sha3';
import { hexBytes } from '../abi';

export const ARTIFACT_BYTECODE_HASH = 'deddbd46187638ae3d5b6abe1777d9666419efdd08f1e638ee526d2f6bbbe64b';

let pending = null;

export function loadArtifact() {
  if (!pending) {
    pending = fetch('/artifacts/ArbExecutor.json')
      .then(r => { if (!r.ok) throw new Error(`Executor build not found (${r.status})`); return r.json(); })
      .then(a => {
        if (keccak_256(hexBytes(a.bytecode)) !== ARTIFACT_BYTECODE_HASH) throw new Error('Executor build failed its integrity check');
        return { bytecode: a.bytecode, abi: a.abi, version: a.compiler, bytes: (a.bytecode.length - 2) / 2 };
      })
      .catch(err => { pending = null; throw err; });
  }
  return pending;
}