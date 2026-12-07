export function speakersOnStage(blocks, canShow) {
  const visible = [];
  let lastSpeaker;
  for (const { kind, speaker } of blocks) {
    if (kind !== 'speech' || !canShow(speaker)) continue;
    if (!visible.includes(speaker)) {
      if (visible.length < 2) visible.push(speaker);
      else visible[visible.indexOf(lastSpeaker)] = speaker;
    }
    lastSpeaker = speaker;
  }
  return visible;
}
