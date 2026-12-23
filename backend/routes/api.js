const express = require('express');
const { randomBytes } = require('node:crypto');
const { z } = require('zod');
const { requireAuth } = require('../middleware/auth');
const { getLiveKitToken } = require('./token');
const { getSupabaseAdmin } = require('../services/supabaseAdmin');
const { createMediaUpload, uploadMedia, MAX_SIZE, ALLOWED_TYPES } = require('../services/storageService');
const { ensureProfile, getBootstrapPayload } = require('../services/bootstrapService');
const { listParticipantsByVoiceChannels } = require('../services/voicePresenceService');
const { buildProfileMap, enrichItems, attachParentMessages, listDmChannelSummaries, MINIMAL_PROFILE_FIELDS } = require('../lib/apiHelpers');
const { fetchLinkPreview } = require('../services/linkPreviewService');
const { logPreviewWarn } = require('../lib/previewLogger');

const { applyMessagePage, parseMessagePage } = require('../lib/messagePage');
const { applyVoiceModeration, canModerateTarget, createVoiceModerationClient } = require('../services/voiceModeration');

const router = express.Router();

/** Rutas públicas (sin auth) */
router.get('/health', (_req, res) => {
  res.json({ ok: true, at: new Date().toISOString() });
});

router.get('/config', (_req, res) => {
  res.json({
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
  });
});

/**
 * Comprueba si un username está libre en profiles (minúsculas, mismo criterio que ensureProfile).
 * Público, sin auth — usado antes de signInAnonymously en el cliente.
 */
router.get('/auth/username-available', async (req, res) => {
  try {
    const raw = String(req.query.username ?? '').trim();
    const cleaned = raw.replace(/\s+/g, '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 20);
    if (cleaned.length < 2) {
      return res.status(400).json({ error: 'El nombre debe tener al menos 2 caracteres válidos.', available: false });
    }
    const key = cleaned.toLowerCase();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.from('profiles').select('user_id').eq('username', key).maybeSingle();
    if (error) throw error;
    return res.json({ available: !data });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'No se pudo comprobar el nombre.', available: false });
  }
});

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  username: z.string().optional(),
});

/** El registro legado no tiene verificación ni una interfaz de recuperación. */
router.post('/register', (req, res) => {
  if (!registerSchema.safeParse(req.body).success) {
    return res.status(400).json({ error: 'Solicitud de registro no válida.' });
  }
  return res.status(410).json({ error: 'El registro por correo no está disponible. Entra como invitado.' });
});

/** Middleware de auth para el resto de rutas */
router.use(requireAuth);

const idSchema = z.string().min(2).max(80);
const channelTypeSchema = z.enum(['text', 'voice']);
const roleSchema = z.enum(['owner', 'admin', 'mod', 'member']);
const actionSchema = z.enum(['send_message', 'join_voice', 'use_webcam', 'share_screen', 'manage_channel', 'moderate_voice']);

class ClientError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

function handleError(res, err) {
  const message = err?.message || 'Error interno';
  if (err instanceof ClientError) {
    return res.status(err.statusCode).json({ error: message });
  }
  if (err instanceof z.ZodError) {
    const field = err.issues[0]?.path.join('.');
    return res.status(400).json({ error: field ? `Datos no válidos: revisa «${field}».` : 'Datos no válidos.' });
  }
  // JSON mal formado, o un identificador que Postgres no puede leer (22P02).
  if (err instanceof SyntaxError || err?.code === '22P02') {
    return res.status(400).json({ error: 'Datos no válidos.' });
  }
  if (err?.code === 'PGRST116') {
    return res.status(404).json({ error: 'Recurso no encontrado.' });
  }
  const isClientError =
    message.includes('No autorizado') ||
    message.includes('Solo el') ||
    message.includes('no encontrad') ||
    message.includes('Mensaje vacío') ||
    message.includes('no puedes') ||
    message.includes('Se requiere') ||
    message.includes('al menos') ||
    message.includes('agotada') ||
    message.includes('expirada') ||
    message.includes('no permitido') ||
    message.includes('demasiado grande') ||
    message.includes('No tienes acceso');
  return res.status(isClientError ? 400 : 500).json({ error: message });
}

/** GET /api/preview?url= — Open Graph vía proxy (evita CORS en el cliente). Requiere sesión. */
router.get('/preview', async (req, res) => {
  try {
    const raw = String(req.query.url ?? '').trim();
    if (raw.length > 2048) {
      return res.status(400).json({ ok: false, error: 'URL demasiado larga.' });
    }
    const result = await fetchLinkPreview(raw);
    return res.json(result);
  } catch (err) {
    logPreviewWarn('error en GET /api/preview', err);
    return res.status(500).json({ ok: false, error: 'No se pudo obtener la vista previa.' });
  }
});

const FRIEND_PROFILE_FIELDS = 'user_id, display_name, username, avatar_url, status, bio, updated_at';

/**
 * @param {import('@supabase/supabase-js').SupabaseClient} sb
 * @param {string} userId
 */
async function getFriendsPayload(sb, userId) {
  const { data: rows, error } = await sb
    .from('friendships')
    .select('id, sender_id, receiver_id, status, created_at, updated_at')
    .or(`sender_id.eq.${userId},receiver_id.eq.${userId}`);
  if (error) throw error;
  const list = rows || [];
  const otherIds = list.map((r) => (r.sender_id === userId ? r.receiver_id : r.sender_id));
  const profileMap = await buildProfileMap(sb, otherIds, FRIEND_PROFILE_FIELDS);
  const friends = [];
  const pendingIncoming = [];
  const pendingOutgoing = [];
  for (const r of list) {
    const other = r.sender_id === userId ? r.receiver_id : r.sender_id;
    const user = profileMap[other] || { user_id: other, username: 'unknown', display_name: '', avatar_url: null, status: 'offline', bio: '', updated_at: null, last_login: null };
    const item = { friendshipId: r.id, user, createdAt: r.created_at, status: r.status };
    if (r.status === 'accepted') {
      friends.push({ ...item, since: r.updated_at || r.created_at });
    } else if (r.status === 'pending') {
      if (r.receiver_id === userId) {
        pendingIncoming.push(item);
      } else {
        pendingOutgoing.push(item);
      }
    }
  }
  return { friends, pendingIncoming, pendingOutgoing };
}

/** GET /api/friends */
router.get('/friends', async (req, res) => {
  try {
    const sb = getSupabaseAdmin();
    const payload = await getFriendsPayload(sb, req.userId);
    return res.json(payload);
  } catch (err) {
    return handleError(res, err);
  }
});

