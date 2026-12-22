// CLEARNET ON PURPOSE. Separate process, used only by `report` for the "without mixnet" columns.
// It has no access to the wallet and queries only the burn address.
import { measure } from './targets.js';
process.stdout.write(JSON.stringify(await measure(fetch, Number(process.argv[2]))) + '\n', () => process.exit());
