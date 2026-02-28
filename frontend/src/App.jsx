import React, { useState, useRef } from "react";
import FocusChecker from "./FocusChecker";

function App() {
    const [isFocused, setIsFocused] = useState(false);
    const [isRecording, setIsRecording] = useState(false);
    const [transcript, setTranscript] = useState("");
    const [status, setStatus] = useState("Idle. Click start and speak.");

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

    return (
        <div
            style={{
                minHeight: "100vh",
                background: "#f5f7fb",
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
                    borderRadius: "16px",
                    padding: "30px",
                    boxShadow: "0 10px 30px rgba(0,0,0,0.08)",
                    textAlign: "center",
                }}
            >
                <h1 style={{ marginBottom: "10px", color: "#111", fontSize: "28px" }}>
                    Speech to Text Converter
                </h1>

                <p style={{ color: "#666", marginBottom: "20px" }}>
                    Status: <strong>{status}</strong>
                </p>

                <FocusChecker onFocusChange={setIsFocused} />

                <button
                    onClick={isRecording ? stopRecording : startRecording}
                    disabled={!isFocused}
                    style={{
                        padding: "14px 28px",
                        fontSize: "18px",
                        fontWeight: "600",
                        backgroundColor: isRecording ? "#ef4444" : "#22c55e",
                        color: "white",
                        border: "none",
                        borderRadius: "10px",
                        cursor: "pointer",
                        transition: "0.3s",
                        opacity: isFocused ? 1 : 0.5,
                        boxShadow: "0 6px 14px rgba(0,0,0,0.15)",
                    }}
                >
                    {isRecording ? "Stop Recording" : "Start Recording"}
                </button>

                {!isFocused && <p style={{ color: 'red', marginTop: '10px', fontSize: '14px' }}>Look at the screen to enable recording!</p>}

                <div
                    style={{
                        marginTop: "30px",
                        padding: "20px",
                        border: "2px dashed #3b82f6",
                        borderRadius: "12px",
                        minHeight: "150px",
                        backgroundColor: "#f9fafb",
                        textAlign: "left",
                    }}
                >
                    <h3 style={{ marginTop: 0, color: "#111" }}>Transcribed Text:</h3>
                    <p style={{ fontSize: "20px", color: "#333", lineHeight: "1.6" }}>
                        {transcript || "Your converted speech text will appear here..."}
                    </p>
                </div>
            </div>
        </div>
    );
}

export default App;