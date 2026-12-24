// The daily puzzle: written by Claude Sonnet on Amazon Bedrock in two steps — pick the four categories
// (easy / medium / medium-hard / hard) first, then fill in the words — validated, with a bundled fallback so the
// game still rolls over if Bedrock is unavailable (or AI_GENERATE=0 in local dev).
//
// Prompts live in server/prompts/*.txt and can be overridden per deployment with AI_SYSTEM_PROMPT,
// AI_CATEGORIES_PROMPT and AI_WORDS_PROMPT (use literal \n for line breaks). Placeholders: {{no}} {{date}}
// {{avoid}} (past categories / hard mechanics / recent words), {{inspiration}} (four suggested domains),
// {{hardMechanic}} (today's suggested purple mechanic), {{shape}} (a mix nudge) and, in the words step, {{categories}}.
import { readFile } from 'node:fs/promises';
import { GROUPS, GROUP_SIZE, LEVELS, validatePuzzle } from './game.js';

const REGION = process.env.BEDROCK_REGION || process.env.AWS_REGION || 'us-west-2';
// Cross-region inference profile id (us. / global. prefix) — newer models aren't served on-demand by base id.
const MODEL = process.env.BEDROCK_MODEL || 'us.anthropic.claude-sonnet-5';
const EFFORT = process.env.AI_EFFORT || 'high';
export const enabled = process.env.AI_GENERATE !== '0';
// Structured outputs pin the JSON to our schema. If this Bedrock deployment rejects the parameter we fall back to
// asking for JSON in the prompt and parsing it leniently.
let structured = process.env.AI_STRUCTURED !== '0';

const DIFFICULTY = ['EASY', 'MEDIUM', 'MEDIUM-HARD', 'HARD'];

// Left alone, the model keeps reaching for the same few categories. Each puzzle gets three of these areas to draw
// from ({{inspiration}} in categories.txt), chosen by puzzle number so a day's nudge is stable across retries.
const DOMAINS = [
  'the kitchen and cooking', 'tools and the workshop', 'the garden', 'weather and seasons', 'the ocean and ships', 'birds', 'insects and bugs',
  'trees and flowers', 'the human body', 'medicine and the doctor\'s office', 'school subjects', 'the office', 'money and banking', 'the post and mail',
  'roads and driving', 'trains and travel', 'camping and hiking', 'the farm', 'the circus and the fair', 'card and board games (generic terms)',
  'chess', 'sewing and fabric', 'shoes and clothing', 'hats', 'furniture', 'architecture and buildings', 'bridges and roads', 'the night sky',
  'geology and rocks', 'rivers and lakes', 'mountains', 'deserts', 'the Arctic', 'ancient Rome and Greece', 'medieval life', 'pirates and sailing',
  'the alphabet and typography', 'punctuation and grammar', 'numbers and shapes', 'units of measure', 'the calendar', 'music theory (generic terms)',
  'musical instruments', 'dance styles (generic)', 'painting and art supplies', 'photography', 'baking and desserts', 'fruit and vegetables', 'herbs and spices',
  'cheese and dairy', 'bread', 'drinks (non-branded)', 'breakfast', 'the bathroom', 'the laundry', 'babies and childhood', 'the playground',
  'dogs and cats', 'horses', 'the zoo', 'the aquarium', 'reptiles', 'the dentist', 'eyes and vision', 'sleep and dreams', 'emotions', 'verbs of motion',
  'ways to speak', 'ways to walk', 'sounds and noises', 'smells', 'textures', 'opposites', 'things that come in pairs', 'things with wings',
  'things that spin', 'things that are hollow', 'things you can open', 'things you can lose', 'things you can throw', 'things you can break',
  'things that have teeth', 'things with faces', 'things with hands', 'things that are round', 'things that melt', 'things you fold', 'things you wind',
  'compound words', 'palindromes', 'contronyms', 'portmanteaus', 'words that precede or follow "house"', 'words hiding smaller words', 'silent letters',
  'words from other languages', 'collective nouns', 'idioms about the body', 'weights and scales', 'knots and rope',
  'coins and stamps', 'maps and navigation', 'fire and light', 'ice and snow', 'wind', 'the beach', 'the library', 'the theater stage (generic terms)',
  'the courtroom', 'the hospital', 'the airport', 'the hotel', 'the supermarket', 'the barbershop', 'the gym', 'ball games (generic terms)', 'swimming',
  'climbing', 'fishing', 'hunting and tracking', 'knives and blades', 'containers', 'fasteners', 'string and thread', 'paper and stationery', 'glass',
  'metals', 'gems and minerals', 'colors (beyond shades of one)', 'patterns and prints', 'time of day', 'planets and moons', 'clouds', 'volcanoes',
  'caves', 'islands', 'jungle and rainforest',
  'chemical elements and symbols', 'the periodic table', 'geometry and polygons', 'kinds of triangles and angles', 'algebra terms', 'calculus vocabulary',
  'SI units and prefixes', 'astronomy', 'the solar system', 'phases of matter and state changes', 'parts of a cell', 'the skeleton', 'organs and systems',
  'physics terms (force, energy, waves)', 'electricity and circuits', 'programming basics', 'data structures (generic terms)', 'statistics basics',
  'chemistry lab equipment', 'famous constants and symbols', 'kinds of rocks and minerals', 'weather science', 'genetics basics', 'the metric system', 'the savanna', 'ponds', 'mushrooms', 'seeds and nuts', 'eggs', 'honey and bees',
];
// Purple mechanics, rotated so the hard group isn't "hidden words" three days running.
const HARD_MECHANICS = [
  'words hiding a smaller word (e.g. an animal or body part inside)',
  'homophones of something (numbers, letters, body parts...)',
  'fill-in-the-blank: word that FOLLOWS a shared word ("STAR ___")',
  'fill-in-the-blank: word that PRECEDES a shared word ("___ BOARD")',
  'anagrams of a themed set',
  'silent letters (first letter, or a specific silent letter)',
  'add one letter to get a new word of a themed set (e.g. add S: CAR -> SCAR)',
  'remove the first letter to get a new word',
  'words that rhyme with a themed set without being in it',
  'words containing a hidden number, color or day (e.g. TENT, WEIGHT)',
  'words that are also something else when read backwards',
  'compound words whose halves are both themed things',
  'letter patterns: double letters, alphabetical-order letters, alternating vowels',
  'words that become a different word with one letter changed (all from one theme)',
];
// Nudges the mix of the other three groups so consecutive days feel different.
const SHAPES = [
  'make one of the non-hard groups a set of VERBS',
  'make one of the non-hard groups a set of ADJECTIVES',
  'make one of the non-hard groups TWO-WORD phrases',
  'make one of the non-hard groups a "things that ___" category (things that melt, things you can crack)',
  'make one of the non-hard groups a "parts of a ___" category',
  'make one of the non-hard groups a "kinds of ___" category from an unexpected domain',
  'no fill-in-the-blank style among the non-hard groups today - plain meaning categories only',
  'make one of the non-hard groups about actions or sounds rather than objects',
];

