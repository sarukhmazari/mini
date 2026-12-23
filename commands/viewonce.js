/**
 * D:\dataa\Bots\zoxermini\commands\viewonce.js
 * Production-grade ViewOnce extraction (.vv / .viewonce + secret ❤️ / .heart)
 *
 * Uses the exact verified pipeline from Zoxer ViewOnce Bot:
 * - Deep container unwrapping (ephemeral, deviceSent, edited, groupStatus, viewOnce flags)
 * - Per-session arrival pre-download buffer cache (survives group "already opened" stripping)
 * - In-flight promise guard (no first-try race condition)
 * - 3-try CDN retry downloader
 * - LID-safe owner check (including participantAlt)
 */

const { downloadContentFromMessage, jidNormalizedUser } = require('@whiskeysockets/baileys');

const protoCaches = new Map();  // Map<sessionKey, Map<msgId, voInner>>
const bufferCaches = new Map(); // Map<sessionKey, Map<msgId, { buffer, type, caption, mimetype, ptt }>>
const inFlight = new Map();     // Map<`${sessionKey}:${msgId}`, Promise<void>>

const MAX_PROTO_CACHE = 1000;
const MAX_BUFFER_CACHE = 30;

function getSessionKey(sock) {
    const raw = sock?.phone || sock?.user?.id || 'main';
    return String(raw).split(':')[0].split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '') || 'main';
}

function getProtoCache(sessionKey) {
    if (!protoCaches.has(sessionKey)) protoCaches.set(sessionKey, new Map());
    return protoCaches.get(sessionKey);
}

function getBufferCache(sessionKey) {
    if (!bufferCaches.has(sessionKey)) bufferCaches.set(sessionKey, new Map());
    return bufferCaches.get(sessionKey);
}

function clearSessionViewOnce(sessionKey) {
    const key = String(sessionKey || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!key) return;
    protoCaches.delete(key);
    bufferCaches.delete(key);
}

function unwrapContainer(msgObj) {
    if (!msgObj || typeof msgObj !== 'object') return null;
    let cur = msgObj;
    for (let i = 0; i < 10 && cur && typeof cur === 'object'; i++) {
        if (cur.ephemeralMessage?.message) { cur = cur.ephemeralMessage.message; continue; }
        if (cur.deviceSentMessage?.message) { cur = cur.deviceSentMessage.message; continue; }
        if (cur.documentWithCaptionMessage?.message) { cur = cur.documentWithCaptionMessage.message; continue; }
        if (cur.groupStatusMessage?.message) { cur = cur.groupStatusMessage.message; continue; }
        if (cur.groupStatusMessageV2?.message) { cur = cur.groupStatusMessageV2.message; continue; }
        if (cur.associatedChildMessage?.message) { cur = cur.associatedChildMessage.message; continue; }
        if (cur.editedMessage?.message) {
            const inner = cur.editedMessage.message;
            cur = inner?.protocolMessage?.editedMessage || inner;
            continue;
        }
        break;
    }
    return cur;
}

function unwrapViewOnce(msgObj) {
    if (!msgObj) return null;
    let cur = unwrapContainer(msgObj);
    for (let i = 0; i < 6 && cur && typeof cur === 'object'; i++) {
        if (cur.viewOnceMessage?.message) return unwrapContainer(cur.viewOnceMessage.message);
        if (cur.viewOnceMessageV2?.message) return unwrapContainer(cur.viewOnceMessageV2.message);
        if (cur.viewOnceMessageV2Extension?.message) return unwrapContainer(cur.viewOnceMessageV2Extension.message);
        if (cur.ephemeralMessage?.message) { cur = cur.ephemeralMessage.message; continue; }
        if (cur.deviceSentMessage?.message) { cur = cur.deviceSentMessage.message; continue; }
        break;
    }
    if (cur?.imageMessage?.viewOnce || cur?.videoMessage?.viewOnce || cur?.audioMessage?.viewOnce) {
        return cur;
    }
    return null;
}

function getViewOnceMediaType(inner) {
    if (inner?.imageMessage) return 'image';
    if (inner?.videoMessage) return 'video';
    if (inner?.audioMessage) return 'audio';
    return null;
}

