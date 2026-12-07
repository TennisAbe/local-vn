import { readFile } from 'node:fs/promises';

const relatedTerms = {
  オルタパレス: ['古書庫', 'ミカドの自室', '三つの世界', '狭間', '世界間', '時間の流れ'],
  八星剣: ['軍団長', '副官', '各軍団', '八星剣'],
  現代世界: ['現代日本', '日本に戻', '東京', '現代の'],
  異世界: ['異世界', '世界間'],
  イングラシア王国: ['王都', 'イングラシア'],
  魔力: ['マナ', '魔力制御'],
  魔法: ['属性', '魔法属性'],
  魔剣士: ['魔剣', '武器に魔力'],
  国立イングラシア魔法学園: ['魔法学園', '学園の授業'],
  武神祭: ['順位決定戦', '本戦トーナメント'],
  十傑: ['上位十名', '十傑第二席'],
};
const normalize = text => text.normalize('NFKC').toLowerCase();

export async function loadWorldLore(path) {
  const source = await readFile(path, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const sections = source.replace(/^\uFEFF/u, '').split(/^\s*#{1,6}[ \t]*([^#\r\n]+?)[ \t]*#*[ \t]*\r?$/mu);
  const result = [];
  for (let i = 1; i + 1 < sections.length; i += 2) {
    const title = sections[i].trim();
    const text = sections[i + 1].trim();
    if (title && text) result.push({ title, text });
  }
  return result;
}

export function selectWorldLore(sections, scene, input, previousScene) {
  const latest = normalize(input.map(block => block.text).join('\n'));
  const place = previousScene?.place === scene.place ? '' : normalize(scene.place ?? '');
  return sections.map(section => {
    const { title } = section;
    const terms = [title, ...(Object.hasOwn(relatedTerms, title) ? relatedTerms[title] : [])].map(normalize);
    const match = terms.reduce((best, term) => Math.max(best,
      latest.includes(term) ? 20 + term.length : place.includes(term) ? 1 + term.length : 0), 0);
    return { ...section, match };
  }).filter(section => section.match).sort((a, b) => b.match - a.match).slice(0, 2)
    .map(({ title, text }) => ({ title, text: text.length > 800 ? text.slice(0, 800) + '…' : text }));
}