function seeded(no) {
  let x = (no * 2654435761) >>> 0; // cheap deterministic PRNG per puzzle number
  return () => (x = (x * 1103515245 + 12345) >>> 0);
}
// `salt` (number of admin regens for this day) reshuffles the brief so a redo doesn't land on the same puzzle.
function inspiration(no, salt = 0) {
  const rnd = seeded(no + salt * 1009);
  const picks = new Set();
  while (picks.size < 4) picks.add(DOMAINS[rnd() % DOMAINS.length]);
  return [...picks].join('; ');
}
// Step sizes are coprime with the list lengths (14 and 8) so consecutive days walk through every entry.
const hardMechanic = (no, salt = 0) => HARD_MECHANICS[(no * 5 + 3 + salt) % HARD_MECHANICS.length];
const shape = (no, salt = 0) => SHAPES[(no * 3 + 1 + salt) % SHAPES.length];

async function prompt(name, envKey) {
  const inline = process.env[envKey];
  if (inline) return inline.replace(/\\n/g, '\n');
  return readFile(new URL(`./prompts/${name}.txt`, import.meta.url), 'utf8');
}
const fill = (tpl, vars) => tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');

const CATEGORIES_SCHEMA = {
  type: 'object',
  properties: {
    categories: {
      type: 'array',
      description: `Exactly ${GROUPS} categories, one per level 0-3`,
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short category name, uppercase' },
          level: { type: 'integer', enum: [0, 1, 2, 3], description: '0 = easy (yellow), 1 = medium (green), 2 = medium-hard (blue), 3 = hard (purple)' },
          rationale: { type: 'string', description: 'One sentence on why this difficulty' },
        },
        required: ['name', 'level', 'rationale'],
        additionalProperties: false,
      },
    },
  },
  required: ['categories'],
  additionalProperties: false,
};

const WORDS_SCHEMA = {
  type: 'object',
  properties: {
    groups: {
      type: 'array',
      description: `Exactly ${GROUPS} groups, one per level`,
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Category name, uppercase' },
          level: { type: 'integer', enum: [0, 1, 2, 3] },
          words: { type: 'array', items: { type: 'string' }, description: `Exactly ${GROUP_SIZE} words, uppercase` },
        },
        required: ['name', 'level', 'words'],
        additionalProperties: false,
      },
    },
  },
  required: ['groups'],
  additionalProperties: false,
};

let client = null;
async function bedrock() {
  if (!client) {
    // The InvokeModel-backed client: works with the account's Bedrock model access and inference profiles as-is.
    // (AnthropicBedrockMantle is the newer Messages-API endpoint but needs a separate Marketplace subscription.)
    const { AnthropicBedrock } = await import('@anthropic-ai/bedrock-sdk');
    client = new AnthropicBedrock({ awsRegion: REGION });
  }
  return client;
}

