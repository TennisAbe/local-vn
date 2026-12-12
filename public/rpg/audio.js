const music = ['forest', 'ruins', 'battle', 'boss'];
const effects = ['slash', 'cast', 'hit', 'weak', 'guard', 'heal', 'encounter', 'steps', 'treasure', 'victory', 'defeat',
  'homura-charge', 'homura-flare', 'homura-impact', 'homura-chain', 'homura-ward', 'homura-dragon'];
const files = new Map([
  ...music.map(name => [name, name + '.mp3']),
  ...effects.map(name => [name, name + '.wav']),
]);

export const audioFiles = [...files.values()];
export const audioSaveKey = 'noctalith:rpg:audio';
const defaults = { music: 52, effects: 64, muted: false };
const fadeTime = .45;

function volume(input, fallback) {
  return Number.isFinite(input) ? Math.round(Math.max(0, Math.min(100, input))) : fallback;
}

export function audioSettings(raw) {
  try {
    const saved = JSON.parse(raw);
    return {
      music: volume(saved?.music, defaults.music),
      effects: volume(saved?.effects, defaults.effects),
      muted: saved?.muted === true,
    };
  } catch {
    return { ...defaults };
  }
}

export function createAudio() {
  let raw;
  try { raw = localStorage.getItem(audioSaveKey); } catch {}
  const settings = audioSettings(raw);
  let context;
  let musicBus;
  let effectBus;
  let desiredTrack = null;
  let currentTrack;
  let version = 0;
  let unlocked = false;
  let pending;
  let effectsOnly = false;
  const buffers = new Map();

  const musicLevel = () => effectsOnly || settings.muted ? 0 : settings.music / 100;

  function mix() {
    if (!context) return;
    const now = context.currentTime;
    musicBus.gain.setTargetAtTime(musicLevel(), now, .03);
    effectBus.gain.setTargetAtTime(settings.muted ? 0 : settings.effects / 100, now, .03);
  }

  function load(name) {
    if (!buffers.has(name)) {
      const file = files.get(name);
      const decoded = fetch('/rpg/audio/' + file).then(response => {
        if (!response.ok) throw new Error('Audio unavailable');
        return response.arrayBuffer();
      }).then(data => context.decodeAudioData(data)).catch(error => {
        buffers.delete(name);
        throw error;
      });
      buffers.set(name, decoded);
    }
    return buffers.get(name);
  }

  function source(buffer, destination) {
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(destination);
    return node;
  }

  function fadeOut() {
    if (!currentTrack) return;
    const now = context.currentTime;
    const { level, node } = currentTrack;
    level.gain.cancelScheduledValues(now);
    level.gain.setValueAtTime(level.gain.value, now);
    level.gain.linearRampToValueAtTime(0, now + fadeTime);
    node.stop(now + fadeTime);
    currentTrack = null;
  }

  async function switchTrack() {
    const request = ++version;
    if (!unlocked || desiredTrack === currentTrack?.name) return;
    if (!desiredTrack) {
      fadeOut();
      return;
    }
    const name = desiredTrack;
    try {
      const buffer = await load(name);
      if (request !== version) return;
      fadeOut();
      const now = context.currentTime;
      const level = context.createGain();
      level.gain.setValueAtTime(0, now);
      level.gain.linearRampToValueAtTime(1, now + fadeTime);
      level.connect(musicBus);
      const node = source(buffer, level);
      node.loop = true;
      node.onended = () => level.disconnect();
      node.start();
      currentTrack = { name, node, level };
    } catch {
      // A failed audio request should not interrupt the game.
    }
  }

  async function unlock() {
    if (unlocked || document.hidden) return;
    if (pending) return pending;
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        musicBus = context.createGain();
        effectBus = context.createGain();
        musicBus.gain.value = musicLevel();
        effectBus.gain.value = settings.muted ? 0 : settings.effects / 100;
        const output = context.createDynamicsCompressor();
        output.threshold.value = -12;
        output.ratio.value = 4;
        musicBus.connect(output);
        effectBus.connect(output);
        output.connect(context.destination);
      }
      pending = context.resume();
      await pending;
      if (context.state !== 'running') return;
      unlocked = true;
      void switchTrack();
      for (const name of effects) load(name).catch(() => {});
    } catch {
      // Keep the next user gesture available if playback is blocked.
    } finally {
      pending = null;
    }
  }

  function visibility() {
    if (!unlocked) return;
    const request = document.hidden ? context.suspend() : context.resume();
    request.catch(() => {});
  }

  return {
    unlock,
    visibility,
    settings: () => ({ ...settings }),
    effectsOnly(value) {
      effectsOnly = value;
      mix();
    },
    update(values) {
      settings.music = volume(values.music, settings.music);
      settings.effects = volume(values.effects, settings.effects);
      settings.muted = values.muted ?? settings.muted;
      mix();
      try { localStorage.setItem(audioSaveKey, JSON.stringify(settings)); } catch {}
    },
    track(name) {
      if (desiredTrack === name || (name !== null && !music.includes(name))) return;
      desiredTrack = name;
      void switchTrack();
    },
    async play(name) {
      const started = performance.now();
      try {
        if (pending) await pending;
        if (!unlocked || settings.muted || settings.effects === 0 || document.hidden || !effects.includes(name)) return;
        const buffer = await load(name);
        if (!document.hidden && performance.now() - started < 350) source(buffer, effectBus).start();
      } catch {
        // The current turn continues even if an effect cannot be decoded.
      }
    },
  };
}
