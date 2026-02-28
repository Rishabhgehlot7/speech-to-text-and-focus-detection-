import React, { useEffect, useRef, useState } from 'react';
import * as faceLandmarksDetection from '@tensorflow-models/face-landmarks-detection';
import * as tf from '@tensorflow/tfjs-core';
// Register WebGL backend.
import '@tensorflow/tfjs-backend-webgl';

const FocusChecker = ({ onFocusChange }) => {
    const [isFocused, setIsFocused] = useState(false);
    const [modelLoading, setModelLoading] = useState(true);

    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const detectorRef = useRef(null);
    const requestRef = useRef(null);
    const noFocusTimer = useRef(null);
    const blurTimerRef = useRef(null);

    // Initialize TFJS and Camera
    useEffect(() => {
        let stream = null;
        const initCameraAndModel = async () => {
            try {
                // Ensure tfjs is ready
                await tf.setBackend('webgl');
                await tf.ready();

                // Load the MediaPipe Face Mesh model via WASM Backend
                const model = faceLandmarksDetection.SupportedModels.MediaPipeFaceMesh;
                const detectorConfig = {
                    runtime: 'mediapipe',           // Changed to mediapipe from tfjs
                    solutionPath: 'https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh',
                    refineLandmarks: true,          // Important for eye tracking
                    maxFaces: 1                     // Optimization for single user
                };

                console.log('Loading Face Model via MediaPipe WASM...');
                detectorRef.current = await faceLandmarksDetection.createDetector(model, detectorConfig);
                setModelLoading(false);
                console.log('✅ Face Model Loaded via MediaPipe WASM!');

                // Start WebCam
                stream = await navigator.mediaDevices.getUserMedia({
                    video: { width: 640, height: 480 } // Keep resolution manageable for performance
                });

                if (videoRef.current) {
                    videoRef.current.srcObject = stream;
                    videoRef.current.onloadedmetadata = () => {
                        videoRef.current.play();
                        // Start tracking loop once video is playing
                        requestRef.current = requestAnimationFrame(detectFace);
                    };
                }

            } catch (err) {
                console.error("Camera or Model Error: ", err);
                // alert removed as per user request to remove all native alerts
            }
        };

        initCameraAndModel();

        return () => {
            // Cleanup on unmount
            if (requestRef.current) cancelAnimationFrame(requestRef.current);
            if (stream) stream.getTracks().forEach(track => track.stop());
            if (noFocusTimer.current) clearTimeout(noFocusTimer.current);
            if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
        };
    }, []);

    // Frame-by-frame detection loop
    const detectFace = async () => {
        if (!videoRef.current || !detectorRef.current || !canvasRef.current) return;

        const triggerFocus = () => {
            // Clear the "looking away" timer if one was started
            if (blurTimerRef.current) {
                clearTimeout(blurTimerRef.current);
                blurTimerRef.current = null;
            }
            handleFocusChange(true);
        };

        const triggerBlur = () => {
            // Start a 2-second timer. If not interrupted, report focus lost
            if (!blurTimerRef.current) {
                blurTimerRef.current = setTimeout(() => {
                    handleFocusChange(false);
                }, 1000);
            }
        };

        try {
            const faces = await detectorRef.current.estimateFaces(videoRef.current);
            const ctx = canvasRef.current.getContext('2d');

            // Match canvas size to video size
            const videoW = videoRef.current.videoWidth;
            const videoH = videoRef.current.videoHeight;
            canvasRef.current.width = videoW;
            canvasRef.current.height = videoH;

            // Clear previous drawing
            ctx.clearRect(0, 0, videoW, videoH);

            // If no face found -> Lost Focus
            if (faces.length === 0) {
                triggerBlur();
            } else {

                // Setup styles
                ctx.fillStyle = '#00ff9d';
                ctx.strokeStyle = '#00ff9d';
                ctx.lineWidth = 1;

                // Draw each keypoint at its raw video coordinate
                // Since canvas uses object-fit: cover AND has the same height/width as video,
                // the browser will scale coordinates perfectly for us.
                faces[0].keypoints.forEach((keypoint) => {
                    ctx.beginPath();
                    ctx.arc(keypoint.x, keypoint.y, 1.5, 0, 2 * Math.PI);
                    ctx.fill();
                });
                // --- DRAWING LOGIC ENDS HERE ---

                // Determine if user is looking at the screen by estimating head pose.
                // We use facial keypoints to check if the head is turned left/right or up/down
                const keypoints = faces[0].keypoints;

                // keypoints[1] is the nose tip
                // keypoints[234] is the far left cheek edge
                // keypoints[454] is the far right cheek edge
                const nose = keypoints[1];
                const leftCheek = keypoints[234];
                const rightCheek = keypoints[454];

                if (nose && leftCheek && rightCheek) {
                    const leftDist = Math.abs(nose.x - leftCheek.x);
                    const rightDist = Math.abs(nose.x - rightCheek.x);

                    // Ratio of distances: If ratio > 1.5 or < 0.6, face is turned sideways
                    // This is much stricter to catch slight head turns away from the screen
                    const horizontalRatio = leftDist / rightDist;
                    const isLookingSideways = horizontalRatio > 1.5 || horizontalRatio < 0.6;

                    // keypoints[10] is the top of the forehead
                    // keypoints[152] is the bottom of the chin
                    const top = keypoints[10];
                    const bottom = keypoints[152];
                    let isLookingUpOrDown = false;
                    let verticalRatio = 0;

                    if (top && bottom) {
                        const topDist = Math.abs(nose.y - top.y);
                        const bottomDist = Math.abs(nose.y - bottom.y);
                        verticalRatio = topDist / bottomDist;
                        // Relaxed vertical bounds so natural slight head tilts are allowed
                        // but sharp looking completely down/celing gets caught
                        isLookingUpOrDown = verticalRatio > 1.5 || verticalRatio < 0.65;
                    }

                    // Log the actual ratios every few frames (using Math.random for throttling logs)
                    if (Math.random() < 0.05) {
                        console.log(`[Gaze Debug] H-Ratio: ${horizontalRatio.toFixed(2)}, V-Ratio: ${verticalRatio.toFixed(2)} | sideways? ${isLookingSideways} | up/down? ${isLookingUpOrDown}`);
                    }

                    if (isLookingSideways || isLookingUpOrDown) {
                        triggerBlur(); // Face turned away
                    } else {
                        // Just make sure face isn't totally clipping off camera margins
                        const videoW = videoRef.current.videoWidth;
                        const videoH = videoRef.current.videoHeight;
                        const marginX = videoW * 0.15;
                        const marginY = videoH * 0.15;

                        if (nose.x > marginX && nose.x < videoW - marginX &&
                            nose.y > marginY && nose.y < videoH - marginY) {
                            triggerFocus(); // Looking straight!
                        } else {
                            triggerBlur(); // Face too close to edge
                        }
                    }
                } else {
                    triggerFocus(); // Fallback: face detected but no keypoints (rare)
                }
            }
        } catch (e) {
            console.warn("Detection warning: ", e);
        }

        // Keep loop running
        requestRef.current = requestAnimationFrame(detectFace);
    };

    const handleFocusChange = (focused) => {
        setIsFocused((prevFocus) => {
            if (focused !== prevFocus) {
                if (onFocusChange) onFocusChange(focused);
            }
            return focused;
        });

        // We removed the javascript window.alert entirely as requested.
        // We still keep a tiny delay if we want to add a UI-only warning state later,
        // but for now it's just visually handled by the React state.
        if (!focused) {
            if (!noFocusTimer.current) {
                noFocusTimer.current = setTimeout(() => {
                    console.log('User has been distracted for 4 seconds.');
                }, 4000);
            }
        } else {
            if (noFocusTimer.current) {
                clearTimeout(noFocusTimer.current);
                noFocusTimer.current = null;
            }
        }
    };

    return (
        <div style={{
            position: 'relative',
            zIndex: 100,
            background: 'rgba(0, 0, 0, 0.4)',
            color: 'white',
            padding: '20px',
            borderRadius: '15px',
            maxWidth: '600px',
            margin: '40px auto',
            textAlign: 'center',
            border: `4px solid ${isFocused ? '#00ff9d' : '#ff4d4f'}`,
            boxShadow: '0 0 20px rgba(0,0,0,0.5)',
            transition: 'all 0.4s ease',
        }}>
            <h2 style={{ margin: '0 0 15px' }}>
                👀 Focus Status:
                {modelLoading ? ' ⏳ Loading AI Model...' :
                    isFocused ? ' ✅ Focused' : ' 🚫 Focus Lost'}
            </h2>

            {!modelLoading && !isFocused && (
                <p style={{ fontSize: '1.3em', color: '#ffecb3', margin: 0 }}>
                    Please face the camera directly to resume.
                </p>
            )}

            {/* Background absolute video feed so user can see themself */}
            <video
                ref={videoRef}
                style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    width: '100vw',
                    height: '100vh',
                    objectFit: 'cover',
                    zIndex: -999, // Behind UI completely
                    transform: 'scaleX(-1)', // Mirror image looks natural to users
                }}
                muted
                playsInline
            />

            {/* Canvas overlay to draw the face mesh/dots */}
            <canvas
                ref={canvasRef}
                style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    width: '100vw',
                    height: '100vh',
                    objectFit: 'cover',
                    zIndex: -998, // Just above the video, but behind UI
                    transform: 'scaleX(-1)', // Match video mirroring
                    pointerEvents: 'none' // Clicks should pass through
                }}
            />
        </div>
    );
};

export default FocusChecker;