// Pull the first JSON object out of a text reply (handles ```json fences and chatter around it).
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {}
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('no JSON in response');
  return JSON.parse(m[0]);
}

async function ask({ system, user, schema }) {
  const c = await bedrock();
  const req = {
    model: MODEL,
    max_tokens: 16000,
    system,
    thinking: { type: 'adaptive' },
    output_config: { effort: EFFORT },
    messages: [{ role: 'user', content: user }],
  };
  let res;
  if (structured) {
    try {
      res = await c.messages.create({ ...req, output_config: { ...req.output_config, format: { type: 'json_schema', schema } } });
    } catch (err) {
      if (err.status !== 400 || !/output_config|format|json_schema/i.test(err.message)) throw err;
      console.warn('[generate] structured outputs not accepted here; falling back to prompt-only JSON');
      structured = false;
    }
  }
  if (!res) {
    const hint = `\n\nOutput ONLY a JSON object matching this JSON Schema, no prose:\n${JSON.stringify(schema)}`;
    res = await c.messages.create({ ...req, messages: [{ role: 'user', content: user + hint }] });
  }
  if (res.stop_reason === 'refusal') throw new Error(`model refused (${res.stop_details?.category ?? 'unknown'})`);
  const text = res.content.find((b) => b.type === 'text')?.text;
  if (!text) throw new Error(`no text in response (stop_reason=${res.stop_reason})`);
  return parseJson(text);
}

function checkCategories(list) {
  if (!Array.isArray(list) || list.length !== GROUPS) throw new Error(`expected ${GROUPS} categories`);
  const levels = new Set(list.map((c) => c.level));
  if (levels.size !== GROUPS) throw new Error('categories must cover levels 0-3 once each');
  return [...list].sort((a, b) => a.level - b.level).map((c) => ({ name: String(c.name).trim().toUpperCase(), level: c.level, rationale: c.rationale }));
}

async function askClaude({ no, date, avoid, salt = 0 }) {
  const system = await prompt('system', 'AI_SYSTEM_PROMPT');
  // `avoid` is { names, hard, words } from puzzle.js (a bare array of names is accepted too).
  const a = Array.isArray(avoid) ? { names: avoid, hard: [], words: [] } : avoid;
  const avoidText = [
    a.names?.length ? `Categories already used in past puzzles — do NOT reuse or closely echo any of them: ${a.names.join('; ')}.` : '',
    a.hard?.length ? `Hard-group mechanics used recently — pick a DIFFERENT kind of wordplay from these: ${a.hard.join('; ')}.` : '',
    a.words?.length ? `Words used in the last several days — do not use any of them: ${[...new Set(a.words)].join(', ')}.` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const vars = { no, date, inspiration: inspiration(no, salt), hardMechanic: hardMechanic(no, salt), shape: shape(no, salt), avoid: avoidText };

  // Step 1: categories.
  const step1 = await ask({ system, user: fill(await prompt('categories', 'AI_CATEGORIES_PROMPT'), vars), schema: CATEGORIES_SCHEMA });
  const categories = checkCategories(step1.categories);
  console.log(`[generate] #${no} categories: ${categories.map((c) => `${DIFFICULTY[c.level]} ${c.name}`).join(' | ')}`);

  // Step 2: words for those categories.
  const listing = categories.map((c) => `- level ${c.level} (${DIFFICULTY[c.level]}, ${LEVELS[c.level].id}): ${c.name} — ${c.rationale}`).join('\n');
  const step2 = await ask({ system, user: fill(await prompt('words', 'AI_WORDS_PROMPT'), { ...vars, categories: listing }), schema: WORDS_SCHEMA });
  return step2.groups;
}

// Returns { groups, author, model }. Tries Claude a few times (bad output is retried), then falls back.
export async function generatePuzzle({ no, date, avoid = { names: [], hard: [], words: [] }, salt = 0 }) {
  if (enabled) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const { groups } = validatePuzzle({ groups: await askClaude({ no, date, avoid, salt }) });
        return { groups, author: 'Claude', model: MODEL };
      } catch (err) {
        console.warn(`[generate] #${no} attempt ${attempt} failed: ${err.name || ''} ${err.message}`);
        // Credentials / access problems won't fix themselves on retry.
        if (err.status === 403 || err.status === 401 || /credential/i.test(err.message)) break;
      }
    }
  }
  return fallback(no);
}

// Bundled puzzles, picked by number so a given day is stable across restarts.
// The list is puzzles #1-#100 in order, then five hand-made ones: with AI_GENERATE=0 the game replays them
// on a 105-day loop and costs nothing to run.
async function fallback(no) {
  const list = JSON.parse(await readFile(new URL('./data/fallback-puzzles.json', import.meta.url), 'utf8'));
  const pick = list[(no - 1) % list.length];
  const { groups } = validatePuzzle({ groups: pick.groups });
  console.warn(`[generate] #${no} using fallback puzzle "${pick.title}"`);
  return { groups, author: pick.author || 'the house', model: 'fallback' };
}
