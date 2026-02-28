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

// Whisper pipeline (base model - kids app ke liye perfect)
let transcriber = null;

async function loadModel() {
    if (!transcriber) {
        console.log('🤖 Loading Whisper model... (sirf pehli baar)');
        // Allocate pipeline
        transcriber = await pipeline('automatic-speech-recognition', 'Xenova/whisper-base.en', {
            quantized: true,  // fast + low RAM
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
        await loadModel();
        console.log(`Audio convert kar raha hoon WAV format mein (16kHz)...`);

        // We must convert whatever format (webM/mp3/ogg) the browser sent 
        // to a 16kHz mono WAV file, which we then read as Float32Array
        await new Promise((resolve, reject) => {
            ffmpeg(audioPath)
                .outputOptions([
                    '-ar 16000', // 16kHz sample rate
                    '-ac 1',     // mono channel
                    '-c:a pcm_s16le' // 16-bit PCM
                ])
                .save(wavPath)
                .on('end', resolve)
                .on('error', reject);
        });

        // Extract Float32Array audio data from WAV file using wavefile
        const buffer = fs.readFileSync(wavPath);
        const wav = new wavefile.WaveFile(buffer);
        wav.toBitDepth('32f'); // convert to 32-bit float
        wav.toSampleRate(16000); // ensure sample rate

        let audioData = wav.getSamples();
        if (Array.isArray(audioData)) {
            if (audioData.length > 1) {
                // If stereo, convert to mono by averaging
                const SCALING_FACTOR = Math.sqrt(2);
                for (let i = 0; i < audioData[0].length; ++i) {
                    audioData[0][i] = (SCALING_FACTOR * (audioData[0][i] + audioData[1][i])) / 2;
                }
            }
            audioData = audioData[0]; // takes the first channel
        }

        console.log(`Audio transcribe kar raha hoon...`);
        const output = await transcriber(audioData, {
            return_timestamps: false,
            chunk_length_s: 30,
            language: 'hi',      // Hindi force (Hinglish bhi samajhega)
            task: 'transcribe'
        });

        // Temp file delete
        if (fs.existsSync(audioPath)) fs.unlinkSync(audioPath);
        if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);

        console.log("Output: ", output);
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

const PORT = 5000;
app.listen(PORT, () => {
    console.log(`🚀 STT Server running on http://localhost:${PORT}`);
    loadModel(); // pehle se load kar lo
});
