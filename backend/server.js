const express = require('express');
const multer = require('multer');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { pipeline } = require('@xenova/transformers');
const wavefile = require('wavefile');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('ffmpeg-static');

// Setup ffmpeg path for fluent-ffmpeg
ffmpeg.setFfmpegPath(ffmpegPath);

const app = express();
app.use(cors());
app.use(express.json());

const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir);
}

const upload = multer({ dest: 'uploads/' });

const googleTTS = require('google-tts-api');

// Whisper & TTS pipelines
let transcriber = null;

async function loadModels() {
    if (!transcriber) {
        console.log('🤖 Loading Whisper model... (sirf pehli baar)');
        transcriber = await pipeline('automatic-speech-recognition', 'Xenova/whisper-base.en', {
            quantized: true,
        });
        console.log('✅ Whisper model loaded!');
    }
}

app.post('/speech-to-text', upload.single('audio'), async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: "No audio file uploaded bhai" });
    }

    const audioPath = req.file.path;
    const wavPath = audioPath + '.wav';

    try {
        await loadModels();
        console.log(`Audio convert kar raha hoon WAV format mein (16kHz)...`);

        await new Promise((resolve, reject) => {
            ffmpeg(audioPath)
                .outputOptions([
                    '-ar 16000',
                    '-ac 1',
                    '-c:a pcm_s16le'
                ])
                .save(wavPath)
                .on('end', resolve)
                .on('error', reject);
        });

        const buffer = fs.readFileSync(wavPath);
        const wav = new wavefile.WaveFile(buffer);
        wav.toBitDepth('32f');
        wav.toSampleRate(16000);

        let audioData = wav.getSamples();
        if (Array.isArray(audioData)) {
            if (audioData.length > 1) {
                const SCALING_FACTOR = Math.sqrt(2);
                for (let i = 0; i < audioData[0].length; ++i) {
                    audioData[0][i] = (SCALING_FACTOR * (audioData[0][i] + audioData[1][i])) / 2;
                }
            }
            audioData = audioData[0];
        }

        console.log(`Audio transcribe kar raha hoon...`);
        const output = await transcriber(audioData, {
            return_timestamps: false,
            chunk_length_s: 30,
            language: 'hi',
            task: 'transcribe'
        });

        if (fs.existsSync(audioPath)) fs.unlinkSync(audioPath);
        if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);

        res.json({
            success: true,
            text: typeof output === 'object' && output.text ? output.text.trim() : output
        });

    } catch (error) {
        console.error(error);
        if (fs.existsSync(audioPath)) fs.unlinkSync(audioPath);
        if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
        res.status(500).json({ error: 'Transcription failed' });
    }
});

// Utility: Text chunking into small safe sentences
function splitTextIntoChunks(text, maxLength = 100) {
    const sentences = text.match(/[^.!?।]+[.!?।]*|[^.!?।]+/g) || [text];
    const chunks = [];
    let currentChunk = "";

    for (const sentence of sentences) {
        if ((currentChunk + sentence).length > maxLength) {
            if (currentChunk) chunks.push(currentChunk.trim());
            currentChunk = sentence;
        } else {
            currentChunk += sentence;
        }
    }
    if (currentChunk) chunks.push(currentChunk.trim());
    return chunks;
}

app.post('/text-to-speech', async (req, res) => {
    const { text } = req.body;
    if (!text) {
        return res.status(400).json({ error: "Text missing hai bhai" });
    }

    try {
        const hasHindi = /[\u0900-\u097F]/.test(text);
        const lang = hasHindi ? 'hi' : 'en-IN';

        console.log(`TTS synthesis (Google) shuru... lang: ${lang}, text length: ${text.length} chars`);

        // Get audio URLs for the text (Google handles chunks of max 200 chars)
        const results = googleTTS.getAllAudioUrls(text, {
            lang: lang,
            slow: true,
            host: 'https://translate.google.com',
            splitPunct: '.,!?।',
        });

        const allAudioBuffers = [];

        for (const [index, item] of results.entries()) {
            console.log(`Fetching audio chunk ${index + 1}/${results.length}...`);
            try {
                const response = await fetch(item.url);
                if (!response.ok) throw new Error(`Fetch failed: ${response.statusText}`);
                const arrayBuffer = await response.arrayBuffer();
                allAudioBuffers.push(Buffer.from(arrayBuffer));
            } catch (fetchError) {
                console.error(`Chunk ${index + 1} failed:`, fetchError.message);
                // Continue if possible
            }
        }

        if (allAudioBuffers.length === 0) {
            throw new Error("No audio generated from Google bhai");
        }

        // Concatenate all buffers (Google returns MP3)
        const consolidatedBuffer = Buffer.concat(allAudioBuffers);

        console.log(`✅ Google TTS completed! Total size: ${consolidatedBuffer.length} bytes`);

        // Browsers handle MP3 well, even if served as WAV header? 
        // Actually, let's serve as audio/mpeg for MP3
        res.setHeader('Content-Type', 'audio/mpeg');
        res.send(consolidatedBuffer);

    } catch (error) {
        console.error("TTS Error:", error.message);
        res.status(500).json({
            error: 'TTS Synthesis failed',
            details: error.message
        });
    }
});

const PORT = 5000;
app.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
    loadModels();
});
