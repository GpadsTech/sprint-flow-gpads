import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const sourceRoots = ['src', 'server'];
const ignoredSourcePaths = [join('src', 'data')];
const forbiddenPatterns = [
  { label: 'Base44 SDK', pattern: /@base44\/sdk/i },
  { label: 'Base44 database global', pattern: /__B44_DB__/i },
  { label: 'Base44 app endpoint', pattern: /\/api\/apps\//i },
  { label: 'Base44 environment variable', pattern: /VITE_BASE44_/i },
  { label: 'Base44 hosted file', pattern: /base44\.app/i },
  { label: 'Base44 client adapter', pattern: /base44Client/i },
  { label: 'Base44 access token', pattern: /base44-access-token/i },
  { label: 'Base44 platform name', pattern: /\bbase44\b/i },
  { label: 'legacy hosted media host', pattern: /media\.db\.com|static\.wixstatic\.com/i },
];

const textExtensions = new Set([
  '.cjs',
  '.css',
  '.html',
  '.js',
  '.json',
  '.jsonc',
  '.jsx',
  '.mjs',
  '.sql',
  '.ts',
  '.tsx',
  '.txt',
]);

function walk(directory, onFile) {
  if (!existsSync(directory)) return;

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = join(directory, entry.name);
    if (entry.isDirectory()) {
      walk(absolutePath, onFile);
    } else if (entry.isFile() && textExtensions.has(extname(entry.name))) {
      onFile(absolutePath);
    }
  }
}

function isIgnored(absolutePath) {
  const relativePath = relative(root, absolutePath);
  return ignoredSourcePaths.some((ignoredPath) => (
    relativePath === ignoredPath || relativePath.startsWith(`${ignoredPath}${sep}`)
  ));
}

const violations = [];

function inspectPath(absolutePath, scope) {
  const relativePath = relative(root, absolutePath);
  if (/(^|[\\/])base44client(\.|$)/i.test(relativePath)) {
    violations.push(`${scope}: adaptador Base44 removido em ${relativePath}`);
  }
  if (/(^|[\\/])app-params(\.|$)/i.test(relativePath)) {
    violations.push(`${scope}: bootstrap de sessão removido em ${relativePath}`);
  }
}

function inspectFile(absolutePath, scope) {
  let content;
  try {
    content = readFileSync(absolutePath, 'utf8');
  } catch {
    return;
  }

  for (const { label, pattern } of forbiddenPatterns) {
    if (pattern.test(content)) {
      violations.push(`${scope}: ${label} em ${relative(root, absolutePath)}`);
    }
  }
}

for (const sourceRoot of sourceRoots) {
  walk(join(root, sourceRoot), (absolutePath) => {
    if (isIgnored(absolutePath)) return;
    inspectPath(absolutePath, 'runtime');
    inspectFile(absolutePath, 'runtime');
  });
}

for (const rootFile of ['index.html', 'package.json', 'package-lock.json', 'vite.config.js']) {
  const absolutePath = join(root, rootFile);
  if (existsSync(absolutePath)) inspectFile(absolutePath, 'configuration');
}

const distDirectory = join(root, 'dist');
if (existsSync(distDirectory)) {
  walk(distDirectory, (absolutePath) => inspectFile(absolutePath, 'bundle'));
}

if (violations.length > 0) {
  console.error('Verificação de independência falhou:');
  for (const violation of violations) console.error(`- ${violation}`);
  process.exitCode = 1;
} else {
  console.log('Verificação de independência concluída: nenhuma dependência técnica do Base44 encontrada.');
}
