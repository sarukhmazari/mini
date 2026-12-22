require('dotenv').config();

// Ghost mode removed: autoread & autotyping follow user settings directly
global.GHOST_MODE = false;

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    makeCacheableSignalKeyStore,
    fetchLatestBaileysVersion,
    fetchLatestWaWebVersion,
    jidNormalizedUser,
    Browsers
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const path = require('path');
const fs = require('fs');
const chalk = require('chalk');
const readline = require('readline');

// Intercept process.stdout and process.stderr to suppress Baileys SessionEntry logs completely
const originalStdoutWrite = process.stdout.write.bind(process.stdout);
const originalStderrWrite = process.stderr.write.bind(process.stderr);

function isNoiseLog(str) {
    if (typeof str === 'string') {
        if (
            str.includes('Closing session:') ||
            str.includes('SessionEntry') ||
            str.includes('Closing open session') ||
            str.includes('_chains:')
        ) {
            return true;
        }
    }
    return false;
}

process.stdout.write = function (chunk, encoding, cb) {
    if (isNoiseLog(chunk ? chunk.toString() : '')) return true;
    return originalStdoutWrite(chunk, encoding, cb);
};

process.stderr.write = function (chunk, encoding, cb) {
    if (isNoiseLog(chunk ? chunk.toString() : '')) return true;
    return originalStderrWrite(chunk, encoding, cb);
};

const settings = require('./settings');
const { isBanned } = require('./lib/isBanned');
const isOwnerOrSudo = require('./lib/isOwner');
const runAutoFollow = require('./lib/autoFollow');
const { setHandlers, loadAllSavedSessions } = require('./lib/sessionManager');
const { storeMessage, handleMessageRevoke } = require('./lib/antiDelete');
const { handleAntiLink } = require('./lib/antiLink');
const { getSessionMode, isSessionOwner } = require('./lib/modeManager');

// Command imports
const { autoreactCommand, addAutoReaction } = require('./commands/autoreact');
const { autoreadCommand, handleAutoread } = require('./commands/autoread');
const { autotypingCommand, handleAutotypingForMessage } = require('./commands/autotyping');
const viewonceCommand = require('./commands/viewonce');
const {
    cacheIncomingViewOnce,
    unwrapContainer,
    isHeartTrigger
} = require('./commands/viewonce');
const muteCommand = require('./commands/mute');
const unmuteCommand = require('./commands/unmute');
const kickCommand = require('./commands/kick');
const banCommand = require('./commands/ban');
const unbanCommand = require('./commands/unban');
const { adminlockCommand, handleAdminlockPromotion } = require('./commands/adminlock');
const dpCommand = require('./commands/dp');
const tagAllCommand = require('./commands/tagall');
const hideTagCommand = require('./commands/hidetag');
const pingCommand = require('./commands/ping');
const statusCommand = require('./commands/status');
const helpCommand = require('./commands/help');
const jidCommand = require('./commands/jid');
const pairCommand = require('./commands/pair');
const antideleteCommand = require('./commands/antidelete');
const antilinkCommand = require('./commands/antilink');
const modeCommand = require('./commands/mode');
const gcsstatusCommand = require('./commands/gcsstatus');
const pairlistCommand = require('./commands/pairlist');
const ttsCommand = require('./commands/tts');
const { setMenuDpCommand } = require('./commands/setmenudp');
const { setMenuNameCommand, installBrandInterceptor } = require('./commands/setmenuname');

// Ensure temp directory exists
const tempFolder = path.join(__dirname, 'temp');
if (!fs.existsSync(tempFolder)) fs.mkdirSync(tempFolder, { recursive: true });

// Universal group participant update handler
async function handleGroupParticipantUpdate(sock, update) {
    try {
        if (update && update.action === 'promote') {
            await handleAdminlockPromotion(sock, update.id, update.participants, update.author);
        }
    } catch (err) {
        console.error(chalk.red('Group participant update error:'), err.message);
    }
}

// Helper to extract message text from any WhatsApp message structure
function getMessageText(m) {
    const message = m?.message;
    if (!message) return '';
    return (
        message.conversation ||
        message.extendedTextMessage?.text ||
        message.imageMessage?.caption ||
        message.videoMessage?.caption ||
        message.documentMessage?.caption ||
        (message.groupInviteMessage ? `https://chat.whatsapp.com/${message.groupInviteMessage.inviteCode || ''}` : '') ||
        (message.ephemeralMessage ? getMessageText(message.ephemeralMessage) : '') ||
        (message.viewOnceMessage ? getMessageText(message.viewOnceMessage) : '') ||
        (message.viewOnceMessageV2 ? getMessageText(message.viewOnceMessageV2) : '') ||
        ''
    );
}

