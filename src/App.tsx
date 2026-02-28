import { useState, useRef, useEffect, useCallback } from 'react';
import './App.css';

interface SavedLoop {
  id: number;
  name: string;
  buffer: AudioBuffer;
}

function App() {
  const [status, setStatus] = useState('Ready (Click Record to start mic)');
  const [isRecording, setIsRecording] = useState(false);
  const [isLooping, setIsLooping] = useState(false);
  const [hasBuffer, setHasBuffer] = useState(false);
  const [savedLoops, setSavedLoops] = useState<SavedLoop[]>([]);
  const [loopVolume, setLoopVolume] = useState(2.0);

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
  const savedLoopSourcesRef = useRef<Map<number, AudioBufferSourceNode>>(
    new Map()
  );

  // Playback chain (lets us boost quiet recordings safely)
  const masterGainRef = useRef<GainNode | null>(null);
  const masterCompressorRef = useRef<DynamicsCompressorNode | null>(null);
  const playbackAnalyserRef = useRef<AnalyserNode | null>(null);

  // Canvas Ref
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const initAudio = useCallback(async () => {
    if (!audioContextRef.current) {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      audioContextRef.current = new AudioContextClass({
        latencyHint: 'interactive',
      });
    }

    // Ensure master playback chain exists
    if (audioContextRef.current && !masterGainRef.current) {
      const ctx = audioContextRef.current;
      const gain = ctx.createGain();
      gain.gain.value = loopVolume;

      // Playback analyser sits in the output chain so the waveform always works while looping.
      const playbackAnalyser = ctx.createAnalyser();
      playbackAnalyser.fftSize = 2048;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 24;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.25;

      gain.connect(playbackAnalyser);
      playbackAnalyser.connect(compressor);
      compressor.connect(ctx.destination);

      masterGainRef.current = gain;
      masterCompressorRef.current = compressor;
      playbackAnalyserRef.current = playbackAnalyser;
    }

    if (audioContextRef.current.state === 'suspended') {
      await audioContextRef.current.resume();
    }
    return audioContextRef.current;
  }, [loopVolume]);

  useEffect(() => {
    if (masterGainRef.current) {
      masterGainRef.current.gain.value = loopVolume;
    }
  }, [loopVolume]);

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
    source.connect(masterGainRef.current ?? ctx.destination);

    loopSourceRef.current = source;
    source.start(0);

    // Visualize playback output - set analyser BEFORE starting visualizer
    if (playbackAnalyserRef.current) {
      analyserRef.current = playbackAnalyserRef.current;
    }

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

      // Normalize: find peak and scale to ~0.9 max to use full dynamic range
      let peak = 0;
      for (let i = 0; i < channelData.length; i++) {
        const abs = Math.abs(channelData[i]);
        if (abs > peak) peak = abs;
      }
      if (peak > 0.001) {
        const normalizeFactor = 0.9 / peak;
        console.log('Normalizing audio: peak was', peak.toFixed(4), ', boosting by', normalizeFactor.toFixed(2) + 'x');
        for (let i = 0; i < channelData.length; i++) {
          channelData[i] *= normalizeFactor;
        }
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

      // Important for instruments: disable WebRTC voice processing that can cause
      // warble/time-stretching ("slow" sound), pumping, and distortion.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      setStatus('Recording...');
      mediaStreamRef.current = stream;

      // Helpful debug info (visible in devtools) if something still sounds off.
      const track = stream.getAudioTracks()[0];
      if (track) {
        console.log('Mic settings:', track.getSettings());
        console.log('AudioContext sampleRate:', ctx.sampleRate);
      }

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
  }, [drawVisualizer, initAudio]);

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

  const saveLoop = useCallback(() => {
    if (!recordedBufferRef.current) return;

    const newLoop: SavedLoop = {
      id: Date.now(),
      name: `Loop ${savedLoops.length + 1}`,
      buffer: recordedBufferRef.current,
    };

    setSavedLoops((prev) => [...prev, newLoop]);
    setStatus(`Saved ${newLoop.name}`);
  }, [savedLoops.length]);

  const playSavedLoop = useCallback((loop: SavedLoop) => {
    const ctx = audioContextRef.current;
    if (!ctx) return;

    // If already playing this loop, stop it
    if (savedLoopSourcesRef.current.has(loop.id)) {
      const source = savedLoopSourcesRef.current.get(loop.id);
      try {
        source?.stop();
      } catch {
        /* ignore */
      }
      savedLoopSourcesRef.current.delete(loop.id);
      // Force re-render to update specific button state if we tracked it per loop
      // For now we just use generic re-render from state change if any.
      // Since we don't store "isPlaying" in state for each loop, UI won't update automatically.
      // We should ideally persist playback state.
      // Let's just create a playing set
      setSavedLoops((prev) => [...prev]); // trigger render
      return;
    }

    const source = ctx.createBufferSource();
    source.buffer = loop.buffer;
    source.loop = true;
    source.connect(masterGainRef.current ?? ctx.destination);
    source.start(0);

    // Visualize playback output
    if (playbackAnalyserRef.current) {
      analyserRef.current = playbackAnalyserRef.current;
      if (animationIdRef.current) cancelAnimationFrame(animationIdRef.current);
      drawVisualizer();
    }

    savedLoopSourcesRef.current.set(loop.id, source);
    source.onended = () => {
      savedLoopSourcesRef.current.delete(loop.id);
      setSavedLoops((prev) => [...prev]); // trigger render
    };
    setSavedLoops((prev) => [...prev]); // trigger render
  }, [drawVisualizer]);

  const isSavedLoopPlaying = useCallback((id: number) => {
    return savedLoopSourcesRef.current.has(id);
  }, []);

  const PlayButton = ({
    loopId,
    onClick,
  }: {
    loopId: number;
    onClick: () => void;
  }) => {
    // Accessing ref in render is bad practice but we force update parent anyway.
    // Better to just let parent pass boolean.
    // But parent (map loop) doesn't know either unless we track state.
    // Let's just suppress the lint rule here effectively or accept it
    // because we trigger re-renders on savedLoops array update which happens on play/stop.
    // However, we need to read it.
    const playing = isSavedLoopPlaying(loopId);
    return (
      <button
        onClick={onClick}
        style={{
          marginRight: '10px',
          backgroundColor: playing ? '#1b5e20' : '#444',
        }}
      >
        {playing ? 'Stop' : 'Play'}
      </button>
    );
  };

  const deleteSavedLoop = (id: number) => {
    if (savedLoopSourcesRef.current.has(id)) {
      try {
        savedLoopSourcesRef.current.get(id)?.stop();
      } catch {
        /* ignore */
      }
      savedLoopSourcesRef.current.delete(id);
    }
    setSavedLoops((prev) => prev.filter((l) => l.id !== id));
  };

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

        <button onClick={saveLoop} disabled={!hasBuffer}>
          Save Loop
        </button>

        <label style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span style={{ fontSize: '0.95rem', color: '#ddd' }}>Loop Volume</span>
          <input
            type="range"
            min={0}
            max={3}
            step={0.01}
            value={loopVolume}
            onChange={(e) => setLoopVolume(Number(e.target.value))}
            style={{ width: '160px' }}
          />
          <span style={{ width: '3ch', textAlign: 'right', color: '#ddd' }}>
            {loopVolume.toFixed(2)}
          </span>
        </label>
      </div>

      <canvas ref={canvasRef} width={800} height={200} />

      <div className="status">{status}</div>

      {savedLoops.length > 0 && (
        <div style={{ marginTop: '30px', width: '100%', maxWidth: '600px' }}>
          <h3>Saved Loops Library</h3>
          <ul style={{ listStyle: 'none', padding: 0 }}>
            {savedLoops.map((loop) => (
              <li
                key={loop.id}
                style={{
                  background: '#333',
                  margin: '10px 0',
                  padding: '10px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  borderRadius: '4px',
                }}
              >
                <span>{loop.name}</span>
                <div>
                  <PlayButton
                    loopId={loop.id}
                    onClick={() => playSavedLoop(loop)}
                  />
                  <button
                    onClick={() => deleteSavedLoop(loop.id)}
                    style={{ backgroundColor: '#d32f2f' }}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default App;
