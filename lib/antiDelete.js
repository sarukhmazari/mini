const fs = require('fs');
const path = require('path');
const { downloadMediaMessage, jidNormalizedUser } = require('@whiskeysockets/baileys');

const configPath = path.join(__dirname, '../data/antidelete.json');
const msgStore = new Map(); // `${sessionKey}:${id}` -> msg object
const MAX_STORE_SIZE = 1500;

function getSessionKey(sock) {
    const raw = sock?.phone || sock?.user?.id || 'main';
    return String(raw).split(':')[0].split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '') || 'main';
}

function readAllConfig() {
    try {
        if (!fs.existsSync(configPath)) return { sessions: {} };
        const data = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        if (data && typeof data === 'object') {
            if (!data.sessions || typeof data.sessions !== 'object') {
                // Migrate legacy { enabled: true } safely to dmEnabled only
                return {
                    sessions: data.enabled ? { main: { enabled: true, dmEnabled: true, groups: {} } } : {}
                };
            }
            return data;
        }
    } catch (_) {}
    return { sessions: {} };
}

function writeAllConfig(data) {
    const dir = path.dirname(configPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${configPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, configPath);
}

function normalizeSession(raw) {
    if (!raw || typeof raw !== 'object') {
        return { enabled: false, dmEnabled: false, groups: {} };
    }
    const groups = (raw.groups && typeof raw.groups === 'object' && !Array.isArray(raw.groups))
        ? { ...raw.groups }
        : {};
    const dmEnabled = typeof raw.dmEnabled === 'boolean'
        ? raw.dmEnabled
        : Boolean(raw.enabled && Object.keys(groups).length === 0);
    return {
        enabled: Boolean(dmEnabled || Object.values(groups).some(Boolean)),
        dmEnabled: Boolean(dmEnabled),
        groups
    };
}

function getAntiDeleteConfig(sock) {
    const key = getSessionKey(sock);
    const all = readAllConfig();
    return normalizeSession(all.sessions?.[key]);
}

function setAntiDeleteDmState(sock, enabled) {
    const key = getSessionKey(sock);
    const all = readAllConfig();
    const cur = normalizeSession(all.sessions?.[key]);
    const next = normalizeSession({ ...cur, dmEnabled: Boolean(enabled) });
    if (!all.sessions) all.sessions = {};
    all.sessions[key] = { ...next, updatedAt: Date.now() };
    writeAllConfig(all);
    return next;
}

function setAntiDeleteGroupState(sock, groupJid, enabled) {
    const key = getSessionKey(sock);
    const all = readAllConfig();
    const cur = normalizeSession(all.sessions?.[key]);
    const nextGroups = { ...(cur.groups || {}) };
    if (enabled) nextGroups[groupJid] = true;
    else delete nextGroups[groupJid];
    const next = normalizeSession({ ...cur, groups: nextGroups });
    if (!all.sessions) all.sessions = {};
    all.sessions[key] = { ...next, updatedAt: Date.now() };
    writeAllConfig(all);
    return next;
}

function isAntiDeleteEnabledForChat(sock, chatJid) {
    if (!chatJid) return false;
    const cfg = getAntiDeleteConfig(sock);
    if (typeof chatJid === 'string' && chatJid.endsWith('@g.us')) {
        return Boolean(cfg.groups && cfg.groups[chatJid] === true);
    }
    return Boolean(cfg.dmEnabled);
}

// Backwards-compatible helpers
function getAntiDeleteState(sock = null) {
    return getAntiDeleteConfig(sock).enabled;
}
function setAntiDeleteState(enabled, sock = null) {
    return setAntiDeleteDmState(sock, enabled);
}

function unwrapMessageObj(m) {
    let cur = m?.message || m;
    for (let i = 0; i < 8 && cur && typeof cur === 'object'; i++) {
        if (cur.ephemeralMessage?.message) { cur = cur.ephemeralMessage.message; continue; }
        if (cur.viewOnceMessage?.message) { cur = cur.viewOnceMessage.message; continue; }
        if (cur.viewOnceMessageV2?.message) { cur = cur.viewOnceMessageV2.message; continue; }
        if (cur.documentWithCaptionMessage?.message) { cur = cur.documentWithCaptionMessage.message; continue; }
        if (cur.deviceSentMessage?.message) { cur = cur.deviceSentMessage.message; continue; }
        break;
    }
    return cur;
}

function storeMessage(msg, sock = null) {
    try {
        if (!msg?.key?.id || !msg?.key?.remoteJid || !msg.message) return;
        const remoteJid = msg.key.remoteJid;
        if (!isAntiDeleteEnabledForChat(sock, remoteJid)) return;

        const unwrapped = unwrapMessageObj(msg);
        if (unwrapped?.protocolMessage) return;

        const sessionKey = getSessionKey(sock);
        msgStore.set(`${sessionKey}:${msg.key.id}`, msg);

        if (msgStore.size > MAX_STORE_SIZE) {
            const firstKey = msgStore.keys().next().value;
            msgStore.delete(firstKey);
        }
    } catch (_) {}
}

async function handleMessageRevoke(sock, m) {
    const msg = m?.messages?.[0];
    if (!msg?.message) return;

    const unwrapped = unwrapMessageObj(msg);
    const protocolMsg = msg.message?.protocolMessage || unwrapped?.protocolMessage;
    if (!protocolMsg || (protocolMsg.type !== undefined && protocolMsg.type !== 0 && protocolMsg.type !== 'REVOKE')) return;

    const deletedId = protocolMsg.key?.id;
    if (!deletedId) return;

    const sessionKey = getSessionKey(sock);
    const storeKey = `${sessionKey}:${deletedId}`;
    const originalMsg = msgStore.get(storeKey);
    if (!originalMsg) return;

    const chatId = originalMsg.key.remoteJid;
    if (!isAntiDeleteEnabledForChat(sock, chatId)) return;

    const senderId = originalMsg.key.participant || originalMsg.key.participantAlt || chatId;
    const isGroup = chatId.endsWith('@g.us');
    const senderNum = String(senderId).split('@')[0].split(':')[0];

    const origBody = unwrapMessageObj(originalMsg) || {};
    const textContent = (
        origBody.conversation ||
        origBody.extendedTextMessage?.text ||
        origBody.imageMessage?.caption ||
        origBody.videoMessage?.caption ||
        origBody.documentMessage?.caption ||
        ''
    );

    const timeStr = new Date().toLocaleTimeString('en-US', { timeZone: 'Asia/Karachi' });
    const targetJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : null;
    if (!targetJid) return;

    let chatLabel = isGroup ? 'Group Chat' : 'Private DM';
    if (isGroup) {
        try {
            const meta = await sock.groupMetadata(chatId).catch(() => null);
            if (meta?.subject) chatLabel = meta.subject;
        } catch (_) {}
    }

    const header =
        `╭─ *🗑️ 𝗔𝗡𝗧𝗜𝗗𝗘𝗟𝗘𝗧𝗘 𝗥𝗘𝗣𝗢𝗥𝗧*\n` +
        `┃  ◈ *From:* @${senderNum}\n` +
        `┃  ◈ *Chat:* ${chatLabel}\n` +
        `┃  ◈ *Time:* ${timeStr}\n` +
        `╰───────────────`;

    const isMedia = origBody.imageMessage || origBody.videoMessage || origBody.audioMessage || origBody.stickerMessage || origBody.documentMessage;

    if (isMedia) {
        try {
            const buffer = await downloadMediaMessage(originalMsg, 'buffer', {});
            const caption = `${header}\n\n💬 *Caption:* ${textContent || 'None'}`;
            const mentions = senderId.includes('@') ? [senderId] : [];

            if (origBody.imageMessage) {
                await sock.sendMessage(targetJid, { image: buffer, caption, mentions });
            } else if (origBody.videoMessage) {
                await sock.sendMessage(targetJid, { video: buffer, gifPlayback: Boolean(origBody.videoMessage.gifPlayback), caption, mentions });
            } else if (origBody.audioMessage) {
                await sock.sendMessage(targetJid, { text: caption, mentions });
                await sock.sendMessage(targetJid, { audio: buffer, mimetype: origBody.audioMessage.mimetype || 'audio/ogg; codecs=opus', ptt: Boolean(origBody.audioMessage.ptt) });
            } else if (origBody.stickerMessage) {
                await sock.sendMessage(targetJid, { text: caption, mentions });
                await sock.sendMessage(targetJid, { sticker: buffer });
            } else if (origBody.documentMessage) {
                await sock.sendMessage(targetJid, { document: buffer, mimetype: origBody.documentMessage.mimetype || 'application/octet-stream', fileName: origBody.documentMessage.fileName || 'document', caption });
            }
        } catch (err) {
            await sock.sendMessage(targetJid, {
                text: `${header}\n\n💬 *Text:* ${textContent || '[Failed to download deleted media]'}\n⚠️ ${err.message}`,
                mentions: senderId.includes('@') ? [senderId] : []
            });
        }
    } else {
        await sock.sendMessage(targetJid, {
            text: `${header}\n\n💬 *Deleted Message:* ${textContent || '[No text]'}`,
            mentions: senderId.includes('@') ? [senderId] : []
        });
    }

    msgStore.delete(storeKey);
}

module.exports = {
    getAntiDeleteConfig,
    getAntiDeleteState,
    setAntiDeleteState,
    setAntiDeleteDmState,
    setAntiDeleteGroupState,
    isAntiDeleteEnabledForChat,
    storeMessage,
    handleMessageRevoke
};
