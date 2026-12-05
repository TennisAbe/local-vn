import examplesByCharacter from './dialogue-examples.json' with { type: 'json' };
import { characterProfile, dialogueCheck } from './characters.js';
import { hasIntimateCue } from './story-style.js';

export function dialogueExamplesFor(id) {
  return Object.hasOwn(examplesByCharacter, id) ? examplesByCharacter[id] : [];
}

export function selectDialogueExamples(id, character, source, protagonist, input, { intimate = false } = {}) {
  const profile = characterProfile(character);
  const original = characterProfile(source ?? character);
  const formerAddress = profile.address !== original.address ? original.address.normalize('NFKC') : '';
  const check = dialogueCheck(character, protagonist);
  const latest = input.map(({ text }) => text).join('\n').normalize('NFKC');

  const ranked = dialogueExamplesFor(id)
    .filter(([, , text]) => !check(text) && (!formerAddress || !text.normalize('NFKC').includes(formerAddress)))
    .map(([scene, keywords, text]) => ({
      scene,
      text,
      score: Math.max(0, ...keywords.split('/').filter(word => word && latest.includes(word)).map(word => word.length))
        + (intimate && hasIntimateCue(keywords) ? 4 : 0),
    }))
    .sort((left, right) => right.score - left.score);
  const relevant = ranked[0]?.score ? ranked.filter(({ score }) => score > 0) : ranked;
  return relevant
    .slice(0, 3)
    .map(({ scene, text }) => ({ scene, text }));
}
