'use strict';
// node scripts/package.cjs [githubUser]
// Builds release/*.vsix and release/github-upload.zip. With a GitHub user name, README images point to that repo.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const root = path.join(__dirname, '..');
const release = path.join(root, 'release');
const pkgFile = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
const user = process.argv[2];

if (user) {
  if (!/^[A-Za-z0-9-]{1,39}$/.test(user)) throw new Error(`Not a GitHub user name: ${user}`);
  const url = `https://github.com/${user}/${pkg.name}`;
  Object.assign(pkg, { repository: { type: 'git', url: `${url}.git` }, homepage: `${url}#readme`, qna: `${url}/issues`, bugs: { url: `${url}/issues`, email: pkg.author.email } });
  fs.writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
}

const run = (cmd) => cp.execSync(cmd, { cwd: root, stdio: 'inherit' });
fs.rmSync(release, { recursive: true, force: true });
fs.mkdirSync(release, { recursive: true });
const draft = pkg.repository ? '' : '-DRAFT-no-image-links';
const vsix = path.join('release', `${pkg.name}-${pkg.version}${draft}.vsix`);
run(`npx --yes @vscode/vsce package --out "${vsix}" ${pkg.repository ? '' : '--no-rewrite-relative-links --allow-missing-repository'}`);

const files = ['brand.js', 'core.js', 'extension.js', 'panel.html', 'package.json', 'README.md', 'CHANGELOG.md', 'SUPPORT.md', 'LICENSE', '.gitignore', '.vscodeignore', 'docs', 'media', 'scripts'];
const tar = process.platform === 'win32' ? '"C:\\Windows\\System32\\tar.exe" --format zip -c -f' : 'zip -r';
run(`${tar} release/github-upload.zip ${files.join(' ')}`);
console.log(fs.readdirSync(release).join('\n'));
