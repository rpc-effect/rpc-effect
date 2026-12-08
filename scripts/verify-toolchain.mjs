// Full repository verification, in the same order as CI.
import { step } from './_run.mjs';

step('ready (repo)', 'pnpm', ['run', 'ready']);
step('parity table (repo)', process.execPath, ['scripts/verify-parity-table.mjs']);
process.stdout.write('\nTOOLCHAIN VERIFIED\n');
