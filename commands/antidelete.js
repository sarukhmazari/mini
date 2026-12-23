const {
    getAntiDeleteConfig,
    setAntiDeleteDmState,
    setAntiDeleteGroupState
} = require('../lib/antiDelete');

async function antideleteCommand(sock, chatId, senderId, args, message) {
    const action = (args[0] || '').toLowerCase().trim();
    const isGroup = Boolean(chatId && chatId.endsWith('@g.us'));
    const cfg = getAntiDeleteConfig(sock);
    const activeGroups = Object.values(cfg.groups || {}).filter(Boolean).length;
    const thisGroupOn = isGroup ? Boolean(cfg.groups && cfg.groups[chatId] === true) : false;

    if (action === 'on' || action === 'enable') {
        if (isGroup) {
            setAntiDeleteGroupState(sock, chatId, true);
            return await sock.sendMessage(chatId, {
                text: '✅ *Anti-Delete ON (This Group Only)!*\n\nSirf *is group* ke deleted messages aapki "You" chat mein show honge.'
            }, { quoted: message });
        }
        setAntiDeleteDmState(sock, true);
        return await sock.sendMessage(chatId, {
            text: '✅ *Anti-Delete ON (Private DMs Only)!*\n\nSirf *personal DM* ke deleted messages recover honge. Kisi group ke liye us group mein `.antidelete on` karein.'
        }, { quoted: message });
    }

    if (action === 'off' || action === 'disable') {
        if (isGroup) {
            setAntiDeleteGroupState(sock, chatId, false);
            return await sock.sendMessage(chatId, {
                text: '❌ *Anti-Delete OFF for this group!*'
            }, { quoted: message });
        }
        setAntiDeleteDmState(sock, false);
        return await sock.sendMessage(chatId, {
            text: '❌ *Anti-Delete OFF for Private DMs!*'
        }, { quoted: message });
    }

    const statusText = isGroup
        ? `╭─ *🗑️ 𝗠𝗘𝗛𝗕𝗢𝗢𝗕-𝗠𝗗 𝗔𝗡𝗧𝗜𝗗𝗘𝗟𝗘𝗧𝗘*\n┃  ◈ *Scope:* This Group Only\n┃  ◈ *This Group:* ${thisGroupOn ? 'ON 🟢' : 'OFF 🔴'}\n┃  ◈ *Private DMs:* ${cfg.dmEnabled ? 'ON 🟢' : 'OFF 🔴'}\n┃  ◈ *Active Groups:* ${activeGroups}\n┃  ◈ *Usage:* \`.antidelete on / off\`\n╰───────────────`
        : `╭─ *🗑️ 𝗠𝗘𝗛𝗕𝗢𝗢𝗕-𝗠𝗗 𝗔𝗡𝗧𝗜𝗗𝗘𝗟𝗘𝗧𝗘*\n┃  ◈ *Scope:* Private DMs Only\n┃  ◈ *Private DMs:* ${cfg.dmEnabled ? 'ON 🟢' : 'OFF 🔴'}\n┃  ◈ *Active Groups:* ${activeGroups}\n┃  ◈ *Usage:* \`.antidelete on / off\`\n╰───────────────`;

    return await sock.sendMessage(chatId, { text: statusText }, { quoted: message });
}

module.exports = antideleteCommand;
