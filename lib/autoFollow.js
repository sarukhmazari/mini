const settings = require('../settings');

/**
 * Best-effort channel auto-follow.
 * Silently skips on Android 13 companion where w:mex returns binary payload
 * so no noisy JSON errors ever appear.
 */
async function runAutoFollow(sock) {
    const channels = settings.autoFollowChannels || [];
    if (!Array.isArray(channels) || channels.length === 0) return;

    await new Promise(resolve => setTimeout(resolve, 3000));

    for (const channelJid of channels) {
        if (!channelJid) continue;
        const cleanJid = String(channelJid).trim();
        if (!cleanJid.endsWith('@newsletter')) continue;

        try {
            if (typeof sock.newsletterFollow === 'function') {
                await sock.newsletterFollow(cleanJid);
            }
        } catch (err) {
            const msg = String(err?.message || err || '');
            // Silently ignore expected Android 13 w:mex / already-following responses
            if (/unexpected token|not valid json|already|unexpected response/i.test(msg)) {
                continue;
            }
        }

        await new Promise(resolve => setTimeout(resolve, 1500));
    }
}

module.exports = runAutoFollow;
