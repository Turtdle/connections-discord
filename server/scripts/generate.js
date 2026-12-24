// Ask Claude for a puzzle and print it, without saving anything. Quick way to eyeball quality / check Bedrock access.
//   npm run generate -w server            (uses ../.env.dev)
import { generatePuzzle } from '../generate.js';

const no = Number(process.argv[2]) || 999;
const p = await generatePuzzle({ no, date: new Date().toISOString().slice(0, 10) });
console.log(`model: ${p.model}`);
for (const g of p.groups) console.log(`${['🟨', '🟩', '🟦', '🟪'][g.level]} ${g.name}: ${g.words.join(', ')}`);
