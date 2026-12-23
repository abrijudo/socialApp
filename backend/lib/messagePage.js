const { z } = require('zod');

const options = z.object({
  before: z.iso.datetime({ offset: true }).optional(),
  beforeId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).refine((value) => !value.beforeId || Boolean(value.before), { message: 'El cursor necesita fecha.' });

function parseMessagePage(query) {
  const result = options.safeParse(query);
  return result.success ? result.data : null;
}

function applyMessagePage(query, { before, beforeId, limit }) {
  // IDs are UUIDs and the timestamp is checked before constructing this filter.
  let page = query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1);
  if (!before) return page;
  if (!beforeId) return page.lt('created_at', before); // Older clients.
  page = page.or(`created_at.lt."${before}",and(created_at.eq."${before}",id.lt.${beforeId})`);
  return page;
}

module.exports = { applyMessagePage, parseMessagePage };
