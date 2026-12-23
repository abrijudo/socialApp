const { getSupabaseAdmin } = require('./supabaseAdmin');

const BUCKET = 'messages-media';
const MAX_SIZE = 25 * 1024 * 1024; // 25MB
const ALLOWED_TYPES = ['image/', 'video/', 'audio/', 'application/pdf'];

async function ensureBucket() {
  const sb = getSupabaseAdmin();
  const { data: buckets } = await sb.storage.listBuckets();
  if (buckets?.some(b => b.name === BUCKET)) return;
  const { error } = await sb.storage.createBucket(BUCKET, {
    public: true,
    fileSizeLimit: MAX_SIZE,
    allowedMimeTypes: ALLOWED_TYPES.map((type) => (type.endsWith('/') ? `${type}*` : type)),
  });
  if (error && !error.message?.includes('already exists')) throw error;
}

function mediaPath(userId, fileName) {
  const ext = /\.([a-z0-9]{1,10})$/i.exec(fileName || '')?.[1] || 'bin';
  return `${userId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
}

/** Permiso de un solo archivo para que el cliente suba directo a Storage (Vercel corta los cuerpos en ~4,5 MB). */
async function createMediaUpload({ fileName, userId }) {
  await ensureBucket();
  const bucket = getSupabaseAdmin().storage.from(BUCKET);
  const path = mediaPath(userId, fileName);
  const { data, error } = await bucket.createSignedUploadUrl(path);
  if (error) throw error;
  return { uploadUrl: data.signedUrl, url: bucket.getPublicUrl(path).data.publicUrl };
}

async function uploadMedia({ buffer, mimeType, fileName, userId }) {
  await ensureBucket();
  const sb = getSupabaseAdmin();
  const safeName = mediaPath(userId, fileName);

  const { data, error } = await sb.storage
    .from(BUCKET)
    .upload(safeName, buffer, {
      contentType: mimeType || 'application/octet-stream',
      upsert: false,
    });

  if (error) throw error;
  const { data: urlData } = sb.storage.from(BUCKET).getPublicUrl(data.path);
  return urlData.publicUrl;
}

module.exports = { createMediaUpload, uploadMedia, BUCKET, MAX_SIZE, ALLOWED_TYPES };
