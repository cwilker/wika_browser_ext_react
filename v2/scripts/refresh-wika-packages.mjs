import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const plugins = resolve(process.env.WIKA_PLUGIN_CHECKOUT ?? resolve(root, '../../wika_plugins_react'));
function run(args, cwd) { const result = spawnSync('npm', args, { cwd, stdio: 'inherit' }); if (result.status !== 0) process.exit(result.status ?? 1); }
for (const name of ['core', 'react']) {
  run(['run', 'build', '--workspace', `@wika/${name}`], plugins);
  run(['pack', '--workspace', `@wika/${name}`, '--pack-destination', resolve(root, 'vendor')], plugins);
}
run(['install', './vendor/wika-core-0.1.0.tgz', './vendor/wika-react-0.1.0.tgz', '--ignore-scripts'], root);
