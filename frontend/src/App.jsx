import React, { useState, useRef } from "react";
import FocusChecker from "./FocusChecker";

function App() {
    const [isFocused, setIsFocused] = useState(false);
    const [isRecording, setIsRecording] = useState(false);
    const [transcript, setTranscript] = useState("");
    const [status, setStatus] = useState("Idle. Click start and speak.");

    const [useNeural, setUseNeural] = useState(false);
    const [isSynthesizing, setIsSynthesizing] = useState(false);
    const audioRef = useRef(null);

    const mediaRecorderRef = useRef(null);
    const chunksRef = useRef([]);

    const startRecording = async () => {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            mediaRecorderRef.current = new MediaRecorder(stream);

            mediaRecorderRef.current.ondataavailable = (e) => {
                if (e.data.size > 0) chunksRef.current.push(e.data);
            };

            mediaRecorderRef.current.onstop = sendAudioToServer;

            chunksRef.current = [];
            mediaRecorderRef.current.start();

            setIsRecording(true);
            setStatus("Recording... Speak now!");
        } catch (err) {
            console.error("Mic access error:", err);
            setStatus("Microphone permission denied or error occurred.");
        }
    };

    const stopRecording = () => {
        if (mediaRecorderRef.current && isRecording) {
            mediaRecorderRef.current.stop();
            mediaRecorderRef.current.stream.getTracks().forEach((track) => track.stop());

            setIsRecording(false);
            setStatus("Uploading audio to server...");
        }
    };

    const sendAudioToServer = async () => {
        const audioBlob = new Blob(chunksRef.current, { type: "audio/webm" });

        const formData = new FormData();
        formData.append("audio", audioBlob, "recording.webm");

        try {
            const response = await fetch("http://localhost:5000/speech-to-text", {
                method: "POST",
                body: formData,
            });

            const data = await response.json();

            if (data.text) {
                setTranscript(data.text);
                setStatus("Transcription completed successfully!");
            } else {
                setStatus("Could not detect speech clearly.");
            }
        } catch (error) {
            console.error("Server connection issue:", error);
            setStatus("Server connection failed. Is backend running?");
        }
    };

    // Preload voices to ensure they are available
    React.useEffect(() => {
        const synth = window.speechSynthesis;
        const loadVoices = () => synth.getVoices();
        loadVoices();
        if (synth.onvoiceschanged !== undefined) {
            synth.onvoiceschanged = loadVoices;
        }
    }, []);

    const speakNeural = async (text) => {
        setIsSynthesizing(true);
        setStatus("Synthesizing neural voice... (Pehli baar thoda time lag sakta hai)");

        try {
            const response = await fetch("http://localhost:5000/text-to-speech", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text }),
            });

            if (!response.ok) throw new Error("TTS failed");

            const blob = await response.blob();
            console.log(`Received Audio Blob: Size=${blob.size}, Type=${blob.type}`);

            if (blob.size < 100) {
                throw new Error("Small audio blob (likely empty or corrupted).");
            }

            const url = URL.createObjectURL(blob);

            if (audioRef.current) {
                audioRef.current.pause();
                audioRef.current = null;
            }

            const audio = new Audio(url);
            audioRef.current = audio;

            audio.oncanplaythrough = () => {
                console.log("Audio ready to play!");
                audio.play()
                    .then(() => {
                        setStatus("Speaking (Neural Voice)...");
                        console.log("Audio playback started!");
                    })
                    .catch(e => {
                        console.error("Playback failed:", e);
                        setStatus("Playback blocked. Please click again.");
                    });
            };

            audio.onerror = (e) => {
                console.error("Audio Load Error:", e);
                setStatus("Audio file corrupted or unsupported.");
                setIsSynthesizing(false);
            };

            audio.onended = () => {
                setStatus("Finished speaking.");
                setIsSynthesizing(false);
                URL.revokeObjectURL(url); // Clean up
            };
        } catch (error) {
            console.error("Neural TTS Error:", error);
            setStatus(`Error: ${error.message}`);
            setIsSynthesizing(false);
        }
    };

    const handleSpeak = () => {
        if (!transcript) return;

        if (useNeural) {
            speakNeural(transcript);
            return;
        }

        const synth = window.speechSynthesis;
        const utterance = new SpeechSynthesisUtterance(transcript);
        const voices = synth.getVoices();

        // Detect Hindi characters
        const hasHindi = /[\u0900-\u097F]/.test(transcript);

        let selectedVoice = null;
        if (hasHindi) {
            utterance.lang = "hi-IN";
            // Priority: Google Hindi -> Any Hindi voice
            selectedVoice = voices.find(v => v.lang.includes("hi") && v.name.includes("Google")) ||
                voices.find(v => v.lang.includes("hi-IN")) ||
                voices.find(v => v.lang.includes("hi"));
        } else {
            utterance.lang = "en-IN";
            // Priority: Indian English (Google) -> Any Indian English -> Fallbacks
            const femaleIndianNames = ["Kajal", "Neerja", "Heera", "Priya", "Divya", "Zira"];

            selectedVoice =
                voices.find(v => v.lang === "en-IN" && v.name.includes("Kajal")) ||   // best Indian female
                voices.find(v => v.lang === "en-IN" && v.name.includes("Neerja")) ||
                voices.find(v => v.lang === "en-IN" && v.name.includes("Heera")) ||
                voices.find(v => v.lang === "en-IN" && femaleIndianNames.some(k => v.name.includes(k))) ||
                voices.find(v => v.lang === "en-IN" && v.name.includes("Google")) ||
                voices.find(v => v.lang === "en-IN") ||
                voices.find(v => v.name.includes("Google UK English Female")) ||       // natural fallback
                voices.find(v => v.lang.includes("en-GB") && v.name.toLowerCase().includes("female")) ||
                voices.find(v => v.lang.includes("en"));
        }

        if (selectedVoice) {
            utterance.voice = selectedVoice;
        }

        // Human-like parameters: Slightly slower rate (0.85) feels more natural for synthesized speech
        utterance.rate = 0.6;   // slower
        utterance.pitch = 1.1;  // thoda natural
        utterance.volume = 1.0;

        // Stop any current speech before starting new one
        synth.cancel();
        synth.speak(utterance);

        setStatus(`Speaking with ${selectedVoice ? selectedVoice.name : 'system default'}...`);
        utterance.onend = () => setStatus("Finished speaking.");
    };

    return (
        <div
            style={{
                minHeight: "100vh",
                background: "linear-gradient(135deg, #f5f7fb 0%, #e8ecf1 100%)",
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                padding: "20px",
                fontFamily: "Inter, sans-serif",
            }}
        >
            <div
                style={{
                    width: "100%",
                    maxWidth: "700px",
                    background: "white",
                    borderRadius: "24px",
                    padding: "40px",
                    boxShadow: "0 20px 50px rgba(0,0,0,0.1)",
                    textAlign: "center",
                }}
            >
                <h1 style={{ marginBottom: "10px", color: "#111", fontSize: "32px", fontWeight: "800" }}>
                    Neural Speech Studio
                </h1>

                <p style={{ color: "#666", marginBottom: "30px", fontSize: "16px" }}>
                    Status: <span style={{ color: "#3b82f6", fontWeight: "600" }}>{status}</span>
                </p>

                <div style={{
                    display: "flex",
                    justifyContent: "center",
                    alignItems: "center",
                    gap: "20px",
                    marginBottom: "30px",
                    background: "#f8fafc",
                    padding: "15px",
                    borderRadius: "15px"
                }}>
                    <span style={{ fontSize: "14px", fontWeight: "600", color: useNeural ? "#666" : "#3b82f6" }}>System Voice</span>
                    <label style={{ position: "relative", display: "inline-block", width: "50px", height: "26px" }}>
                        <input
                            type="checkbox"
                            checked={useNeural}
                            onChange={() => setUseNeural(!useNeural)}
                            style={{ opacity: 0, width: 0, height: 0 }}
                        />
                        <span style={{
                            position: "absolute",
                            cursor: "pointer",
                            top: 0, left: 0, right: 0, bottom: 0,
                            backgroundColor: useNeural ? "#3b82f6" : "#ccc",
                            transition: ".4s",
                            borderRadius: "34px"
                        }}>
                            <span style={{
                                position: "absolute",
                                content: '""',
                                height: "18px",
                                width: "18px",
                                left: useNeural ? "28px" : "4px",
                                bottom: "4px",
                                backgroundColor: "white",
                                transition: ".4s",
                                borderRadius: "50%"
                            }}></span>
                        </span>
                    </label>
                    <span style={{ fontSize: "14px", fontWeight: "600", color: useNeural ? "#3b82f6" : "#666" }}>Neural (Human-like)</span>
                </div>

                <div style={{ position: "relative", display: "inline-block" }}>
                    <button
                        onClick={isRecording ? stopRecording : startRecording}
                        style={{
                            padding: "18px 40px",
                            fontSize: "20px",
                            fontWeight: "700",
                            backgroundColor: isRecording ? "#ef4444" : "#10b981",
                            color: "white",
                            border: "none",
                            borderRadius: "100px",
                            cursor: "pointer",
                            transition: "all 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
                            boxShadow: isRecording
                                ? "0 0 20px rgba(239, 68, 68, 0.4)"
                                : "0 10px 25px rgba(16, 185, 129, 0.3)",
                            transform: isRecording ? "scale(1.05)" : "scale(1)",
                        }}
                    >
                        {isRecording ? "Stop Recording" : "Start Transcribing"}
                    </button>
                    {isRecording && (
                        <span style={{
                            position: "absolute",
                            top: "-10px",
                            right: "-10px",
                            width: "20px",
                            height: "20px",
                            background: "red",
                            borderRadius: "50%",
                            animation: "pulse 1.5s infinite"
                        }}></span>
                    )}
                </div>

                <style>{`
                    @keyframes pulse {
                        0% { transform: scale(0.95); opacity: 0.9; }
                        70% { transform: scale(1.1); opacity: 0.3; }
                        100% { transform: scale(0.95); opacity: 0.9; }
                    }
                `}</style>

                <div
                    style={{
                        marginTop: "40px",
                        padding: "30px",
                        border: "1px solid #e2e8f0",
                        borderRadius: "20px",
                        minHeight: "200px",
                        backgroundColor: "#ffffff",
                        textAlign: "left",
                        position: "relative"
                    }}
                >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
                        <h3 style={{ margin: 0, color: "#1e293b", fontSize: "18px", fontWeight: "700" }}>Transcription Result</h3>
                        {transcript && (
                            <button
                                onClick={handleSpeak}
                                disabled={isSynthesizing}
                                style={{
                                    padding: "10px 24px",
                                    backgroundColor: isSynthesizing ? "#cbd5e1" : "#3b82f6",
                                    color: "white",
                                    border: "none",
                                    borderRadius: "12px",
                                    cursor: isSynthesizing ? "default" : "pointer",
                                    fontWeight: "700",
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "8px",
                                    transition: "0.2s"
                                }}
                            >
                                {isSynthesizing ? "⏳ Synthesizing..." : "🔊 Play Audio"}
                            </button>
                        )}
                    </div>
                    <textarea
                        value={transcript}
                        onChange={(e) => setTranscript(e.target.value)}
                        placeholder="Your spoken words will appear here, or type something to test the neural voice..."
                        style={{
                            width: "100%",
                            minHeight: "120px",
                            fontSize: "18px",
                            color: "#334155",
                            lineHeight: "1.7",
                            padding: "15px",
                            border: "1px solid #f1f5f9",
                            borderRadius: "12px",
                            backgroundColor: "#f8fafc",
                            resize: "vertical",
                            boxSizing: "border-box",
                            fontFamily: "Inter, sans-serif",
                            outline: "none"
                        }}
                    />
                </div>
            </div>
        </div>
    );
}

export default App;