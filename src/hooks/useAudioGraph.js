import { useCallback, useEffect, useRef, useState } from 'react';

const presets = {
  flat: [0, 0, 0],
  warm: [3, 1, -2],
  vocal: [-2, 4, 1],
  bass: [6, 0, -1],
};

function tune(graph, preset) {
  const levels = presets[preset];
  const now = graph.context.currentTime;
  graph.filters.forEach((node, i) => node.gain.setTargetAtTime(levels[i], now, 0.018));
  // Leave headroom for boosts and ramp changes to avoid audible clicks.
  graph.trim.gain.setTargetAtTime(10 ** (-Math.max(0, ...levels) / 20), now, 0.018);
}

function dispose(graph) {
  if (!graph) return;
  graph.source?.disconnect();
  graph.context.close().catch(() => {});
}

export default function useAudioGraph(audioRef, enabled) {
  const current = useRef(null);
  const [eq, select] = useState('flat');
  const [analyser, setAnalyser] = useState(null);
  const [failed, setFailed] = useState(false);
  const Context = typeof window === 'undefined' ? null : window.AudioContext || window.webkitAudioContext;
  const eqAvailable = enabled && !!Context && !failed;

  useEffect(() => {
    const audio = audioRef.current;
    if (!enabled) setAnalyser(null);
    return () => {
      // React Strict Mode can replay effects on the same DOM node. A media
      // element can only be attached to a single MediaElementAudioSourceNode.
      queueMicrotask(() => {
        if (audio !== audioRef.current && audio === current.current?.audio) {
          dispose(current.current);
          current.current = null;
        }
      });
    };
  }, [audioRef, enabled]);

  useEffect(() => {
    if (current.current?.source) tune(current.current, eq);
  }, [eq, analyser]);

  // Called synchronously from the play gesture, before any dynamic imports.
  const activate = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !eqAvailable) return;
    function disable() {
      dispose(current.current);
      current.current = null;
      setFailed(true);
      setAnalyser(null);
    }
    try {
      if (current.current?.audio !== audio) {
        dispose(current.current);
        current.current = { audio, context: new Context() };
      }
      const graph = current.current;
      const { context } = graph;
      function connect() {
        // Never route sound into an inactive context. Leave native playback
        // intact when the OS disallows Web Audio outside a user gesture.
        if (graph !== current.current || audio !== audioRef.current ||
            graph.source || context.state !== 'running') return;
        const bands = [['lowshelf', 150], ['peaking', 1700], ['highshelf', 6500]];
        graph.filters = bands.map(([type, hz]) => {
          const filter = context.createBiquadFilter();
          filter.type = type;
          filter.frequency.value = hz;
          return filter;
        });
        graph.trim = context.createGain();
        const meter = context.createAnalyser();
        meter.fftSize = 2048;
        meter.smoothingTimeConstant = 0.8;
        graph.filters.reduce((node, filter) => node.connect(filter), graph.trim)
          .connect(meter).connect(context.destination);
        graph.source = context.createMediaElementSource(audio);
        graph.source.connect(graph.trim);
        setAnalyser(meter);
      }
      if (context.state === 'running') connect();
      else context.resume().then(connect).catch(() => {
        if (current.current === graph && !graph.source) disable();
      });
    } catch {
      disable();
    }
  }, [Context, audioRef, eqAvailable]);

  return { eq, setEq: select, analyser: eqAvailable ? analyser : null, eqAvailable, activate };
}
