const gTTS = require('gtts');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

function getFfmpegPath() {
    try {
        const ffmpegInstaller = require('@ffmpeg-installer/ffmpeg');
        if (ffmpegInstaller && ffmpegInstaller.path && fs.existsSync(ffmpegInstaller.path)) {
            return ffmpegInstaller.path;
        }
    } catch (e) {}
    return 'ffmpeg';
}

function convertToOpus(inputPath, outputPath) {
    const ffmpegBin = getFfmpegPath();
    return new Promise((resolve, reject) => {
        execFile(ffmpegBin, [
            '-y',
            '-i', inputPath,
            '-vn',
            '-c:a', 'libopus',
            '-b:a', '32k',
            '-vbr', 'on',
            '-compression_level', '10',
            outputPath
        ], (error) => {
            if (error) return reject(error);
            resolve(outputPath);
        });
    });
}

async function ttsCommand(sock, chatId, text, message, language = 'en') {
    if (!text) {
        await sock.sendMessage(chatId, { text: 'Please provide text for TTS conversion.\nExample: *.tts HI*' }, { quoted: message });
        return;
    }

    const tempDir = path.join(__dirname, '..', 'temp');
    if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
    }

    const timestamp = Date.now();
    const mp3Path = path.join(tempDir, `tts-${timestamp}.mp3`);
    const opusPath = path.join(tempDir, `tts-${timestamp}.opus`);

    try {
        // Step 1: Generate speech MP3 using gTTS
        await new Promise((resolve, reject) => {
            const gtts = new gTTS(text, language);
            gtts.save(mp3Path, (err) => (err ? reject(err) : resolve()));
        });

        // Step 2: Convert MP3 to WhatsApp-compliant Opus OGG voice format
        let audioBuffer;
        let mimetype = 'audio/ogg; codecs=opus';
        let ptt = true;

        try {
            await convertToOpus(mp3Path, opusPath);
            audioBuffer = fs.readFileSync(opusPath);
        } catch (convErr) {
            console.warn('ffmpeg opus conversion warning, falling back to mp3:', convErr.message);
            audioBuffer = fs.readFileSync(mp3Path);
            mimetype = 'audio/mpeg';
            ptt = false;
        }

        // Step 3: Send audio note
        await sock.sendMessage(chatId, {
            audio: audioBuffer,
            mimetype: mimetype,
            ptt: ptt
        }, { quoted: message });

    } catch (error) {
        console.error('TTS error:', error);
        await sock.sendMessage(chatId, { text: '❌ Error generating TTS audio.' }, { quoted: message });
    } finally {
        try {
            if (fs.existsSync(mp3Path)) fs.unlinkSync(mp3Path);
            if (fs.existsSync(opusPath)) fs.unlinkSync(opusPath);
        } catch (e) {}
    }
}

module.exports = ttsCommand;