// Universal Message handler (Optimized for millisecond speed with robust error protection)
async function handleSingleMessage(sock, msg, m) {
    const startTime = Date.now();
    if (!msg || !msg.key) return;
    if (msg.key.remoteJid === 'status@broadcast') return;

    // Cache incoming View-Once media FIRST (DM + Groups, before mode/reply checks)
    cacheIncomingViewOnce(sock, msg);

    if (!msg.message) return;

    const chatId = msg.key.remoteJid;
    const senderId = msg.key.participant || msg.key.participantAlt || (msg.key.fromMe ? (sock.user?.id || chatId) : chatId);

    // Cache message for scoped anti-delete tracking
    try {
        storeMessage(msg, sock);
    } catch (e) { }

    // Process deleted message revokes
    try {
        await handleMessageRevoke(sock, { ...m, messages: [msg] });
    } catch (e) { }

    // Auto-read handler
    try {
        await handleAutoread(sock, msg);
    } catch (e) { }

    // Auto-react handler
    try {
        await addAutoReaction(sock, msg);
    } catch (e) { }

    const unwrappedContent = unwrapContainer(msg.message) || msg.message;
    const rawText = (getMessageText({ message: unwrappedContent }) || getMessageText(msg) || '').trim();
    const userMessage = rawText.toLowerCase();

    // Check Anti-Link for group chats
    try {
        const isLinkHandled = await handleAntiLink(sock, chatId, senderId, msg, rawText);
        if (isLinkHandled) return;
    } catch (e) { }

    // Check per-session mode (private vs public) for commands & owner features
    let sessionMode = 'public';
    let isOwner = false;
    try {
        sessionMode = getSessionMode(sock);
        isOwner = await isSessionOwner(sock, senderId, msg);
    } catch (e) { }

    // Secret ❤️ reaction on a View-Once message -> private You chat (strictly owner-only)
    const reactionMsg = unwrappedContent.reactionMessage || msg.message.reactionMessage;
    if (reactionMsg && isHeartTrigger(reactionMsg.text)) {
        if (isOwner) {
            await viewonceCommand(sock, chatId, msg, { secret: true, targetIdOverride: reactionMsg.key?.id || null });
        }
        return;
    }

    if (sessionMode === 'private' && !isOwner) {
        return;
    }

    // Autotyping status for non-commands
    if (!rawText.startsWith('.')) {
        try {
            handleAutotypingForMessage(sock, chatId);
        } catch (e) { }
    }

    // Secret ❤️ / .heart reply View-Once extraction -> private You chat (owner-only)
    if (isHeartTrigger(rawText)) {
        console.log(chalk.bold.magenta(`⚡ [COMMAND] Secret ViewOnce (${rawText}) | From: ${senderId.split('@')[0]}`));
        await viewonceCommand(sock, chatId, msg, { secret: true });
        return;
    }

    // Check if command
    if (!rawText.startsWith('.')) return;

    // Skip if sender is banned (unless command is .unban)
    if (isBanned(senderId) && !userMessage.startsWith('.unban')) return;

    const args = rawText.slice(1).trim().split(/\s+/);
    const command = args.shift().toLowerCase();
    const isGroup = chatId.endsWith('@g.us');
    const ctx = unwrappedContent.extendedTextMessage?.contextInfo || unwrappedContent.contextInfo || msg.message?.extendedTextMessage?.contextInfo;
    const mentionedJids = ctx?.mentionedJid || [];

    // Log ONLY commands in terminal
    const speed = Date.now() - startTime;
    console.log(chalk.bold.cyan(`⚡ [COMMAND] .${command} | From: ${senderId.split('@')[0]} | ${isGroup ? 'Group' : 'DM'} | Speed: ${speed}ms`));

    try {
        switch (command) {
            case 'autoreact':
            case 'areact':
                await autoreactCommand(sock, chatId, msg, args);
                break;
            case 'autoread':
                await autoreadCommand(sock, chatId, msg, args);
                break;
            case 'autotyping':
                await autotypingCommand(sock, chatId, msg, args);
                break;
            case 'antidelete':
                await antideleteCommand(sock, chatId, senderId, args, msg);
                break;
            case 'antilink':
                await antilinkCommand(sock, chatId, senderId, args, msg);
                break;
            case 'vv':
            case 'viewonce':
                await viewonceCommand(sock, chatId, msg);
                break;
            case 'mute':
                {
                    const duration = args[0] ? parseInt(args[0]) : undefined;
                    await muteCommand(sock, chatId, senderId, msg, duration);
                }
                break;
            case 'unmute':
                await unmuteCommand(sock, chatId, senderId, msg);
                break;
            case 'kick':
                await kickCommand(sock, chatId, senderId, mentionedJids, msg);
                break;
            case 'ban':
                await banCommand(sock, chatId, senderId, mentionedJids, msg);
                break;
            case 'unban':
                await unbanCommand(sock, chatId, senderId, mentionedJids, msg);
                break;
            case 'adminlock':
                await adminlockCommand(sock, chatId, senderId, args, msg);
                break;
            case 'dp':
                await dpCommand(sock, chatId, msg);
                break;
            case 'tagall':
                await tagAllCommand(sock, chatId, senderId, msg);
                break;
            case 'hidetag':
                {
                    const messageText = rawText.slice(8).trim();
                    const replyMessage = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage || null;
                    await hideTagCommand(sock, chatId, senderId, messageText, replyMessage, msg);
                }
                break;
            case 'ping':
                await pingCommand(sock, chatId, msg, startTime);
                break;
            case 'status':
                await statusCommand(sock, chatId, msg);
                break;
            case 'jid':
            case 'channeljid':
                await jidCommand(sock, chatId, senderId, msg);
                break;
            case 'pair':
                await pairCommand(sock, chatId, senderId, msg, args);
                break;
            case 'pairlist':
            case 'pairs':
            case 'unpair':
                await pairlistCommand(sock, chatId, senderId, msg, args, command);
                break;
            case 'mode':
                await modeCommand(sock, chatId, senderId, msg, args);
                break;
            case 'gcsstatus':
            case 'gcstatus':
            case 'groupstatus':
            case 'gpstatus':
            case 'gstatus':
            case 'gorupstatus':
                {
                    const argsText = args.join(' ');
                    await gcsstatusCommand(sock, chatId, senderId, msg, argsText);
                }
                break;
            case 'tts':
                {
                    const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
                    const quotedText = quoted?.conversation || quoted?.extendedTextMessage?.text || '';
                    let lang = 'en';
                    let text = args.join(' ').trim();

                    if (args.length > 1 && /^[a-z]{2}(-[a-z]{2})?$/i.test(args[0])) {
                        lang = args[0].toLowerCase();
                        text = args.slice(1).join(' ').trim();
                    }

                    if (!text) text = quotedText;
                    await ttsCommand(sock, chatId, text, msg, lang);
                }
                break;
            case 'setmenudp':
            case 'setdp':
            case 'setdpd':
            case 'setdpdefault':
                await setMenuDpCommand(sock, chatId, senderId, msg, args, command);
                break;
            case 'setmenuname':
            case 'setname':
                await setMenuNameCommand(sock, chatId, senderId, msg, rawText);
                break;
            case 'help':
            case 'menu':
                await helpCommand(sock, chatId, msg);
                break;
            default:
                // Ignore unknown commands silently for speed
                break;
        }
    } catch (err) {
        console.error(chalk.red(`❌ [ERROR] Command .${command} failed:`), err.message);
    }
}