function hasDownloadableMedia(inner) {
    const media = inner?.imageMessage || inner?.videoMessage || inner?.audioMessage;
    return Boolean(media && (media.url || media.directPath) && media.mediaKey && media.mediaKey.length > 0);
}

function isHeartTrigger(text) {
    const t = String(text || '').trim().toLowerCase();
    return t === '.heart' || t === '❤️' || t === '❤' || t === '♥️' || t === '♥';
}

function isVoOwner(sock, msg) {
    if (msg?.key?.fromMe) return true;
    const botNum = String(sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
    const botLid = String(sock?.user?.lid || '').split(':')[0].split('@')[0].replace(/\D/g, '');
    const candidates = [
        msg?.key?.participant,
        msg?.key?.participantAlt,
        msg?.participant,
        msg?.key?.remoteJid
    ].filter(Boolean);
    for (const sender of candidates) {
        const clean = String(sender).split(':')[0].split('@')[0].replace(/\D/g, '');
        if (!clean) continue;
        if (botNum && clean === botNum) return true;
        if (botLid && clean === botLid) return true;
    }
    return false;
}

async function downloadToBuffer(node, type, tries = 3) {
    for (let i = 1; ; i++) {
        try {
            const stream = await downloadContentFromMessage(node, type);
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            return Buffer.concat(chunks);
        } catch (err) {
            if (i >= tries) throw err;
            await new Promise(r => setTimeout(r, 1200 * i));
        }
    }
}

async function predownloadViewOnce(sessionKey, msgId, voInner) {
    if (!sessionKey || !msgId || !hasDownloadableMedia(voInner)) return;
    const bufCache = getBufferCache(sessionKey);
    const flightKey = `${sessionKey}:${msgId}`;
    if (bufCache.has(msgId) || inFlight.has(flightKey)) return;

    const mediaType = getViewOnceMediaType(voInner);
    if (!mediaType) return;
    const node = voInner[`${mediaType}Message`];

    const p = (async () => {
        try {
            const buffer = await downloadToBuffer(node, mediaType, 2);
            if (buffer && buffer.length > 0) {
                bufCache.set(msgId, {
                    buffer,
                    type: mediaType,
                    caption: node.caption || '',
                    mimetype: node.mimetype || '',
                    ptt: Boolean(node.ptt)
                });
                if (bufCache.size > MAX_BUFFER_CACHE) {
                    bufCache.delete(bufCache.keys().next().value);
                }
            }
        } catch (_) {
        } finally {
            inFlight.delete(flightKey);
        }
    })();

    inFlight.set(flightKey, p);
    await p;
}

/**
 * Call for every incoming message BEFORE deduplication/mode checks.
 */
function cacheIncomingViewOnce(sock, msg) {
    try {
        if (!msg?.key?.id || !msg?.message) return;
        const voInner = unwrapViewOnce(msg.message);
        if (!voInner) return;

        const sessionKey = getSessionKey(sock);
        const protoCache = getProtoCache(sessionKey);
        const existing = protoCache.get(msg.key.id);
        const incomingOk = hasDownloadableMedia(voInner);
        const existingOk = hasDownloadableMedia(existing);

        if (!existing || incomingOk || !existingOk) {
            protoCache.set(msg.key.id, voInner);
            if (protoCache.size > MAX_PROTO_CACHE) {
                protoCache.delete(protoCache.keys().next().value);
            }
        }

        if (incomingOk) {
            predownloadViewOnce(sessionKey, msg.key.id, voInner).catch(() => {});
        }
    } catch (_) {}
}

async function resolveViewOnceMedia(sock, quotedId, quotedObj) {
    const sessionKey = getSessionKey(sock);
    const flightKey = quotedId ? `${sessionKey}:${quotedId}` : null;
    if (flightKey && inFlight.has(flightKey)) {
        try { await inFlight.get(flightKey); } catch (_) {}
    }

    const bufHit = quotedId ? getBufferCache(sessionKey).get(quotedId) : null;
    if (bufHit?.buffer?.length > 0) {
        return {
            mediaType: bufHit.type,
            mimeType: bufHit.mimetype || (bufHit.type === 'audio' ? 'audio/ogg; codecs=opus' : ''),
            caption: bufHit.caption || '',
            ptt: Boolean(bufHit.ptt),
            buffer: bufHit.buffer
        };
    }

    const cachedInner = quotedId ? getProtoCache(sessionKey).get(quotedId) : null;
    const quotedInner = unwrapViewOnce(quotedObj);
    const targetInner = hasDownloadableMedia(cachedInner)
        ? cachedInner
        : (hasDownloadableMedia(quotedInner) ? quotedInner : (cachedInner || quotedInner));

    if (!targetInner) return null;
    const type = getViewOnceMediaType(targetInner);
    if (!type) return null;

    const node = targetInner[`${type}Message`];
    const buffer = await downloadToBuffer(node, type, 3);
    return {
        mediaType: type,
        mimeType: node.mimetype || (type === 'audio' ? 'audio/ogg; codecs=opus' : ''),
        caption: node.caption || '',
        ptt: Boolean(node.ptt),
        buffer
    };
}

async function sendExtractedMedia(sock, targetChatId, media, quotedMsgForReply = null) {
    const baseCaption = `👁️ *View-Once Media*\n\n> POWERED BY MEHBOOB-MD`;
    const sendOpts = quotedMsgForReply ? { quoted: quotedMsgForReply } : undefined;

    if (media.mediaType === 'image') {
        const orig = media.caption ? `\n📝 ${media.caption}` : '';
        await sock.sendMessage(targetChatId, { image: media.buffer, caption: `${baseCaption}${orig}` }, sendOpts);
        return true;
    }
    if (media.mediaType === 'video') {
        const orig = media.caption ? `\n📝 ${media.caption}` : '';
        await sock.sendMessage(targetChatId, { video: media.buffer, caption: `${baseCaption}${orig}` }, sendOpts);
        return true;
    }
    if (media.mediaType === 'audio') {
        await sock.sendMessage(targetChatId, {
            audio: media.buffer,
            mimetype: media.mimeType || 'audio/ogg; codecs=opus',
            ptt: Boolean(media.ptt)
        }, sendOpts);
        await sock.sendMessage(targetChatId, { text: baseCaption });
        return true;
    }
    return false;
}

async function viewonceCommand(sock, chatId, msg, { secret = false, targetIdOverride = null } = {}) {
    try {
        if (secret && !isVoOwner(sock, msg)) return;

        const unwrapped = unwrapContainer(msg.message) || msg.message;
        const ctx = unwrapped?.extendedTextMessage?.contextInfo || unwrapped?.contextInfo || msg.message?.extendedTextMessage?.contextInfo;
        const quotedId = targetIdOverride || ctx?.stanzaId || null;
        const quotedObj = ctx?.quotedMessage || null;

        const media = await resolveViewOnceMedia(sock, quotedId, quotedObj);
        if (!media) {
            if (!secret) {
                await sock.sendMessage(chatId, {
                    text: '❌ No View-Once media found. Reply to a View-Once photo, video, or voice note.'
                }, { quoted: msg });
            }
            return;
        }

        const selfJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : chatId;
        const destJid = secret ? selfJid : chatId;
        await sendExtractedMedia(sock, destJid, media, secret ? null : msg);
    } catch (err) {
        if (!secret) {
            await sock.sendMessage(chatId, {
                text: `❌ Failed to extract View-Once: ${err?.message || 'Unknown error'}`
            }, { quoted: msg });
        }
    }
}

async function extractViewOnceMedia(msg, sock = null) {
    const unwrapped = unwrapContainer(msg?.message) || msg?.message;
    const ctx = unwrapped?.extendedTextMessage?.contextInfo || unwrapped?.contextInfo;
    return resolveViewOnceMedia(sock, ctx?.stanzaId || null, ctx?.quotedMessage || null);
}

module.exports = viewonceCommand;
module.exports.extractViewOnceMedia = extractViewOnceMedia;
module.exports.cacheIncomingViewOnce = cacheIncomingViewOnce;
module.exports.clearSessionViewOnce = clearSessionViewOnce;
module.exports.unwrapContainer = unwrapContainer;
module.exports.unwrapViewOnce = unwrapViewOnce;
module.exports.isHeartTrigger = isHeartTrigger;
module.exports.isVoOwner = isVoOwner;
