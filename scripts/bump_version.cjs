const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const packageInfo = JSON.parse(read('package.json'));
const mode = process.argv[2] || '--check';
if (!['--check', '--patch'].includes(mode)) throw new Error('Use --check or --patch.');
if (!/^\d+\.\d+\.\d+$/.test(packageInfo.version)) throw new Error('Expected a numeric major.minor.patch version.');

const files = new Map();
for (const name of ['package.json', 'package-lock.json', 'src-tauri/tauri.conf.json']) {
    const value = JSON.parse(read(name));
    files.set(name, { value, versions: [value.version, ...(name === 'package-lock.json' ? [value.packages[''].version] : [])] });
}
const cargo = read('src-tauri/Cargo.toml');
const lock = read('src-tauri/Cargo.lock');
const backend = read('app/version.py');
const cargoVersion = cargo.match(/^version = "([^"]+)"/m)?.[1];
const lockVersion = lock.match(/\[\[package\]\]\nname = "speech-guider"\nversion = "([^"]+)"/)?.[1];
const backendVersion = backend.match(/^APP_VERSION = "([^"]+)"/m)?.[1];
const versions = [...Array.from(files.values()).flatMap(file => file.versions), cargoVersion, lockVersion, backendVersion];
if (versions.some(version => version !== packageInfo.version)) throw new Error('Application version sources disagree. Synchronize them before building.');
if (mode === '--check') {
    console.log(`Application version consistent: ${packageInfo.version}`);
} else {
    const [major, minor, patch] = packageInfo.version.split('.').map(Number);
    const next = `${major}.${minor}.${patch + 1}`;
    for (const [name, file] of files) {
        file.value.version = next;
        if (name === 'package-lock.json') file.value.packages[''].version = next;
        fs.writeFileSync(path.join(root, name), JSON.stringify(file.value, null, 2) + '\n');
    }
    fs.writeFileSync(path.join(root, 'src-tauri/Cargo.toml'), cargo.replace(/^version = "[^"]+"/m, `version = "${next}"`));
    fs.writeFileSync(path.join(root, 'src-tauri/Cargo.lock'), lock.replace(/(\[\[package\]\]\nname = "speech-guider"\nversion = ")[^"]+"/, (_match, prefix) => `${prefix}${next}"`));
    fs.writeFileSync(path.join(root, 'app/version.py'), backend.replace(/^APP_VERSION = "[^"]+"/m, `APP_VERSION = "${next}"`));
    console.log(`Application version: ${packageInfo.version} → ${next}`);
}
