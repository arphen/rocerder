import { useState, useRef, useEffect, useCallback } from 'react';
import './App.css';

function App() {
  const [status, setStatus] = useState('Ready (Click Record to start mic)');
  const [isRecording, setIsRecording] = useState(false);
  const [isLooping, setIsLooping] = useState(false);
  const [hasBuffer, setHasBuffer] = useState(false);

  // Audio Context Refs
  const audioContextRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const recorderNodeRef = useRef<ScriptProcessorNode | null>(null);
  const loopSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const audioChunksRef = useRef<Float32Array[]>([]);
  const recordedBufferRef = useRef<AudioBuffer | null>(null);
  const animationIdRef = useRef<number | null>(null);

  // Canvas Ref
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const initAudio = async () => {
    if (!audioContextRef.current) {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      audioContextRef.current = new AudioContextClass();
    }
    if (audioContextRef.current.state === 'suspended') {
      await audioContextRef.current.resume();
    }
    return audioContextRef.current;
  };

  const drawVisualizer = useCallback(() => {
    function draw() {
      if (!canvasRef.current || !analyserRef.current) return;
      const canvas = canvasRef.current;
      const canvasCtx = canvas.getContext('2d');
      if (!canvasCtx) return;

      const analyser = analyserRef.current;
      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);
      analyser.getByteTimeDomainData(dataArray);

      canvasCtx.fillStyle = 'rgb(20, 20, 20)';
      canvasCtx.fillRect(0, 0, canvas.width, canvas.height);

      canvasCtx.lineWidth = 2;
      canvasCtx.strokeStyle = 'rgb(0, 255, 0)';
      canvasCtx.beginPath();

      const sliceWidth = (canvas.width * 1.0) / bufferLength;
      let x = 0;

      for (let i = 0; i < bufferLength; i++) {
        const v = dataArray[i] / 128.0;
        const y = (v * canvas.height) / 2;

        if (i === 0) {
          canvasCtx.moveTo(x, y);
        } else {
          canvasCtx.lineTo(x, y);
        }

        x += sliceWidth;
      }

      canvasCtx.lineTo(canvas.width, canvas.height / 2);
      canvasCtx.stroke();

      animationIdRef.current = requestAnimationFrame(draw);
    }
    draw();
  }, []);

  const startLooping = useCallback(() => {
    const ctx = audioContextRef.current;
    const buffer = recordedBufferRef.current;
    if (!buffer || !ctx) return;

    if (loopSourceRef.current) {
      try {
        loopSourceRef.current.stop();
      } catch {
        /* ignore */
      }
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(ctx.destination);

    // Connect to visualiser
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    analyserRef.current = analyser;

    loopSourceRef.current = source;
    source.start(0);

    setIsLooping(true);
    setStatus('Looping...');

    // Start visualizer
    if (animationIdRef.current) cancelAnimationFrame(animationIdRef.current);
    drawVisualizer();
  }, [drawVisualizer]);

  const stopRecording = useCallback(() => {
    // Logic relies on current state but since we call this from event, be careful.
    // We will trust the caller to check isRecording or use the ref logic if inside closure without deps.

    setIsRecording(false);

    // Stop media stream tracks
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    // Disconnect recorder
    if (recorderNodeRef.current) {
      recorderNodeRef.current.disconnect();
      recorderNodeRef.current = null;
    }
    if (sourceRef.current) {
      sourceRef.current.disconnect();
      sourceRef.current = null;
    }

    // Process chunks
    const ctx = audioContextRef.current;
    const chunks = audioChunksRef.current;

    if (ctx && chunks.length > 0) {
      const bufferLength = chunks.length * chunks[0].length;
      const buffer = ctx.createBuffer(1, bufferLength, ctx.sampleRate);
      const channelData = buffer.getChannelData(0);

      let offset = 0;
      for (let i = 0; i < chunks.length; i++) {
        channelData.set(chunks[i], offset);
        offset += chunks[i].length;
      }

      // Fade In/Out (Pop Fix)
      const fadeDuration = 0.01;
      const fadeSamples = Math.floor(fadeDuration * ctx.sampleRate);
      const totalSamples = channelData.length;

      if (totalSamples > fadeSamples * 2) {
        for (let i = 0; i < fadeSamples; i++) {
          channelData[i] *= i / fadeSamples;
        }
        for (let i = 0; i < fadeSamples; i++) {
          const index = totalSamples - fadeSamples + i;
          const factor = 1 - i / fadeSamples;
          channelData[index] *= factor;
        }
      }

      recordedBufferRef.current = buffer;
      setHasBuffer(true);
      console.log('Buffer created', buffer);

      // Start Playback
      startLooping();
    } else {
      setStatus('Stopped. No audio recorded.');
    }
  }, [startLooping]);

  const startRecording = useCallback(async () => {
    try {
      const ctx = await initAudio();
      setStatus('Requesting microphone...');

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      setStatus('Recording...');
      mediaStreamRef.current = stream;

      // Reset State
      audioChunksRef.current = [];
      recordedBufferRef.current = null;
      setHasBuffer(false);
      setIsRecording(true);
      setIsLooping(false);

      // Build Graph
      const source = ctx.createMediaStreamSource(stream);
      sourceRef.current = source;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyserRef.current = analyser;

      const recorder = ctx.createScriptProcessor(4096, 1, 1);
      recorderNodeRef.current = recorder;

      recorder.onaudioprocess = (e) => {
        const inputBuffer = e.inputBuffer;
        const inputData = inputBuffer.getChannelData(0);
        // Store copy
        audioChunksRef.current.push(new Float32Array(inputData));
      };

      source.connect(analyser);
      source.connect(recorder);

      const mute = ctx.createGain();
      mute.gain.value = 0;
      recorder.connect(mute);
      mute.connect(ctx.destination); // Pump the graph

      if (animationIdRef.current) cancelAnimationFrame(animationIdRef.current);
      drawVisualizer();
    } catch (err: unknown) {
      console.error(err);
      setStatus('Error: ' + (err instanceof Error ? err.message : String(err)));
    }
  }, [drawVisualizer]);

  const stopLoopPlayback = useCallback(() => {
    if (loopSourceRef.current) {
      try {
        loopSourceRef.current.stop();
      } catch {
        /* ignore */
      }
      loopSourceRef.current = null;
    }
    setIsLooping(false);
    setStatus('Paused. Press Space to Resume.');
  }, []);

  const clearLoop = useCallback(() => {
    if (loopSourceRef.current) {
      try {
        loopSourceRef.current.stop();
      } catch {
        /* ignore */
      }
      loopSourceRef.current = null;
    }

    recordedBufferRef.current = null;
    audioChunksRef.current = [];
    setHasBuffer(false);
    setIsLooping(false);
    setIsRecording(false); // Valid safety

    if (animationIdRef.current) cancelAnimationFrame(animationIdRef.current);
    if (canvasRef.current) {
      const ctx = canvasRef.current.getContext('2d');
      if (ctx) {
        ctx.fillStyle = 'black';
        ctx.fillRect(0, 0, canvasRef.current.width, canvasRef.current.height);
      }
    }

    setStatus('Cleared. Ready.');
  }, []);

  // Keyboard controls
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        // Resolve state from refs if possible or use functional updates,
        // but relying on closure variables is tricky if the effect doesn't update.
        // We included dependencies so effect should refresh.

        if (isRecording) {
          stopRecording();
        } else if (isLooping) {
          stopLoopPlayback();
        } else if (recordedBufferRef.current) {
          startLooping();
        } else {
          startRecording();
        }
      } else if (e.code === 'Escape') {
        e.preventDefault();
        clearLoop();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isRecording,
    isLooping,
    startRecording,
    stopRecording,
    startLooping,
    stopLoopPlayback,
    clearLoop,
  ]);

  return (
    <div
      className={`app-container ${isRecording ? 'recording' : ''} ${isLooping ? 'looping' : ''}`}
    >
      <h1>Guitar Looper (React)</h1>

      <div className="controls">
        <button
          onClick={() => !isRecording && startRecording()}
          disabled={isRecording || isLooping || hasBuffer}
          className={isRecording ? 'recording' : ''}
        >
          {isRecording ? 'Recording...' : 'Record (Space)'}
        </button>

        <button
          onClick={() => {
            if (isRecording) stopRecording();
            else if (isLooping) stopLoopPlayback();
            else if (hasBuffer) startLooping();
          }}
          disabled={!isRecording && !hasBuffer}
        >
          {isRecording
            ? 'Stop & Loop (Space)'
            : isLooping
              ? 'Pause Loop (Space)'
              : 'Resume Loop (Space)'}
        </button>

        <button
          onClick={clearLoop}
          disabled={!hasBuffer && !isRecording && !isLooping}
        >
          Clear (Esc)
        </button>
      </div>

      <canvas ref={canvasRef} width={800} height={200} />

      <div className="status">{status}</div>
    </div>
  );
}

export default App;
