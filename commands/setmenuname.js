/**
 * D:\dataa\Bots\zoxermini\commands\setmenuname.js
 * Per-Session Custom Menu Header Name Command (.setmenuname)
 *
 * Usage:
 *   .setmenuname <new name>
 *   (or reply to any text message with .setmenuname)
 *   .setmenuname reset   -> restore default name
 */

const fs = require('fs');
const path = require('path');
const { isSessionOwner } = require('../lib/modeManager');

const DATA_FILE = path.join(__dirname, '../data/menu_name.json');
const MAX_NAME_LEN = 40;

function getSessionKey(sock) {
    const raw = sock?.phone || sock?.user?.id || 'main';
    return String(raw).split(':')[0].split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '') || 'main';
}

function readStore() {
    try {
        if (!fs.existsSync(DATA_FILE)) return {};
        const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
        return {};
    }
}

function writeStore(data) {
    const dir = path.dirname(DATA_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, DATA_FILE);
}

function getCustomMenuName(sock) {
    const key = getSessionKey(sock);
    const store = readStore();
    return typeof store[key] === 'string' && store[key].trim() ? store[key].trim() : null;
}

function setCustomMenuName(sock, name) {
    const key = getSessionKey(sock);
    const store = readStore();
    if (!name) {
        delete store[key];
    } else {
        store[key] = String(name).trim().slice(0, MAX_NAME_LEN);
    }
    writeStore(store);
    return store[key] || null;
}

function extractQuotedText(message) {
    const direct = message?.message;
    const quoted =
        direct?.extendedTextMessage?.contextInfo?.quotedMessage ||
        direct?.ephemeralMessage?.message?.extendedTextMessage?.contextInfo?.quotedMessage ||
        null;
    if (!quoted) return '';
    return (
        quoted.conversation ||
        quoted.extendedTextMessage?.text ||
        quoted.imageMessage?.caption ||
        quoted.videoMessage?.caption ||
        ''
    ).trim();
}

async function setMenuNameCommand(sock, chatId, senderId, message, rawText = '') {
    try {
        const isOwner = Boolean(message?.key?.fromMe) || await isSessionOwner(sock, senderId, message);
        if (!isOwner) {
            return await sock.sendMessage(chatId, {
                text: '🔒 *Owner Only:* Sirf session owner menu name change kar sakta hai.'
            }, { quoted: message });
        }

        const sessionKey = getSessionKey(sock);
        const inlineText = String(rawText || '').trim().replace(/^\S+/, '').trim();
        const lower = inlineText.toLowerCase();

        if (lower === 'reset' || lower === 'default' || lower === 'remove' || lower === 'del') {
            setCustomMenuName(sock, null);
            return await sock.sendMessage(chatId, {
                text: `✅ *Menu name reset to default!* (Session: \`${sessionKey}\`)`
            }, { quoted: message });
        }

        const newName = (inlineText || extractQuotedText(message)).replace(/\r?\n/g, ' ').trim();
        if (!newName) {
            return await sock.sendMessage(chatId, {
                text:
                    `✏️ *Usage:*\n` +
                    `• \`.setmenuname <new name>\`\n` +
                    `• Ya kisi text par reply kar ke \`.setmenuname\` likhein\n` +
                    `• Reset karne ke liye: \`.setmenuname reset\``
            }, { quoted: message });
        }

        const saved = setCustomMenuName(sock, newName);
        return await sock.sendMessage(chatId, {
            text: `✅ *Menu name updated!* (Session: \`${sessionKey}\`)\n• *New Name:* *${saved}*\n\nAb \`.menu\` / \`.help\` likh kar check karein.`
        }, { quoted: message });
    } catch (err) {
        console.error('[SETMENUNAME] Error:', err?.message || err);
        return await sock.sendMessage(chatId, {
            text: `❌ Menu name save nahi ho saka: ${err?.message || 'Unknown error'}`
        }, { quoted: message });
    }
}

const BRAND_PATTERNS = [
    /𝗭𝗢𝗫𝗘𝗥\s+𝗠𝗗\s+𝗠𝗜𝗡𝗜/gu,
    /𝗭𝗢𝗫𝗘𝗥\s+𝗠𝗜𝗡𝗜\s+𝗕𝗢𝗧/gu,
    /𝗭𝗢𝗫𝗘𝗥\s+𝗠𝗜𝗡𝗜/gu,
    /𝗭𝗢𝗫𝗘𝗥\s+𝗠𝗗/gu,
    /𝗭𝗢𝗫𝗘𝗥/gu,
    /ZOXER\s+MD\s+MINI/gi,
    /ZOXER\s+MINI\s+BOT/gi,
    /ZOXER\s+MINI/gi,
    /ZOXER\s+MD/gi,
    /ZOXERMINIBOT/gi,
    /ZOXERBOT/gi,
    /ZOXER/gi
];

function applyBrandName(sock, text) {
    if (typeof text !== 'string' || !text) return text;
    const customName = getCustomMenuName(sock);
    if (!customName) return text;
    let out = text;
    for (const re of BRAND_PATTERNS) {
        out = out.replace(re, customName);
    }
    return out;
}

function applyBrandToContent(sock, content) {
    if (!content || typeof content !== 'object') return content;
    const customName = getCustomMenuName(sock);
    if (!customName) return content;

    const cloned = { ...content };
    if (typeof cloned.text === 'string') {
        cloned.text = applyBrandName(sock, cloned.text);
    }
    if (typeof cloned.caption === 'string') {
        cloned.caption = applyBrandName(sock, cloned.caption);
    }
    if (cloned.contextInfo && typeof cloned.contextInfo === 'object') {
        cloned.contextInfo = { ...cloned.contextInfo };
        if (cloned.contextInfo.forwardedNewsletterMessageInfo && typeof cloned.contextInfo.forwardedNewsletterMessageInfo === 'object') {
            cloned.contextInfo.forwardedNewsletterMessageInfo = {
                ...cloned.contextInfo.forwardedNewsletterMessageInfo,
                newsletterName: applyBrandName(sock, cloned.contextInfo.forwardedNewsletterMessageInfo.newsletterName)
            };
        }
        if (cloned.contextInfo.externalAdReply && typeof cloned.contextInfo.externalAdReply === 'object') {
            cloned.contextInfo.externalAdReply = {
                ...cloned.contextInfo.externalAdReply,
                title: applyBrandName(sock, cloned.contextInfo.externalAdReply.title),
                body: applyBrandName(sock, cloned.contextInfo.externalAdReply.body)
            };
        }
    }
    return cloned;
}

/**
 * Intercepts sock.sendMessage once per socket so EVERY command output,
 * caption, footer, and forwarded newsletter header automatically uses
 * this session's custom .setmenuname value.
 */
function installBrandInterceptor(sock) {
    if (!sock || typeof sock.sendMessage !== 'function' || sock._brandInterceptorInstalled) return sock;
    const origSendMessage = sock.sendMessage.bind(sock);
    sock._brandInterceptorInstalled = true;
    sock.sendMessage = (jid, content, options) => {
        try {
            return origSendMessage(jid, applyBrandToContent(sock, content), options);
        } catch (_) {
            return origSendMessage(jid, content, options);
        }
    };
    return sock;
}

module.exports = {
    setMenuNameCommand,
    getCustomMenuName,
    setCustomMenuName,
    applyBrandName,
    applyBrandToContent,
    installBrandInterceptor
};
