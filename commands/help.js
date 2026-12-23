const path = require('path');
const fs = require('fs');
const settings = require('../settings');
const { getCustomMenuDpPath, hasCustomMenuDp } = require('./setmenudp');
const { getCustomMenuName } = require('./setmenuname');

async function helpCommand(sock, chatId, message) {
    const botName = getCustomMenuName(sock) || settings.botName || 'MEHBOOB-MD';
    const helpText =
`╭━━〔 ✦ ${botName} 〕━━╮
┃  ◈ 𝗕𝗢𝗧 : ${botName}
┃  ◈ 𝗣𝗥𝗘𝗙𝗜𝗫 : .
┃  ◈ 𝗘𝗡𝗚𝗜𝗡𝗘 : Baileys 7.2 + Android 13
╰━━━━━━━━━━━━━━╯

╭━━〔 ✦ 𝗔𝗨𝗧𝗢𝗠𝗔𝗧𝗜𝗢𝗡 〕━━╮
┃  ───◈ .𝗔𝗨𝗧𝗢𝗥𝗘𝗔𝗖𝗧 <on/off>
┃  ───◈ .𝗔𝗨𝗧𝗢𝗥𝗘𝗔𝗗 <on/off>
┃  ───◈ .𝗔𝗨𝗧𝗢𝗧𝗬𝗣𝗜𝗡𝗚 <on/off>
┃  ───◈ .𝗔𝗡𝗧𝗜𝗗𝗘𝗟𝗘𝗧𝗘 <on/off>
╰━━━━━━━━━━━━━━╯

╭━━〔 ✦ 𝗠𝗘𝗗𝗜𝗔 & 𝗩𝗜𝗘𝗪𝗢𝗡𝗖𝗘 〕━━╮
┃  ───◈ .𝗩𝗩 / .𝗩𝗜𝗘𝗪𝗢𝗡𝗖𝗘
┃  ───◈ ❤️ / .𝗛𝗘𝗔𝗥𝗧 (Secret You Chat)
┃  ───◈ .𝗗𝗣 [@user / reply]
┃  ───◈ .𝗧𝗧𝗦 <text / reply>
╰━━━━━━━━━━━━━━╯

╭━━〔 ✦ 𝗚𝗥𝗢𝗨𝗣 𝗠𝗔𝗡𝗔𝗚𝗘𝗠𝗘𝗡𝗧 〕━━╮
┃  ───◈ .𝗧𝗔𝗚𝗔𝗟𝗟
┃  ───◈ .𝗛𝗜𝗗𝗘𝗧𝗔𝗚 [text / reply]
┃  ───◈ .𝗠𝗨𝗧𝗘 [minutes]
┃  ───◈ .𝗨𝗡𝗠𝗨𝗧𝗘
┃  ───◈ .𝗞𝗜𝗖𝗞 [@user / reply]
┃  ───◈ .𝗔𝗡𝗧𝗜𝗟𝗜𝗡𝗞 <on/off>
┃  ───◈ .𝗚𝗖𝗦𝗦𝗧𝗔𝗧𝗨𝗦 <text / reply>
╰━━━━━━━━━━━━━━╯

╭━━〔 ✦ 𝗔𝗗𝗠𝗜𝗡 & 𝗖𝗢𝗡𝗧𝗥𝗢𝗟 〕━━╮
┃  ───◈ .𝗠𝗢𝗗𝗘 <private/public>
┃  ───◈ .𝗔𝗗𝗠𝗜𝗡𝗟𝗢𝗖𝗞 <on/off>
┃  ───◈ .𝗕𝗔𝗡 [@user / reply]
┃  ───◈ .𝗨𝗡𝗕𝗔𝗡 [@user / reply]
╰━━━━━━━━━━━━━━╯

╭━━〔 ✦ 𝗦𝗬𝗦𝗧𝗘𝗠 〕━━╮
┃  ───◈ .𝗣𝗔𝗜𝗥 <number>
┃  ───◈ .𝗣𝗔𝗜𝗥𝗟𝗜𝗦𝗧 / .𝗣𝗔𝗜𝗥𝗦
┃  ───◈ .𝗨𝗡𝗣𝗔𝗜𝗥 <number>
┃  ───◈ .𝗝𝗜𝗗
┃  ───◈ .𝗣𝗜𝗡𝗚
┃  ───◈ .𝗦𝗧𝗔𝗧𝗨𝗦
┃  ───◈ .𝗛𝗘𝗟𝗣 / .𝗠𝗘𝗡𝗨
┃  ───◈ .𝗦𝗘𝗧𝗠𝗘𝗡𝗨𝗗𝗣 (reply image)
┃  ───◈ .𝗦𝗘𝗧𝗠𝗘𝗡𝗨𝗡𝗔𝗠𝗘 <name>
╰━━━━━━━━━━━━━━╯

> POWERED BY MEHBOOB-MD`;

    const dpCandidates = [
        ...(hasCustomMenuDp(sock) ? [getCustomMenuDpPath(sock)] : []),
        path.join(__dirname, '../zoxer.jpg'),
        path.join(__dirname, '../ZoxerMini.png')
    ];
    const menuImagePath = dpCandidates.find(p => fs.existsSync(p));

    const contextInfo = {
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
            newsletterJid: settings.newsletterJid || '120363404139113188@newsletter',
            serverMessageId: 100,
            newsletterName: '✨👑〔 𝗠𝗘𝗛𝗕𝗢𝗢𝗕-𝗠𝗗 – 𝗢𝗙𝗙𝗜𝗖𝗜𝗔𝗟 〕👑✨'
        }
    };

    const payload = menuImagePath
        ? { image: fs.readFileSync(menuImagePath), caption: helpText, contextInfo }
        : { text: helpText, contextInfo };

    await sock.sendMessage(chatId, payload, { quoted: message });
}

module.exports = helpCommand;
