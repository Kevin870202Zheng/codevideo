import { styleStats, styleList, styleRead } from '../src/styles.js';

const stats = await styleStats();
console.log(JSON.stringify(stats, null, 2));
const empty = (await styleList({ availableOnly: false, limit: 341 })).items.filter(s => !s.available);
console.log('empty templates:', empty.map(s => s.id).join(', ') || 'none');
const z = await styleRead('Z1');
console.log('Z1 prompt chars:', z.promptTemplate.length, 'still:', !!z.stillPath);