/** POST /api/friends/request  body: { targetUsername?, targetUserId? } */
router.post('/friends/request', async (req, res) => {
  // safeParse: Express 4 no captura excepciones de handlers async y tumbarían el proceso.
  const parsed = z
    .object({
      targetUsername: z.string().min(1).max(32).optional(),
      targetUserId: z.string().min(2).max(80).optional(),
    })
    .safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Solicitud de amistad no válida.' });
  const body = parsed.data;
  const rawUser = (body.targetUserId && body.targetUserId.trim()) || '';
  const rawName = (body.targetUsername && body.targetUsername.trim()) || '';
  if (!rawUser && !rawName) {
    return res.status(400).json({ error: 'Indica targetUserId o targetUsername.' });
  }
  try {
    const sb = getSupabaseAdmin();
    let targetId = rawUser;
    if (!targetId && rawName) {
      const key = String(rawName)
        .toLowerCase()
        .replace(/\s+/g, '')
        .replace(/[^a-z0-9._-]/g, '')
        .slice(0, 20);
      if (key.length < 2) {
        return res.status(400).json({ error: 'El nombre de usuario no es válido (mínimo 2 caracteres).' });
      }
      const { data: p, error: pe } = await sb.from('profiles').select('user_id').eq('username', key).maybeSingle();
      if (pe) throw pe;
      if (!p?.user_id) {
        return res.status(404).json({ error: 'No existe un usuario con ese nombre.' });
      }
      targetId = p.user_id;
    }
    if (!targetId || targetId === req.userId) {
      throw new ClientError('No puedes enviarte una solicitud a ti mismo.');
    }
    const { data: otherProfile } = await sb.from('profiles').select('user_id').eq('user_id', targetId).maybeSingle();
    if (!otherProfile) {
      const fallbackUsername = `user_${String(targetId).slice(0, 8)}`;
      await ensureProfile({ userId: targetId, username: fallbackUsername });
    }
    const { data: a } = await sb
      .from('friendships')
      .select('id, sender_id, receiver_id, status')
      .eq('sender_id', req.userId)
      .eq('receiver_id', targetId)
      .maybeSingle();
    const { data: b } = await sb
      .from('friendships')
      .select('id, sender_id, receiver_id, status')
      .eq('sender_id', targetId)
      .eq('receiver_id', req.userId)
      .maybeSingle();
    const existing = a || b;
    if (existing) {
      if (existing.status === 'accepted') {
        throw new ClientError('Ya sois amigos.');
      }
      if (existing.sender_id === targetId) {
        throw new ClientError('Ese usuario ya te ha enviado una solicitud. Revísala en recibidas.');
      }
      throw new ClientError('Ya has enviado una solicitud a ese usuario.');
    }
    const { data: ins, error: insErr } = await sb
      .from('friendships')
      .insert({ sender_id: req.userId, receiver_id: targetId, status: 'pending' })
      .select('id, sender_id, receiver_id, status, created_at')
      .single();
    if (insErr) {
      if (String(insErr.message || insErr).includes('unique') || insErr.code === '23505') {
        return res.status(400).json({ error: 'Ya existe una relación o solicitud con ese usuario.' });
      }
      throw insErr;
    }
    return res.json({ ok: true, friendship: ins });
  } catch (err) {
    return handleError(res, err);
  }
});

/** PATCH /api/friends/respond  body: { friendshipId, action: 'accept' | 'decline' } */
router.patch('/friends/respond', async (req, res) => {
  const parsed = z
    .object({
      friendshipId: z.string().uuid(),
      action: z.enum(['accept', 'decline']),
    })
    .safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Respuesta a la solicitud no válida.' });
  const body = parsed.data;
  try {
    const sb = getSupabaseAdmin();
    const { data: row, error: fErr } = await sb
      .from('friendships')
      .select('id, sender_id, receiver_id, status')
      .eq('id', body.friendshipId)
      .maybeSingle();
    if (fErr) throw fErr;
    if (!row) {
      throw new ClientError('Solicitud no encontrada.');
    }
    if (row.sender_id !== req.userId && row.receiver_id !== req.userId) {
      throw new ClientError('No tienes permiso para modificar esta solicitud.', 403);
    }
    if (row.status !== 'pending') {
      throw new ClientError('Esta solicitud ya no está pendiente.');
    }
    if (body.action === 'decline') {
      const { error: delErr } = await sb.from('friendships').delete().eq('id', body.friendshipId);
      if (delErr) throw delErr;
      return res.json({ ok: true, declined: true });
    }
    if (row.receiver_id !== req.userId) {
      throw new ClientError('Solo el destinatario puede aceptar la solicitud.');
    }
    const { error: upErr } = await sb
      .from('friendships')
      .update({ status: 'accepted' })
      .eq('id', body.friendshipId)
      .eq('status', 'pending');
    if (upErr) throw upErr;
    return res.json({ ok: true, accepted: true });
  } catch (err) {
    return handleError(res, err);
  }
});

/** Debe ser miembro del servidor (cualquier rol). */
async function requireMember(serverId, userId) {
  return getUserRole(serverId, userId);
}

/** Solo el propietario: crear canales y cambiar nombre del servidor. */
async function requireOwner(serverId, userId) {
  const role = await getUserRole(serverId, userId);
  if (role !== 'owner') {
    throw new Error('Solo el propietario del servidor puede hacer esto.');
  }
  return role;
}

