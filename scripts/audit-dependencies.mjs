import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const sourceRoots = ['src', 'server'];
const rootFiles = ['vite.config.js', 'eslint.config.js', 'tailwind.config.js', 'postcss.config.js'];
const textExtensions = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx']);

function walk(directory, onFile) {
  if (!existsSync(directory)) return;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!['data', 'node_modules', 'dist'].includes(entry.name)) walk(absolutePath, onFile);
    } else if (entry.isFile() && textExtensions.has(extname(entry.name))) {
      onFile(absolutePath);
    }
  }
}

function packageName(specifier) {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('#')) return null;
  if (specifier.startsWith('node:')) return null;
  const segments = specifier.split('/');
  return specifier.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0];
}

const importedPackages = new Set();
for (const sourceRoot of sourceRoots) {
  walk(join(root, sourceRoot), (absolutePath) => {
    const source = readFileSync(absolutePath, 'utf8');
    const patterns = [
      /\bfrom\s+['"]([^'"]+)['"]/g,
      /\bimport\s+['"]([^'"]+)['"]/g,
      /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
      /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    ];
    for (const pattern of patterns) {
      for (const match of source.matchAll(pattern)) {
        const name = packageName(match[1]);
        if (name) importedPackages.add(name);
      }
    }
  });
}

for (const rootFile of rootFiles) {
  const absolutePath = join(root, rootFile);
  if (!existsSync(absolutePath)) continue;
  const source = readFileSync(absolutePath, 'utf8');
  for (const match of source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
    const name = packageName(match[1]);
    if (name) importedPackages.add(name);
  }
}

function unusedPackages(dependencies) {
  return Object.keys(dependencies || {}).filter((name) => !importedPackages.has(name)).sort();
}

const unusedRuntime = unusedPackages(packageJson.dependencies);
const unusedDevelopment = unusedPackages(packageJson.devDependencies);

console.log('Dependências de runtime sem import direto:');
console.log(unusedRuntime.length ? unusedRuntime.map((name) => `- ${name}`).join('\n') : '- nenhuma');
console.log('\nDependências de desenvolvimento sem import direto:');
console.log(unusedDevelopment.length ? unusedDevelopment.map((name) => `- ${name}`).join('\n') : '- nenhuma');
