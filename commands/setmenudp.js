/**
 * D:\dataa\Bots\zoxermini\commands\setmenudp.js
 * Per-Session Custom Menu DP Command (.setmenudp / .setdp)
 *
 * Reply to any image (or send image with caption .setmenudp) to save
 * a custom menu DP strictly for this session.
 * Use `.setmenudp reset` or `.setdpdefault` to restore the default zoxer.jpg.
 */

const fs = require('fs');
const path = require('path');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { isSessionOwner } = require('../lib/modeManager');

const MENU_DP_DIR = path.join(__dirname, '../data/menu_dp');

function getSessionKey(sock) {
    const raw = sock?.phone || sock?.user?.id || 'main';
    return String(raw).split(':')[0].split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '') || 'main';
}

function getCustomMenuDpPath(sock) {
    const key = getSessionKey(sock);
    return path.join(MENU_DP_DIR, `${key}.jpg`);
}

function hasCustomMenuDp(sock) {
    try {
        const p = getCustomMenuDpPath(sock);
        return fs.existsSync(p) && fs.statSync(p).size > 500;
    } catch (_) {
        return false;
    }
}

function unwrapForImage(message) {
    const direct = message?.message;
    if (!direct) return null;
    if (direct.imageMessage) return direct.imageMessage;
    if (direct.ephemeralMessage?.message?.imageMessage) return direct.ephemeralMessage.message.imageMessage;
    if (direct.viewOnceMessageV2?.message?.imageMessage) return direct.viewOnceMessageV2.message.imageMessage;
    if (direct.viewOnceMessage?.message?.imageMessage) return direct.viewOnceMessage.message.imageMessage;

    const quoted =
        direct.extendedTextMessage?.contextInfo?.quotedMessage ||
        direct.ephemeralMessage?.message?.extendedTextMessage?.contextInfo?.quotedMessage ||
        direct.imageMessage?.contextInfo?.quotedMessage ||
        null;
    if (!quoted) return null;
    if (quoted.imageMessage) return quoted.imageMessage;
    if (quoted.ephemeralMessage?.message?.imageMessage) return quoted.ephemeralMessage.message.imageMessage;
    if (quoted.viewOnceMessageV2?.message?.imageMessage) return quoted.viewOnceMessageV2.message.imageMessage;
    if (quoted.viewOnceMessage?.message?.imageMessage) return quoted.viewOnceMessage.message.imageMessage;
    return null;
}

async function setMenuDpCommand(sock, chatId, senderId, message, args = [], command = 'setmenudp') {
    try {
        const isOwner = Boolean(message?.key?.fromMe) || await isSessionOwner(sock, senderId, message);
        if (!isOwner) {
            return await sock.sendMessage(chatId, {
                text: '🔒 *Owner Only:* Sirf session owner menu DP change kar sakta hai.'
            }, { quoted: message });
        }

        const dpPath = getCustomMenuDpPath(sock);
        const sessionKey = getSessionKey(sock);
        const sub = String(args[0] || '').toLowerCase().trim();
        const isResetAlias = command === 'setdpd' || command === 'setdpdefault';

        if (isResetAlias || sub === 'reset' || sub === 'default' || sub === 'remove' || sub === 'del') {
            if (fs.existsSync(dpPath)) {
                fs.unlinkSync(dpPath);
            }
            return await sock.sendMessage(chatId, {
                text: `✅ *Menu DP reset to default!* (Session: \`${sessionKey}\`)`
            }, { quoted: message });
        }

        const imageNode = unwrapForImage(message);
        if (!imageNode) {
            return await sock.sendMessage(chatId, {
                text:
                    `🖼️ *Usage:*\n` +
                    `• Kisi image par reply kar ke likhein: \`.setmenudp\`\n` +
                    `• Ya image caption mein \`.setmenudp\` bhejein\n` +
                    `• Default wapas karne ke liye: \`.setmenudp reset\``
            }, { quoted: message });
        }

        const stream = await downloadContentFromMessage(imageNode, 'image');
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);

        if (!buffer.length) {
            return await sock.sendMessage(chatId, {
                text: '❌ Image download nahi ho saki. Dobara try karein.'
            }, { quoted: message });
        }

        fs.mkdirSync(MENU_DP_DIR, { recursive: true });
        const tmpPath = `${dpPath}.tmp`;
        fs.writeFileSync(tmpPath, buffer);
        fs.renameSync(tmpPath, dpPath);

        return await sock.sendMessage(chatId, {
            text: `✅ *Custom Menu DP updated!* (Session: \`${sessionKey}\`)\n\nAb \`.menu\` / \`.help\` likh kar check karein.`
        }, { quoted: message });
    } catch (err) {
        console.error('[SETMENUDP] Error:', err?.message || err);
        return await sock.sendMessage(chatId, {
            text: `❌ Menu DP save nahi ho saka: ${err?.message || 'Unknown error'}`
        }, { quoted: message });
    }
}

module.exports = {
    setMenuDpCommand,
    getCustomMenuDpPath,
    hasCustomMenuDp
};