async function getUserRole(serverId, userId) {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('server_members')
    .select('role')
    .eq('server_id', serverId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ClientError('No eres miembro de este servidor.', 403);
  return data.role;
}

async function getChannelServer(channelId) {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('channels')
    .select('id, server_id')
    .eq('id', channelId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ClientError('Canal no encontrado.', 404);
  return data.server_id;
}

async function requireMemberByChannel(channelId, userId) {
  const serverId = await getChannelServer(channelId);
  const role = await getUserRole(serverId, userId);
  return { serverId, role };
}

async function requireAdminOrOwner(serverId, userId) {
  const role = await getUserRole(serverId, userId);
  if (role !== 'owner' && role !== 'admin') {
    throw new ClientError('Se requiere rol de administrador o propietario.', 403);
  }
  return role;
}

function defaultPermission(role, action) {
  // Modo servidor de amigos: permisos completos por defecto para todos.
  if (role && action) return true;
  return true;
}

function permissionColumn(action) {
  return {
    send_message: 'can_send_message',
    join_voice: 'can_join_voice',
    use_webcam: 'can_use_webcam',
    share_screen: 'can_share_screen',
    manage_channel: 'can_manage_channel',
    moderate_voice: 'can_moderate_voice',
  }[action];
}

async function canPerform({ serverId, channelId, userId, action }) {
  const sb = getSupabaseAdmin();
  const role = await getUserRole(serverId, userId);
  const base = defaultPermission(role, action);

  if (!channelId) return { allowed: base, role, source: 'role-default' };

  const { data, error } = await sb
    .from('channel_permissions')
    .select('*')
    .eq('channel_id', channelId)
    .eq('role', role)
    .maybeSingle();
  if (error) throw error;

  if (!data) return { allowed: base, role, source: 'role-default' };
  const column = permissionColumn(action);
  const override = data[column];
  if (override === null || override === undefined) return { allowed: base, role, source: 'role-default' };
  return { allowed: Boolean(override), role, source: 'channel-override' };
}

router.post('/presence/offline', async (req, res) => {
  try {
    const raw = typeof req.body === 'object' ? req.body : {};
    const body = z.object({
      userId: idSchema,
      username: z.string().min(2).max(20),
    }).parse({
      userId: raw.userId || req.query?.userId,
      username: raw.username || req.query?.username,
    });
    if (body.userId !== req.userId) throw new Error('No autorizado.');

    await ensureProfile({ userId: body.userId, username: body.username });
    const sb = getSupabaseAdmin();
    const { error } = await sb
      .from('profiles')
      .update({
        status: 'offline',
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', body.userId);
    if (error) throw error;
    return res.json({ ok: true });
  } catch (err) {
    return handleError(res, err);
  }
});

router.get('/token', async (req, res) => {
  try {
    await getLiveKitToken(req, res);
  } catch (err) {
    return handleError(res, err);
  }
});

/** Quién está en cada canal de voz (LiveKit), sin unirse a la sala. Miembro del servidor. */
router.get('/servers/:serverId/voice-participants', async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const serverId = z.string().uuid().parse(req.params.serverId);
    await getUserRole(serverId, req.userId);
    const sb = getSupabaseAdmin();
    const { data: channels, error } = await sb
      .from('channels')
      .select('id')
      .eq('server_id', serverId)
      .eq('type', 'voice')
      .eq('is_archived', false);
    if (error) throw error;
    const ids = (channels || []).map((c) => c.id).filter(Boolean);
    const snapshot = await listParticipantsByVoiceChannels(serverId, ids);
    const identities = [...new Set(Object.values(snapshot.byChannel).flat().map((p) => p.identity))];
    const currentMembers = new Set();
    for (let offset = 0; offset < identities.length; offset += 100) {
      const { data: members, error: membersError } = await sb
        .from('server_members')
        .select('user_id')
        .eq('server_id', serverId)
        .in('user_id', identities.slice(offset, offset + 100));
      if (membersError) throw membersError;
      for (const member of members || []) currentMembers.add(member.user_id);
    }
    const byChannel = Object.fromEntries(Object.entries(snapshot.byChannel).map(
      ([id, participants]) => [id, participants.filter((p) => currentMembers.has(p.identity))],
    ));
    return res.json({ byChannel, unavailableChannelIds: snapshot.unavailableChannelIds });
  } catch (err) {
    return handleError(res, err);
  }
});

/** Autoriza una subida directa del cliente a Storage; el archivo no pasa por esta API. */
router.post('/upload/sign', async (req, res) => {
  try {
    const parsed = z.object({
      mimeType: z.string().min(1).max(200),
      fileName: z.string().max(255).optional(),
      size: z.number().int().positive(),
    }).safeParse(req.body || {});
    if (!parsed.success) throw new ClientError('Solicitud de subida no válida.');
    const { mimeType, fileName, size } = parsed.data;
    if (!ALLOWED_TYPES.some((type) => mimeType.startsWith(type))) throw new ClientError('Tipo de archivo no permitido.');
    if (size > MAX_SIZE) throw new ClientError('Archivo demasiado grande.', 413);
    return res.json(await createMediaUpload({ fileName, userId: req.userId }));
  } catch (err) {
    return handleError(res, err);
  }
});

/** Subida antigua a través de la API: la siguen usando las apps de escritorio ya instaladas. */
/** Base64 ocupa 4/3 del archivo: margen para MAX_SIZE más el resto del JSON. Se lee tras requireAuth. */
const uploadJson = express.json({ limit: Math.ceil(MAX_SIZE / 3) * 4 + 64 * 1024 });

router.post('/upload', uploadJson, async (req, res) => {
  try {
    const raw = typeof req.body === 'object' ? req.body : {};
    const { data: base64, mimeType, fileName } = z.object({
      data: z.string().min(1),
      mimeType: z.string().optional(),
      fileName: z.string().optional(),
    }).parse(raw);

    const match = base64.match(/^data:([^;]+);base64,(.+)$/);
    const mime = mimeType || (match ? match[1] : 'application/octet-stream');
    const b64 = match ? match[2] : base64;

    if (!ALLOWED_TYPES.some(t => mime.startsWith(t))) {
      throw new Error('Tipo de archivo no permitido.');
    }
    const buffer = Buffer.from(b64, 'base64');
    if (buffer.length > MAX_SIZE) throw new Error('Archivo demasiado grande.');

    const url = await uploadMedia({
      buffer,
      mimeType: mime,
      fileName: fileName || 'file',
      userId: req.userId,
    });
    return res.json({ url });
  } catch (err) {
    return handleError(res, err);
  }
});

router.get('/bootstrap', async (req, res) => {
  try {
    const userId = req.userId;
    const username = z.string().min(2).max(20).parse(String(req.query.username || ''));
    const requestedServerId = z.string().uuid().optional().parse(req.query.serverId);
    const preferredServerId = z.string().uuid().optional().parse(req.query.preferredServerId);
    if (requestedServerId) await requireMember(requestedServerId, userId);
    const payload = await getBootstrapPayload({ userId, username, requestedServerId, preferredServerId });
    return res.json(payload);
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/profiles/upsert', async (req, res) => {
  try {
    const rawBody = typeof req.body === 'string' ? req.body : null;
    const parsedBody = rawBody ? JSON.parse(rawBody) : req.body;
    const body = z.object({
      username: z.string().min(2).max(20),
      displayName: z.string().min(2).max(30).optional(),
      avatarUrl: z.string().url().optional().or(z.literal('')),
      bio: z.string().max(180).optional(),
      status: z.enum(['online', 'idle', 'dnd', 'offline']).optional(),
    }).parse(parsedBody);

    const userId = req.userId;
    await ensureProfile({ userId, username: body.username });
    const sb = getSupabaseAdmin();
    const now = new Date().toISOString();
    const { data, error } = await sb
      .from('profiles')
      .update({
        username: body.username.toLowerCase(),
        display_name: body.displayName || body.username,
        avatar_url: body.avatarUrl || null,
        bio: body.bio || '',
        status: body.status || 'online',
        updated_at: now,
        last_login: now,
      })
      .eq('user_id', userId)
      .select('*')
      .single();

    if (error) throw error;
    return res.json(data);
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/servers/:serverId/invitations', async (req, res) => {
  try {
    const { serverId } = z.object({ serverId: idSchema }).parse(req.params);
    const body = z.object({
      expiresInHours: z.number().min(1).max(168).optional().default(24),
      maxUses: z.number().int().min(1).max(100).optional().default(5),
    }).parse(req.body || {});

    const sb = getSupabaseAdmin();
    await requireMember(serverId, req.userId);

    const expiresAt = new Date(Date.now() + body.expiresInHours * 3600 * 1000).toISOString();
    const code = randomBytes(10).toString('hex').toUpperCase();

    const { data, error } = await sb.from('invitations').insert({
      server_id: serverId,
      code,
      created_by: req.userId,
      expires_at: expiresAt,
      max_uses: body.maxUses,
    }).select('id, code, expires_at, max_uses').single();

    if (error) throw error;
    return res.json({ ...data, url: `${req.protocol}://${req.get('host')}/join/${data.code}` });
  } catch (err) {
    return handleError(res, err);
  }
});

router.get('/invitations/:code', async (req, res) => {
  try {
    const { code } = z.object({ code: z.string().min(1).max(20) }).parse(req.params);
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.from('invitations')
      .select('id, server_id, code, expires_at, max_uses, uses_count')
      .eq('code', code.toUpperCase()).maybeSingle();
    if (error) throw error;
    if (!data) throw new ClientError('Invitación no encontrada.', 404);

    const { data: member, error: memberError } = await sb.from('server_members')
      .select('user_id').eq('server_id', data.server_id).eq('user_id', req.userId).maybeSingle();
    if (memberError) throw memberError;
    if (!member && new Date(data.expires_at) <= new Date()) {
      throw new ClientError('Invitación expirada.', 410);
    }
    if (!member && data.max_uses != null && data.uses_count >= data.max_uses) {
      throw new ClientError('Invitación agotada.', 410);
    }

    const { data: server, error: srvErr } = await sb.from('servers').select('id, name').eq('id', data.server_id).single();
    if (srvErr) throw srvErr;
    return res.json({ server, code: data.code, alreadyMember: !!member });
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/invitations/:code/join', async (req, res) => {
  try {
    const { code } = z.object({ code: z.string().min(1).max(20) }).parse(req.params);
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.rpc('redeem_invitation', {
      p_code: code.toUpperCase(),
      p_user_id: req.userId,
    }).single();
    // Stay closed if the migration has not been installed. Do not retry
    // using non-atomic writes or grant membership through another route.
    if (error?.code === 'PGRST202' || error?.code === '42883') {
      return res.status(503).json({ error: 'Las invitaciones no están disponibles todavía.' });
    }
    if (error) throw error;
    if (data?.outcome === 'not_found') throw new ClientError('Invitación no encontrada.', 404);
    if (data?.outcome === 'expired') throw new ClientError('Invitación expirada.', 410);
    if (data?.outcome === 'exhausted') throw new ClientError('Invitación agotada.', 410);
    if (data?.outcome !== 'ok' || !data.joined_server_id) throw new Error('Respuesta inesperada al aceptar la invitación.');
    return res.json({ ok: true, serverId: data.joined_server_id });
  } catch (err) {
    return handleError(res, err);
  }
});


router.post('/servers', async (req, res) => {
  try {
    const { name } = z.object({ name: z.string().trim().min(2).max(40) }).parse(req.body || {});
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.rpc('create_friend_server', {
      p_owner_id: req.userId,
      p_name: name,
    }).single();
    if (error?.code === 'PGRST202' || error?.code === '42883') {
      return res.status(503).json({ error: 'Todavía no se pueden crear servidores.' });
    }
    if (error) throw error;
    if (data?.outcome === 'invalid_name') throw new ClientError('El nombre debe tener entre 2 y 40 caracteres.', 400);
    if (data?.outcome === 'profile_required') throw new ClientError('Completa tu perfil antes de crear un servidor.', 409);
    if (data?.outcome === 'server_limit') throw new ClientError('Ya has creado el máximo de cinco servidores.', 409);
    if (data?.outcome !== 'ok' || !data.new_server_id) throw new Error('Respuesta inesperada al crear el servidor.');
    return res.status(201).json({ serverId: data.new_server_id });
  } catch (err) {
    return handleError(res, err);
  }
});

router.patch('/servers/:serverId', async (req, res) => {
  try {
    const params = z.object({ serverId: idSchema }).parse(req.params);
    const body = z.object({ name: z.string().min(2).max(40) }).parse(req.body);
    await requireOwner(params.serverId, req.userId);
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('servers')
      .update({ name: body.name })
      .eq('id', params.serverId)
      .select('*')
      .single();

    if (error) throw error;
    return res.json(data);
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/channels', async (req, res) => {
  try {
    const body = z.object({
      serverId: idSchema,
      type: channelTypeSchema,
      name: z.string().min(2).max(40),
    }).parse(req.body);
    const sb = getSupabaseAdmin();
    await requireOwner(body.serverId, req.userId);

    const { count, error: countError } = await sb
      .from('channels')
      .select('id', { count: 'exact', head: true })
      .eq('server_id', body.serverId);
    if (countError) throw countError;

    const { data, error } = await sb
      .from('channels')
      .insert({
        server_id: body.serverId,
        type: body.type,
        name: body.name,
        position: (count || 0) + 1,
        created_by: req.userId,
      })
      .select('*')
      .single();

    if (error) throw error;
    return res.json(data);
  } catch (err) {
    return handleError(res, err);
  }
});

router.patch('/channels/:channelId', async (req, res) => {
  try {
    const params = z.object({ channelId: idSchema }).parse(req.params);
    const body = z.object({
      name: z.string().min(2).max(40).optional(),
      isArchived: z.boolean().optional(),
    }).parse(req.body);
    const serverId = await getChannelServer(params.channelId);
    await requireAdminOrOwner(serverId, req.userId);
    const sb = getSupabaseAdmin();
    const patch = {};
    if (body.name !== undefined) patch.name = body.name;
    if (body.isArchived !== undefined) patch.is_archived = body.isArchived;

    const { data, error } = await sb
      .from('channels')
      .update(patch)
      .eq('id', params.channelId)
      .select('*')
      .single();

    if (error) throw error;
    return res.json(data);
  } catch (err) {
    return handleError(res, err);
  }
});

router.get('/servers/:serverId/members', async (req, res) => {
  try {
    const params = z.object({ serverId: idSchema }).parse(req.params);
    await requireMember(params.serverId, req.userId);
    const sb = getSupabaseAdmin();
    const { data: members, error } = await sb
      .from('server_members')
      .select('server_id, user_id, role, joined_at')
      .eq('server_id', params.serverId)
      .order('joined_at', { ascending: true });
    if (error) throw error;

    const ids = (members || []).map(m => m.user_id);
    const profileMap = await buildProfileMap(sb, ids);
    return res.json(enrichItems(members || [], profileMap, 'user_id', 'profile'));
  } catch (err) {
    return handleError(res, err);
  }
});

router.patch('/servers/:serverId/members/:memberUserId/role', async (req, res) => {
  try {
    const params = z.object({ serverId: idSchema, memberUserId: idSchema }).parse(req.params);
    const body = z.object({ role: roleSchema }).parse(req.body);
    const requesterRole = await requireAdminOrOwner(params.serverId, req.userId);

    const sb = getSupabaseAdmin();
    const { data: target, error: targetErr } = await sb
      .from('server_members')
      .select('role')
      .eq('server_id', params.serverId)
      .eq('user_id', params.memberUserId)
      .maybeSingle();
    if (targetErr || !target) throw new ClientError('Miembro no encontrado.', 404);

    if (body.role === 'owner' && requesterRole !== 'owner') {
      throw new ClientError('Solo el propietario puede asignar el rol owner.', 403);
    }
    if (target.role === 'owner' && requesterRole !== 'owner') {
      throw new ClientError('Solo el propietario puede cambiar el rol del propietario.', 403);
    }
    if (requesterRole === 'admin' && (target.role === 'admin' || target.role === 'owner')) {
      throw new ClientError('Un admin no puede cambiar el rol de otro admin o del propietario.', 403);
    }

    const { data, error } = await sb
      .from('server_members')
      .update({ role: body.role })
      .eq('server_id', params.serverId)
      .eq('user_id', params.memberUserId)
      .select('server_id, user_id, role, joined_at')
      .single();
    if (error) throw error;
    return res.json(data);
  } catch (err) {
    return handleError(res, err);
  }
});

router.get('/permissions/check', async (req, res) => {
  try {
    const q = z.object({
      serverId: idSchema,
      channelId: idSchema.optional(),
      action: actionSchema,
    }).parse(req.query);
    const result = await canPerform({
      serverId: q.serverId,
      channelId: q.channelId,
      userId: req.userId,
      action: q.action,
    });
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/channels/:channelId/voice/moderate', async (req, res) => {
  try {
    const params = z.object({ channelId: z.uuid() }).safeParse(req.params);
    const body = z.object({ userId: z.uuid(), action: z.enum(['mute', 'remove']) }).safeParse(req.body);
    if (!params.success || !body.success) throw new ClientError('Acción de voz no válida.', 400);
    const { channelId } = params.data;
    const { userId: targetId, action } = body.data;
    if (targetId === req.userId) throw new ClientError('No puedes moderar tu propia conexión.', 400);

    const sb = getSupabaseAdmin();
    const { data: channel, error } = await sb.from('channels').select('id, server_id')
      .eq('id', channelId).eq('type', 'voice').eq('is_archived', false).maybeSingle();
    if (error) throw error;
    if (!channel) throw new ClientError('Canal de voz no encontrado.', 404);
    const permission = await canPerform({ serverId: channel.server_id, channelId, userId: req.userId, action: 'moderate_voice' });
    if (!permission.allowed || !canModerateTarget(permission.role, 'member')) {
      throw new ClientError('No tienes permiso para moderar este canal.', 403);
    }
    const targetRole = await getUserRole(channel.server_id, targetId);
    if (!canModerateTarget(permission.role, targetRole)) {
      throw new ClientError('No puedes moderar a alguien con ese rol.', 403);
    }

    const client = createVoiceModerationClient();
    if (!client) throw new ClientError('El servicio de voz no está disponible.', 503);
    const applied = await applyVoiceModeration(client, { room: `${channel.server_id}:${channel.id}`, userId: targetId, action }).catch((failure) => {
      if (failure?.status === 404 || failure?.code === 'not_found') return false;
      throw new ClientError('No se pudo completar la acción de voz. Inténtalo de nuevo.', 503);
    });
    if (!applied) throw new ClientError('La persona ya no está en este canal.', 404);
    return res.json({ ok: true });
  } catch (error) {
    return handleError(res, error);
  }
});

router.get('/channels/:channelId/permissions', async (req, res) => {
  try {
    const params = z.object({ channelId: idSchema }).parse(req.params);
    await requireMemberByChannel(params.channelId, req.userId);
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('channel_permissions')
      .select('*')
      .eq('channel_id', params.channelId)
      .order('role', { ascending: false });
    if (error) throw error;
    return res.json(data || []);
  } catch (err) {
    return handleError(res, err);
  }
});

router.patch('/channels/:channelId/permissions', async (req, res) => {
  try {
    const params = z.object({ channelId: idSchema }).parse(req.params);
    const body = z.object({
      role: roleSchema,
      canSendMessage: z.boolean().nullable().optional(),
      canJoinVoice: z.boolean().nullable().optional(),
      canUseWebcam: z.boolean().nullable().optional(),
      canShareScreen: z.boolean().nullable().optional(),
      canManageChannel: z.boolean().nullable().optional(),
      canModerateVoice: z.boolean().nullable().optional(),
    }).parse(req.body);

    const serverId = await getChannelServer(params.channelId);
    await requireAdminOrOwner(serverId, req.userId);

    const patch = {
      channel_id: params.channelId,
      role: body.role,
      updated_at: new Date().toISOString(),
    };
    if (body.canSendMessage !== undefined) patch.can_send_message = body.canSendMessage;
    if (body.canJoinVoice !== undefined) patch.can_join_voice = body.canJoinVoice;
    if (body.canUseWebcam !== undefined) patch.can_use_webcam = body.canUseWebcam;
    if (body.canShareScreen !== undefined) patch.can_share_screen = body.canShareScreen;
    if (body.canManageChannel !== undefined) patch.can_manage_channel = body.canManageChannel;
    if (body.canModerateVoice !== undefined) patch.can_moderate_voice = body.canModerateVoice;

    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('channel_permissions')
      .upsert(patch, { onConflict: 'channel_id,role' })
      .select('*')
      .single();
    if (error) throw error;
    return res.json(data);
  } catch (err) {
    return handleError(res, err);
  }
});

router.get('/messages/search', async (req, res) => {
  try {
    const q = z.object({
      channelId: idSchema,
      q: z.string().min(1).max(100),
    }).parse(req.query);
    await requireMemberByChannel(q.channelId, req.userId);
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('messages')
      .select('id, channel_id, author_id, body, created_at, edited_at, message_type')
      .eq('channel_id', q.channelId)
      .ilike('body', `%${q.q.replace(/%/g, '\\%')}%`)
      .order('created_at', { ascending: true })
      .limit(50);
    if (error) throw error;
    const authorIds = [...new Set((data || []).map(m => m.author_id))];
    const profilesMap = await buildProfileMap(sb, authorIds, MINIMAL_PROFILE_FIELDS);
    return res.json(enrichItems(data || [], profilesMap));
  } catch (err) {
    return handleError(res, err);
  }
});

router.get('/messages/:channelId', async (req, res) => {
  try {
    const params = z.object({ channelId: idSchema }).parse(req.params);
    await requireMemberByChannel(params.channelId, req.userId);
    const page = parseMessagePage(req.query);
    if (!page) throw new ClientError('Cursor o límite de mensajes no válido.');
    const sb = getSupabaseAdmin();
    const parentId = req.query.parentMessageId;
    let q = sb
      .from('messages')
      .select('id, channel_id, author_id, body, created_at, edited_at, message_type, media_data, media_mime, media_name, media_duration_ms, parent_message_id')
      .eq('channel_id', params.channelId);
    if (parentId) q = q.eq('parent_message_id', parentId);
    const { data: raw, error } = await applyMessagePage(q, page);
    if (error) throw error;
    const data = (raw || []).slice(0, page.limit).filter(m => m && m.id).reverse();

    const authorIds = [...new Set((data || []).map(m => m.author_id))];
    const profilesMap = await buildProfileMap(sb, authorIds);

    const msgIds = (data || []).map(m => m.id);
    let reactionsMap = {};
    let replyCountMap = {};
    if (msgIds.length) {
      const [reactionsRes, repliesRes] = await Promise.allSettled([
        sb.from('message_reactions').select('message_id, user_id, emoji').in('message_id', msgIds),
        sb.from('messages').select('parent_message_id').in('parent_message_id', msgIds),
      ]);
      const reactionsData = reactionsRes.status === 'fulfilled' && reactionsRes.value?.data ? reactionsRes.value.data : [];
      const repliesData = repliesRes.status === 'fulfilled' && repliesRes.value?.data ? repliesRes.value.data : [];
      reactionsData.forEach(r => {
        if (!reactionsMap[r.message_id]) reactionsMap[r.message_id] = [];
        reactionsMap[r.message_id].push({ userId: r.user_id, emoji: r.emoji });
      });
      repliesData.forEach(r => {
        if (r?.parent_message_id) replyCountMap[r.parent_message_id] = (replyCountMap[r.parent_message_id] || 0) + 1;
      });
    }
    const enriched = (data || []).map(m => ({
      ...m,
      profiles: profilesMap[m.author_id] || null,
      reactions: reactionsMap[m.id] || [],
      replyCount: replyCountMap[m.id] || 0,
    }));
    const withParents = await attachParentMessages(
      sb,
      enriched,
      {
        table: 'messages',
        channelKey: 'channel_id',
        channelId: params.channelId,
        parentSelect:
          'id, channel_id, author_id, body, created_at, edited_at, message_type, media_data, media_mime, media_name, media_duration_ms, parent_message_id',
      },
    );
    return res.json({ messages: withParents, hasMore: (raw || []).length > page.limit });
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/messages', async (req, res) => {
  try {
    const body = z.object({
      channelId: idSchema,
      parentMessageId: z.string().uuid().optional(),
      text: z.string().max(1000).optional().default(''),
      messageType: z.enum(['text', 'image', 'video', 'audio', 'file']).optional().default('text'),
      mediaUrl: z.string().url().optional(),
      mediaData: z.string().optional(),
      mediaMime: z.string().optional(),
      mediaName: z.string().optional(),
      mediaDurationMs: z.number().int().nonnegative().optional(),
    }).parse(req.body);

    const serverId = await getChannelServer(body.channelId);
    const permission = await canPerform({ serverId, channelId: body.channelId, userId: req.userId, action: 'send_message' });
    if (!permission.allowed) throw new ClientError('No tienes permiso para escribir en este canal.', 403);

    if (body.parentMessageId) {
      const sbCheck = getSupabaseAdmin();
      const { data: pRow, error: pErr } = await sbCheck
        .from('messages')
        .select('id, channel_id')
        .eq('id', body.parentMessageId)
        .maybeSingle();
      if (pErr) throw pErr;
      if (!pRow || pRow.channel_id !== body.channelId) {
        return res.status(400).json({ error: 'Mensaje citado no válido.' });
      }
    }

    const text = (body.text || '').trim();
    const mediaSource = body.mediaUrl || body.mediaData;
    const hasMedia = Boolean(mediaSource);
    if (!text && !hasMedia) throw new ClientError('Mensaje vacío.');
    if (body.messageType !== 'text' && !hasMedia) throw new ClientError('Falta contenido multimedia.');
    if (body.mediaData && body.mediaData.length > 14_000_000) throw new ClientError('Media demasiado grande.', 413);

    const sb = getSupabaseAdmin();
    const fallbackBody = body.messageType === 'image'
      ? '[imagen]'
      : body.messageType === 'video'
        ? '[video]'
        : body.messageType === 'audio'
          ? '[audio]'
          : body.messageType === 'file'
            ? '[archivo]'
            : '';
    const { data, error } = await sb
      .from('messages')
      .insert({
        channel_id: body.channelId,
        author_id: req.userId,
        parent_message_id: body.parentMessageId || null,
        body: text || fallbackBody,
        message_type: body.messageType,
        media_data: body.mediaUrl || body.mediaData || null,
        media_mime: body.mediaMime || null,
        media_name: body.mediaName || null,
        media_duration_ms: body.mediaDurationMs ?? null,
      })
      .select('id, channel_id, author_id, body, created_at, message_type, media_data, media_mime, media_name, media_duration_ms, parent_message_id')
      .single();
    if (error) throw error;
    const [withParent] = await attachParentMessages(
      sb,
      [data],
      {
        table: 'messages',
        channelKey: 'channel_id',
        channelId: body.channelId,
        parentSelect:
          'id, channel_id, author_id, body, created_at, edited_at, message_type, media_data, media_mime, media_name, media_duration_ms, parent_message_id',
      },
    );
    return res.json(withParent);
  } catch (err) {
    return handleError(res, err);
  }
});

router.patch('/messages/:messageId', async (req, res) => {
  try {
    const params = z.object({ messageId: z.string().uuid() }).parse(req.params);
    const rawBody = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const body = z.object({ text: z.string().min(1).max(1000) }).parse(rawBody);

    const sb = getSupabaseAdmin();
    const { data: msg, error: fetchErr } = await sb
      .from('messages')
      .select('id, channel_id, author_id, message_type')
      .eq('id', params.messageId)
      .single();
    if (fetchErr || !msg) throw new Error('Mensaje no encontrado.');
    if (msg.author_id !== req.userId) throw new Error('Solo el autor puede editar.');

    const { data, error } = await sb
      .from('messages')
      .update({ body: body.text.trim(), edited_at: new Date().toISOString() })
      .eq('id', params.messageId)
      .eq('author_id', req.userId)
      .select('id, body, edited_at')
      .single();
    if (error) throw error;
    return res.json(data);
  } catch (err) {
    return handleError(res, err);
  }
});

router.delete('/messages/:messageId', async (req, res) => {
  try {
    const params = z.object({ messageId: z.string().uuid() }).parse(req.params);

    const sb = getSupabaseAdmin();
    const { data: msg, error: fetchErr } = await sb
      .from('messages')
      .select('id, author_id')
      .eq('id', params.messageId)
      .single();
    if (fetchErr || !msg) throw new Error('Mensaje no encontrado.');
    if (msg.author_id !== req.userId) throw new Error('Solo el autor puede borrar.');

    const { error } = await sb.from('messages').delete().eq('id', params.messageId);
    if (error) throw error;
    return res.json({ ok: true });
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/messages/:messageId/reactions', async (req, res) => {
  try {
    const { messageId } = z.object({ messageId: z.string().uuid() }).parse(req.params);
    const body = z.object({ emoji: z.string().min(1).max(10) }).parse(req.body || {});

    const sb = getSupabaseAdmin();
    const { data: message, error: messageErr } = await sb.from('messages').select('channel_id').eq('id', messageId).maybeSingle();
    if (messageErr) throw messageErr;
    if (!message) throw new ClientError('Mensaje no encontrado.', 404);
    await requireMemberByChannel(message.channel_id, req.userId);
    const { data: existing, error: existErr } = await sb.from('message_reactions').select('user_id').eq('message_id', messageId).eq('user_id', req.userId).eq('emoji', body.emoji).maybeSingle();
    if (existErr) throw existErr;
    if (existing) {
      const { error: delErr } = await sb.from('message_reactions').delete().eq('message_id', messageId).eq('user_id', req.userId).eq('emoji', body.emoji);
      if (delErr) throw delErr;
      return res.json({ action: 'removed' });
    }
    const { error: upsertErr } = await sb.from('message_reactions').upsert({ message_id: messageId, user_id: req.userId, emoji: body.emoji }, { onConflict: 'message_id,user_id,emoji' });
    if (upsertErr) throw upsertErr;
    return res.json({ action: 'added' });
  } catch (err) {
    return handleError(res, err);
  }
});

router.get('/dm', async (req, res) => {
  try {
    const sb = getSupabaseAdmin();
    const list = await listDmChannelSummaries(sb, req.userId);
    return res.json(list);
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/dm', async (req, res) => {
  try {
    let otherUserId = req.body?.otherUserId ?? req.query?.otherUserId;
    if (typeof otherUserId !== 'string') {
      if (typeof req.body === 'string') {
        try {
          const parsed = JSON.parse(req.body);
          otherUserId = parsed?.otherUserId;
        } catch (_) {}
      }
      if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
        otherUserId = req.body.otherUserId ?? otherUserId;
      }
    }
    otherUserId = typeof otherUserId === 'string' ? otherUserId.trim() : '';
    if (!otherUserId || otherUserId.length < 2 || otherUserId.length > 80) {
      return res.status(400).json({ error: 'Se requiere otherUserId (ID del usuario). Comprueba que el perfil tenga un ID válido.' });
    }
    if (otherUserId === req.userId) throw new Error('No puedes enviarte DM a ti mismo.');
    const sb = getSupabaseAdmin();
    const { data: otherProfile } = await sb.from('profiles').select('user_id').eq('user_id', otherUserId).maybeSingle();
    if (!otherProfile) {
      const fallbackUsername = `user_${String(otherUserId).slice(0, 8)}`;
      await ensureProfile({ userId: otherUserId, username: fallbackUsername });
    }
    const { data: existing } = await sb.from('dm_participants').select('dm_channel_id').eq('user_id', req.userId);
    const myDmIds = (existing || []).map(d => d.dm_channel_id);
    if (myDmIds.length) {
      const { data: match } = await sb.from('dm_participants').select('dm_channel_id').eq('user_id', otherUserId).in('dm_channel_id', myDmIds).limit(1).maybeSingle();
      if (match) return res.json({ id: match.dm_channel_id });
    }
    const { data: created, error: createErr } = await sb.from('dm_channels').insert({}).select('id').single();
    if (createErr) throw createErr;
    const { error: insertErr } = await sb.from('dm_participants').insert([{ dm_channel_id: created.id, user_id: req.userId }, { dm_channel_id: created.id, user_id: otherUserId }]);
    if (insertErr) throw insertErr;
    return res.json({ id: created.id });
  } catch (err) {
    return handleError(res, err);
  }
});

router.get('/dm/:dmChannelId/messages', async (req, res) => {
  try {
    const { dmChannelId } = z.object({ dmChannelId: idSchema }).parse(req.params);
    const sb = getSupabaseAdmin();
    const { data: member } = await sb.from('dm_participants').select('user_id').eq('dm_channel_id', dmChannelId).eq('user_id', req.userId).single();
    if (!member) throw new Error('No tienes acceso a este DM.');
    const page = parseMessagePage(req.query);
    if (!page) throw new ClientError('Cursor o límite de mensajes no válido.');
    const q = sb
      .from('dm_messages')
      .select('id, dm_channel_id, author_id, body, created_at, edited_at, message_type, media_data, media_mime, media_name, parent_message_id')
      .eq('dm_channel_id', dmChannelId);
    const { data: raw, error } = await applyMessagePage(q, page);
    if (error) throw error;
    const data = (raw || []).slice(0, page.limit).filter(Boolean).reverse();
    const authorIds = [...new Set((data || []).map(m => m.author_id))];
    const profilesMap = await buildProfileMap(sb, authorIds, MINIMAL_PROFILE_FIELDS);
    const items = enrichItems(data || [], profilesMap);
    const withParents = await attachParentMessages(
      sb,
      items,
      {
        table: 'dm_messages',
        channelKey: 'dm_channel_id',
        channelId: dmChannelId,
        parentSelect:
          'id, dm_channel_id, author_id, body, created_at, edited_at, message_type, media_data, media_mime, media_name, parent_message_id',
      },
    );
    return res.json({ messages: withParents, hasMore: (raw || []).length > page.limit });
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/dm/:dmChannelId/messages', async (req, res) => {
  try {
    const { dmChannelId } = z.object({ dmChannelId: idSchema }).parse(req.params);
    const body = z.object({
      text: z.string().max(1000).optional().default(''),
      messageType: z.enum(['text', 'image', 'file', 'video', 'audio']).optional(),
      mediaUrl: z.string().url().optional(),
      mediaData: z.string().optional(),
      mediaMime: z.string().optional(),
      mediaName: z.string().optional(),
      parentMessageId: z.string().uuid().optional(),
    }).parse(req.body || {});
    const sb = getSupabaseAdmin();
    const { data: member } = await sb.from('dm_participants').select('user_id').eq('dm_channel_id', dmChannelId).eq('user_id', req.userId).single();
    if (!member) throw new Error('No tienes acceso a este DM.');
    const text = (body.text || '').trim();
    const hasMedia = Boolean(body.mediaUrl || body.mediaData);
    if (!text && !hasMedia) throw new Error('Mensaje vacío.');
    const mime = body.mediaMime || '';
    const resolvedType = hasMedia
      ? (body.messageType
          || (mime.startsWith('image/') ? 'image' : 'file'))
      : (body.messageType && body.messageType !== 'text' ? body.messageType : 'text');
    const fallbackBody =
      resolvedType === 'image' ? '[imagen]'
      : resolvedType === 'file' ? '[archivo]'
        : resolvedType === 'video' ? '[video]'
          : resolvedType === 'audio' ? '[audio]' : null;
    if (body.parentMessageId) {
      const { data: pRow, error: pErr } = await sb
        .from('dm_messages')
        .select('id, dm_channel_id')
        .eq('id', body.parentMessageId)
        .maybeSingle();
      if (pErr) throw pErr;
      if (!pRow || pRow.dm_channel_id !== dmChannelId) {
        return res.status(400).json({ error: 'Mensaje citado no válido.' });
      }
    }
    const { data, error } = await sb.from('dm_messages').insert({
      dm_channel_id: dmChannelId,
      author_id: req.userId,
      body: text || fallbackBody || '',
      message_type: hasMedia ? resolvedType : 'text',
      media_data: body.mediaUrl || body.mediaData || null,
      media_mime: body.mediaMime || null,
      media_name: body.mediaName || null,
      parent_message_id: body.parentMessageId || null,
    }).select('id, dm_channel_id, author_id, body, created_at, message_type, media_data, media_mime, media_name, edited_at, parent_message_id').single();
    if (error) throw error;
    const [withParent] = await attachParentMessages(
      sb,
      [data],
      {
        table: 'dm_messages',
        channelKey: 'dm_channel_id',
        channelId: dmChannelId,
        parentSelect:
          'id, dm_channel_id, author_id, body, created_at, edited_at, message_type, media_data, media_mime, media_name, parent_message_id',
      },
    );
    return res.json(withParent);
  } catch (err) {
    return handleError(res, err);
  }
});

// --- Edición y borrado de mensajes directos ---
// Los endpoints `/api/messages/:id` operan sobre la tabla `messages` (canales
// de servidor). Los DM viven en `dm_messages`, así que necesitan endpoints
// propios; sin ellos, cualquier intento de editar/borrar un DM respondía 500
// con "Mensaje no encontrado".
router.patch('/dm-messages/:messageId', async (req, res) => {
  try {
    const params = z.object({ messageId: z.string().uuid() }).parse(req.params);
    const rawBody = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const body = z.object({ text: z.string().min(1).max(1000) }).parse(rawBody);

    const sb = getSupabaseAdmin();
    const { data: msg, error: fetchErr } = await sb
      .from('dm_messages')
      .select('id, dm_channel_id, author_id')
      .eq('id', params.messageId)
      .single();
    if (fetchErr || !msg) throw new Error('Mensaje no encontrado.');
    if (msg.author_id !== req.userId) throw new Error('Solo el autor puede editar.');

    // Verificamos que el usuario sigue siendo participante del DM.
    const { data: part } = await sb
      .from('dm_participants')
      .select('user_id')
      .eq('dm_channel_id', msg.dm_channel_id)
      .eq('user_id', req.userId)
      .maybeSingle();
    if (!part) throw new Error('No tienes acceso a este DM.');

    const { data, error } = await sb
      .from('dm_messages')
      .update({ body: body.text.trim(), edited_at: new Date().toISOString() })
      .eq('id', params.messageId)
      .eq('author_id', req.userId)
      .select('id, body, edited_at')
      .single();
    if (error) throw error;
    return res.json(data);
  } catch (err) {
    return handleError(res, err);
  }
});

router.delete('/dm-messages/:messageId', async (req, res) => {
  try {
    const params = z.object({ messageId: z.string().uuid() }).parse(req.params);

    const sb = getSupabaseAdmin();
    const { data: msg, error: fetchErr } = await sb
      .from('dm_messages')
      .select('id, dm_channel_id, author_id')
      .eq('id', params.messageId)
      .single();
    if (fetchErr || !msg) throw new Error('Mensaje no encontrado.');
    if (msg.author_id !== req.userId) throw new Error('Solo el autor puede borrar.');

    const { data: part } = await sb
      .from('dm_participants')
      .select('user_id')
      .eq('dm_channel_id', msg.dm_channel_id)
      .eq('user_id', req.userId)
      .maybeSingle();
    if (!part) throw new Error('No tienes acceso a este DM.');

    const { error } = await sb.from('dm_messages').delete().eq('id', params.messageId);
    if (error) throw error;
    return res.json({ ok: true });
  } catch (err) {
    return handleError(res, err);
  }
});

router.get('/messages/:channelId/thread/:parentId', async (req, res) => {
  try {
    const { channelId, parentId } = z.object({ channelId: idSchema, parentId: z.string().uuid() }).parse(req.params);
    await requireMemberByChannel(channelId, req.userId);
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.from('messages').select('id, channel_id, author_id, body, created_at, edited_at, message_type, media_data, media_name, media_duration_ms, parent_message_id').eq('channel_id', channelId).eq('parent_message_id', parentId).order('created_at', { ascending: true });
    if (error) throw error;
    const authorIds = [...new Set((data || []).map(m => m.author_id))];
    const profilesMap = await buildProfileMap(sb, authorIds, MINIMAL_PROFILE_FIELDS);
    return res.json(enrichItems(data || [], profilesMap));
  } catch (err) {
    return handleError(res, err);
  }
});

module.exports = router;
