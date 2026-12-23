const settings = {
  packname: process.env.BOT_PACKNAME || 'MEHBOOB-MD',
  author: process.env.BOT_AUTHOR || 'MEHBOOB-MD',
  botName: process.env.BOT_NAME || "〔 𝗠𝗘𝗛𝗕𝗢𝗢𝗕-𝗠𝗗 〕",
  botOwner: process.env.BOT_OWNER || 'MEHBOOB-MD',
  ownerNumber: process.env.OWNER_NUMBER || '923232391033', // Pakistan number format without + symbol
  ownerNumbers: (process.env.OWNER_NUMBERS || '923232391033,923292823218,923252025304,224627425825').split(','),
  commandMode: process.env.BOT_MODE || "public",
  description: "Ultra-Fast Lightweight Mini WhatsApp Bot",
  version: "1.0.0",
  channelLink: "https://whatsapp.com/channel/0029VbBRITODzgTGQhZSFT3P",
  newsletterJid: "120363404139113188@newsletter",
  autoFollowChannels: [
    "120363404139113188@newsletter",

  ]
};

module.exports = settings;