async function handleMessages(sock, m) {
    const msgs = Array.isArray(m?.messages) ? m.messages : [];
    for (const msg of msgs) {
        try {
            await handleSingleMessage(sock, msg, m);
        } catch (err) {
            console.error(chalk.red('❌ [MESSAGE ERROR]:'), err.message);
        }
    }
}

// Function to ask user for phone number at startup
function askPhoneNumber() {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });
    return new Promise((resolve) => {
        rl.question(chalk.bold.yellow('\n📱 Enter WhatsApp phone number to pair (with country code, e.g. 923232391033)\n   OR press ENTER to continue with saved session: '), (answer) => {
            rl.close();
            resolve(answer.trim());
        });
    });
}

// Register global handlers for multi-user session manager
setHandlers(handleMessages, handleGroupParticipantUpdate);

// Singleton socket and reconnect tracking (Prevents zombie sockets and reconnect loops)
let primarySock = null;
let reconnectTimer = null;
let savedPhoneNumber = '';
let isRequestingPairing = false;
let sessionsLoaded = false;

function scheduleReconnect(isReconnect = true, delay = 3000) {
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
    }
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        startMiniBot(isReconnect).catch(err => {
            console.error(chalk.red('Reconnection error:'), err.message);
        });
    }, delay);
}

async function startMiniBot(isReconnect = false) {
    // Clear any pending reconnect timers
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }

    if (!isReconnect) {
        console.clear();
        console.log(chalk.bold.cyan(`
┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃       ⚡ ZOXER MINI BOT INITIALIZING ⚡      ┃
┃    Ultra-Fast Multi-User WhatsApp Engine   ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
`));
    }

    let inputNumber = '';
    if (!isReconnect) {
        const inputNumberRaw = await askPhoneNumber();
        inputNumber = inputNumberRaw.replace(/[^0-9]/g, '');
        if (inputNumber) {
            savedPhoneNumber = inputNumber;
            console.log(chalk.green(`\n📲 Pairing request received for: +${inputNumber}\n`));
        } else {
            console.log(chalk.blue(`\n📦 Continuing with saved session(s)...\n`));
        }
    } else if (savedPhoneNumber) {
        inputNumber = savedPhoneNumber;
    }

    const sessionDir = path.join(__dirname, 'session');

    // If user explicitly provided a new phone number to pair at startup, clean stale session files
    if (inputNumber && !isReconnect && fs.existsSync(sessionDir)) {
        try {
            fs.rmSync(sessionDir, { recursive: true, force: true });
        } catch (e) { }
    }

    // Clean up existing primary socket if already running
    if (primarySock) {
        try {
            primarySock.ev.removeAllListeners();
            primarySock.ws?.close?.();
            primarySock.end?.();
        } catch (e) { }
        primarySock = null;
    }

    const { state, saveCreds } = await useMultiFileAuthState(sessionDir);

    let version = [2, 3000, 1057602794];
    try {
        if (typeof fetchLatestWaWebVersion === 'function') {
            const fetched = await fetchLatestWaWebVersion();
            if (fetched?.version) version = fetched.version;
        } else {
            const fetched = await fetchLatestBaileysVersion();
            if (fetched?.version) version = fetched.version;
        }
    } catch (e) {
        try {
            const fetched = await fetchLatestBaileysVersion();
            if (fetched?.version) version = fetched.version;
        } catch (_) {}
    }

    const sock = makeWASocket({
        version,
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' }))
        },
        printQRInTerminal: false,
        logger: pino({ level: 'silent' }),
        browser: state.creds.me ? Browsers.android('13') : Browsers.ubuntu('Chrome'),
        syncFullHistory: false,
        markOnlineOnConnect: false,
        connectTimeoutMs: 60000,
        keepAliveIntervalMs: 25000
    });

    sock.phone = 'main';
    installBrandInterceptor(sock);
    primarySock = sock;

    sock.ev.on('creds.update', saveCreds);

    // Pairing code logic for main bot instance (waits for socket QR handshake & normalizes phone number)
    let pairingCodeRequested = false;
    let pairingAttempts = 0;
    const normalizePairingPhone = (raw) => {
        let p = String(raw || '').replace(/[^0-9]/g, '');
        if (p.startsWith('00')) p = p.slice(2);
        if (p.startsWith('0') && p.length === 11) p = '92' + p.slice(1);
        return p;
    };

    const requestMainPairingCode = async () => {
        if (pairingCodeRequested || state.creds.registered || !primarySock || primarySock !== sock) return;
        const phoneNumber = normalizePairingPhone(inputNumber || savedPhoneNumber || process.env.PHONE_NUMBER || settings.ownerNumber || '');
        if (!phoneNumber || phoneNumber.length < 10) {
            console.error(chalk.red('❌ Invalid phone number! Enter full country code (e.g. 923001234567).'));
            return;
        }
        pairingCodeRequested = true;
        isRequestingPairing = true;
        pairingAttempts++;
        try {
            console.log(chalk.yellow(`🔑 Requesting pairing code for ${phoneNumber}...`));
            await new Promise(r => setTimeout(r, 1500));
            if (state.creds.registered || primarySock !== sock) return;
            let code = await sock.requestPairingCode(phoneNumber);
            code = code?.replace(/-/g, '').match(/.{1,4}/g)?.join('-') || code;
            console.log(chalk.black(chalk.bgGreen(`\n [PAIRING CODE] ${phoneNumber}: `)), chalk.bold.white.bgBlue(` ${code} \n`));
            console.log(chalk.cyan(`👉 Open WhatsApp > Linked Devices > Link with phone number and enter the code above.\n`));
        } catch (err) {
            const msg = String(err?.message || err || '');
            console.error(chalk.red(`Failed to request pairing code (attempt ${pairingAttempts}):`), msg);
            if (/bad.?request|400/i.test(msg)) {
                console.error(chalk.yellow('💡 Tip: Delete old session folder (rm -rf ~/mini/session) and make sure number starts with country code (e.g. 923001234567, no leading 0 or +).'));
            }
            if (pairingAttempts < 2 && !state.creds.registered && primarySock === sock) {
                pairingCodeRequested = false;
                setTimeout(() => requestMainPairingCode(), 4000);
            }
        } finally {
            isRequestingPairing = false;
        }
    };

    if (!state.creds.registered) {
        // Fallback if qr event arrives slowly on mobile network
        setTimeout(() => {
            if (!pairingCodeRequested && !state.creds.registered && primarySock === sock) {
                requestMainPairingCode();
            }
        }, 5000);
    }

    // Connection Updates for main session
    sock.ev.on('connection.update', (update) => {
        if (primarySock !== sock) return; // Ignore stale closed sockets
        const { connection, lastDisconnect, qr } = update;
        if (qr && !state.creds.registered && !pairingCodeRequested) {
            requestMainPairingCode();
        }
        if (connection === 'open') {
            isRequestingPairing = false;
            console.log(chalk.bold.green(`\n✅ [PRIMARY CONNECTED] Main ZoxerMiniBot is online and listening!\n`));
            runAutoFollow(sock).catch(err => console.error('Auto-follow error:', err.message));

            // Load saved multi-user sessions only ONCE upon successful primary connection
            if (!sessionsLoaded) {
                sessionsLoaded = true;
                loadAllSavedSessions().catch(err => console.error('Load sessions error:', err.message));
            }
        } else if (connection === 'close') {
            const err = lastDisconnect?.error;
            const statusCode = err?.output?.statusCode || err?.statusCode || (err?.code ? String(err.code) : null);
            const reason = err?.output?.payload?.message || err?.message || (statusCode ? `Code ${statusCode}` : 'Socket closed');

            if (Number(statusCode) === 515 || statusCode === DisconnectReason.restartRequired) {
                console.log(chalk.cyan(`🔄 [PAIRING HANDSHAKE] Completing authentication (515) & switching to Android 13...`));
                scheduleReconnect(true, 1000);
            } else if (!state.creds.registered) {
                // Never loop requestPairingCode() on a half-paired creds.json (causes 400 bad-request & rate limits)
                isRequestingPairing = false;
                if (pairingCodeRequested) {
                    console.log(chalk.yellow(`\n⚠️ Pairing connection closed (${reason}) before code was linked.`));
                    console.log(chalk.cyan(`👉 Enter the code immediately after it appears (or run "rm -rf session && npm start" for a fresh code).\n`));
                    try { fs.rmSync(sessionDir, { recursive: true, force: true }); } catch (_) {}
                    process.exit(0);
                } else {
                    console.log(chalk.yellow(`🔄 [PAIRING CONNECT] ${reason}. Retrying connection in 5s...`));
                    scheduleReconnect(true, 5000);
                }
            } else if (Number(statusCode) === 401 || statusCode === DisconnectReason.loggedOut) {
                console.log(chalk.red(`⚠️ WhatsApp session logged out / invalidated by server (401). Cleaning up expired session...`));
                savedPhoneNumber = '';
                isRequestingPairing = false;
                try {
                    fs.rmSync(sessionDir, { recursive: true, force: true });
                } catch (e) { }
                console.log(chalk.yellow(`🔄 Restarting engine to generate a fresh pairing session...`));
                scheduleReconnect(false, 2000);
            } else {
                console.log(chalk.yellow(`🔄 [PRIMARY DISCONNECTED] ${reason}. Reconnecting in 5s...`));
                scheduleReconnect(true, 5000);
            }
        }
    });

    // Attach event listeners for primary socket instance
    sock.ev.on('group-participants.update', (update) => handleGroupParticipantUpdate(sock, update));
    sock.ev.on('messages.upsert', (m) => handleMessages(sock, m));
}

startMiniBot().catch(console.error);

module.exports = { handleMessages, handleGroupParticipantUpdate };
