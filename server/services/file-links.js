const FILE_PATH_PATTERN = /^\/api\/files\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/;

// Only same-origin paths produced by the independent file API are accepted.
// Absolute URLs (including external hosts) are never treated as local files.
export function fileIdFromUrl(value) {
  if (typeof value !== 'string') return null;
  const match = FILE_PATH_PATTERN.exec(value.trim());
  return match ? match[1] : null;
}

export function collectFileIds(urls) {
  const ids = new Set();
  for (const url of Array.isArray(urls) ? urls : []) {
    const id = fileIdFromUrl(url);
    if (id) ids.add(id);
  }
  return [...ids];
}

// Links freshly uploaded files to the entity that references them. Files that are
// already linked are left untouched, so an attachment reference can never take
// over a file owned by another entity.
export async function linkFilesToEntity(database, { entityType, entityId, urls }) {
  if (!entityType || !entityId) return 0;
  const ids = collectFileIds(urls);
  if (!ids.length) return 0;
  const result = await database.query(
    `UPDATE files
        SET entity_type = $1,
            entity_id = $2
      WHERE id = ANY($3::text[])
        AND entity_type IS NULL`,
    [entityType, entityId, ids],
  );
  return result.rowCount || 0;
}

// Same rule as linkFilesToEntity, applied to a batch of entities in a single
// statement. Used by bulk imports, where one statement per record would turn a
// thousand-row import into two thousand round trips.
export async function linkFilesToEntities(database, { entityType, links }) {
  if (!entityType || !Array.isArray(links) || !links.length) return 0;
  const entityIds = [];
  const fileIds = [];
  for (const link of links) {
    if (!link?.entityId) continue;
    for (const id of collectFileIds(link.urls)) {
      entityIds.push(link.entityId);
      fileIds.push(id);
    }
  }
  if (!fileIds.length) return 0;
  const result = await database.query(
    `UPDATE files
        SET entity_type = $1,
            entity_id = links.entity_id
      FROM unnest($2::text[], $3::text[]) AS links(entity_id, file_id)
      WHERE files.id = links.file_id
        AND files.entity_type IS NULL`,
    [entityType, entityIds, fileIds],
  );
  return result.rowCount || 0;
}

export function entityFileUrls(entityName, payload) {
  if (!payload || typeof payload !== 'object') return [];
  if (entityName === 'Task' && Array.isArray(payload.attachments)) {
    return payload.attachments.map((attachment) => attachment?.url).filter(Boolean);
  }
  if (entityName === 'User' && typeof payload.photo_url === 'string') {
    return [payload.photo_url];
  }
  return [];
}

export function removedEntityFileUrls(entityName, current, patch) {
  if (!Object.hasOwn(patch || {}, 'attachments') && !Object.hasOwn(patch || {}, 'photo_url')) return [];
  const currentUrls = new Set(entityFileUrls(entityName, current));
  const nextUrls = new Set(entityFileUrls(entityName, patch));
  return [...currentUrls].filter((url) => !nextUrls.has(url));
}
