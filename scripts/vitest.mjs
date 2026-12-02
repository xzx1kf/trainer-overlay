// Runs Vitest with the Windows drive letter upper-cased.
//
// VS Code terminals open in `c:\...`. Started from there, Vitest loads two
// copies of itself (one under `c:`, one under `C:`) and every test file fails
// with "failed to find the current suite". Re-launching from `C:\...` avoids
// it. On other platforms this is a plain pass-through.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const cwd = process.cwd().replace(/^[a-z]:/, (drive) => drive.toUpperCase());
const bin = join(cwd, 'node_modules', 'vitest', 'vitest.mjs');

const result = spawnSync(process.execPath, [bin, ...process.argv.slice(2)], {
  cwd,
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
