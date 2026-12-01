import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..');
const sourcePath = path.resolve(root, process.argv[2] || 'data/backup-sprintflow-2026-11-17.json');
const destinationRoot = path.resolve(root, process.argv[3] || 'data/legacy-files');
const backup = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
const data = backup.data || {};

const sources = new Map();
for (const task of data.tasks || []) {
  for (const attachment of task.attachments || []) {
    if (attachment?.url?.startsWith('http')) {
      sources.set(attachment.url, {
        sourceUrl: attachment.url,
        originalName: attachment.name || '',
        taskId: task.id,
        taskTitle: task.title || '',
        kind: 'task_attachment',
      });
    }
  }
}
for (const user of data.users || []) {
  if (user.photo_url?.startsWith('http')) {
    sources.set(user.photo_url, {
      sourceUrl: user.photo_url,
      originalName: 'foto-perfil',
      userId: user.id,
      userName: user.full_name || user.email || '',
      kind: 'profile_photo',
    });
  }
}

function safeFileName(value) {
  const name = path.basename(String(value || 'arquivo')).replace(/[^a-zA-Z0-9._-]+/g, '_');
  return name.replace(/^\.+/, '').slice(0, 120) || 'arquivo';
}

function extensionFor(sourceUrl, contentType) {
  try {
    const extension = path.extname(new URL(sourceUrl).pathname);
    if (extension) return extension.toLowerCase();
  } catch {
    // The URL is already required to be HTTP(S), but preserve a safe fallback.
  }
  const mimeExtensions = {
    'application/pdf': '.pdf',
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'text/csv': '.csv',
  };
  return mimeExtensions[String(contentType || '').split(';')[0].trim()] || '';
}

function validateSignature(bytes, contentType, extension) {
  const normalizedType = String(contentType || '').split(';')[0].trim().toLowerCase();
  const startsWith = (...signature) => signature.every((byte, index) => bytes[index] === byte);

  if (normalizedType === 'application/pdf' || extension === '.pdf') {
    if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('assinatura PDF inválida');
  } else if (normalizedType === 'image/png' || extension === '.png') {
    if (!startsWith(0x89, 0x50, 0x4e, 0x47)) throw new Error('assinatura PNG inválida');
  } else if (normalizedType === 'image/jpeg' || extension === '.jpg' || extension === '.jpeg') {
    if (!startsWith(0xff, 0xd8, 0xff)) throw new Error('assinatura JPEG inválida');
  } else if (['.docx', '.xlsm', '.zip'].includes(extension)) {
    if (!startsWith(0x50, 0x4b, 0x03, 0x04)) throw new Error('assinatura de container ZIP inválida');
  } else if (normalizedType === 'text/csv' || extension === '.csv') {
    if (bytes.includes(0)) throw new Error('arquivo CSV contém bytes nulos');
  }
}

fs.mkdirSync(destinationRoot, { recursive: true });
const manifest = [];
const failures = [];

for (const source of sources.values()) {
  try {
    const response = await fetch(source.sourceUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    if (/^text\/html\b/i.test(contentType)) {
      throw new Error(`resposta HTML inesperada (${contentType})`);
    }

    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0) throw new Error('arquivo vazio');
    if (bytes.length > 100 * 1024 * 1024) throw new Error('arquivo excede 100 MiB');

    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const extension = extensionFor(source.sourceUrl, contentType);
    validateSignature(bytes, contentType, extension);
    const originalBase = safeFileName(source.originalName);
    const fileName = `${sha256.slice(0, 12)}-${originalBase.replace(/\.[^.]*$/, '')}${extension || path.extname(originalBase)}`;
    const absolutePath = path.join(destinationRoot, fileName);
    const relativePath = path.relative(root, absolutePath).replaceAll('\\', '/');

    if (fs.existsSync(absolutePath)) {
      const existing = fs.readFileSync(absolutePath);
      const existingHash = createHash('sha256').update(existing).digest('hex');
      if (existingHash !== sha256) {
        throw new Error(`conflito de hash com arquivo local ${relativePath}`);
      }
    } else {
      fs.writeFileSync(absolutePath, bytes);
    }

    manifest.push({
      ...source,
      file_path: relativePath,
      bytes: bytes.length,
      mime_type: contentType,
      sha256,
    });
  } catch (error) {
    failures.push({ ...source, error: error.message });
  }
}

const report = {
  generated_at: new Date().toISOString(),
  source_backup: path.relative(root, sourcePath).replaceAll('\\', '/'),
  expected_files: sources.size,
  migrated_files: manifest.length,
  failed_files: failures.length,
  files: manifest.sort((a, b) => a.sourceUrl.localeCompare(b.sourceUrl)),
  failures,
};
const manifestPath = path.join(destinationRoot, 'manifest.json');
fs.writeFileSync(manifestPath, `${JSON.stringify(report, null, 2)}\n`);

console.log(JSON.stringify({
  ...report,
  manifest: path.relative(root, manifestPath).replaceAll('\\', '/'),
}, null, 2));
if (failures.length) process.exitCode = 1;
