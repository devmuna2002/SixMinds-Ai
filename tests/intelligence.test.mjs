// LIX intelligence evaluation suite.
// Deterministic engines in src/ai.js (intent, memory, routing, tiers,
// design style guide) cannot be imported directly under Node because the
// module imports React Native — so this suite extracts the pure sections
// from the real source file and exercises them. Model-quality categories
// (open-ended knowledge/reasoning) require live API calls and are covered
// by the self-evaluation guard + prompt rules, not fabricated here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'src', 'ai.js'), 'utf8');
const a = src.indexOf('const EXPLICIT_IMAGE_GEN_RE');
const b = src.indexOf('// ---- request deadlines and cancellation ----');
const c = src.indexOf('// ---- Signature SixMinds Flier Style Guide');
const d = src.indexOf('// Download one generated image');
const f1 = src.indexOf('export function missingFlyerDetails');
const f2 = src.indexOf('// ---- LIX personality');
if ([a, b, c, d, f1, f2].some((x) => x < 0)) throw new Error('extraction markers missing in src/ai.js');
const tmp = path.join(os.tmpdir(), `lix-eval-${process.pid}.mjs`);
fs.writeFileSync(tmp, src.slice(a, b) + '\n\n' + src.slice(c, d) + '\n\n' + src.slice(f1, f2));
const M = await import(pathToFileURL(tmp).href);
fs.unlinkSync(tmp);

const {
  classifyIntent, autoConfigureRequest, extractMemoriesFromText,
  mergeMemories, selectRelevantMemories, memoryContextFromList,
  evaluateReply, pickReasoningTier, applyFlyerStyleGuide, pickFlyerDimensions,
  extractRequestContext, evaluateSimpleMath, shouldWebSearch, extractSearchQuery,
  userContentWithImages, messageImageUris, latestImageMessage, imageMimeForUri, isSupportedImageUri,
  capImagePrompt, extractEduContext,
} = M;

const suites = {};
let total = 0;
let failed = 0;
function check(suite, name, cond) {
  total++;
  suites[suite] = suites[suite] || { pass: 0, total: 0 };
  suites[suite].total++;
  if (cond) suites[suite].pass++;
  else { failed++; console.log(`FAIL [${suite}] ${name}`); }
}

// ---------- Intent classification (spec categories 1-16) ----------
const intentCases = [
  // [text, intent, decision, attachment?]
  ['Make a promotional flyer for BlueBrands', 'design', 'EXECUTE'],
  ['Design a 1080x1080 square flier for', 'design', 'ASK'],
  ['Make a sale flyer for my restaurant', 'design', 'EXECUTE'],
  ['Design a Sunday service poster with pastor photo', 'design', 'EXECUTE'],
  ['Design a business card for my shop', 'design', 'EXECUTE'],
  ['Create a logo for a coffee shop', 'design', 'EXECUTE'],
  ['Make a brochure for my company', 'design', 'EXECUTE'],
  ['Create a recruitment poster for drivers', 'design', 'EXECUTE'],
  ['Design a presentation graphic for investors', 'design', 'EXECUTE'],
  ['whats the most trending songs in the country right now', 'research', 'RESEARCH'],
  ['What is the current fuel price in Zimbabwe', 'research', 'RESEARCH'],
  ['weather today in Harare', 'research', 'RESEARCH'],
  ['latest news headlines', 'research', 'RESEARCH'],
  ['debug this python function, stack trace inside', 'coding', 'EXECUTE'],
  ['fix this JavaScript error in my script', 'coding', 'EXECUTE'],
  ['write an essay about climate change', 'creation', 'EXECUTE'],
  ['draft a professional email to a client', 'creation', 'EXECUTE'],
  ['create an invoice for web design services', 'creation', 'EXECUTE'],
  ['build a full e-commerce website for my shop', 'project', 'EXECUTE'],
  ['develop a school management system app', 'project', 'EXECUTE'],
  ['calculate 15% of 245 * 18', 'mathematics', 'EXECUTE'],
  ['solve the equation 2x + 5 = 15', 'mathematics', 'EXECUTE'],
  ['analyse this spreadsheet of sales data', 'data_analysis', 'EXECUTE'],
  ['best business plan for a bakery', 'business', 'EXECUTE'],
  ['marketing strategy for my salon', 'business', 'EXECUTE'],
  ['explain photosynthesis simply', 'education', 'ANSWER'],
  ['teach me how fractions work', 'education', 'ANSWER'],
  ['what is the difference between RAM and ROM', 'education', 'ANSWER'],
  ['who wrote the play Romeo and Juliet', 'question', 'ANSWER'],
  ['Hi there', 'question', 'ANSWER'],
  ['analyse this screenshot', 'file_analysis', 'EXECUTE', { uri: 'file:///x.png' }],
  ['make the sky darker', 'image_edit', 'EXECUTE', { uri: 'file:///x.jpg' }],
  ['Draw a futuristic city in 2050', 'design', 'EXECUTE'],
  ['What is artificial intelligence?', 'education', 'ANSWER'],
  ['Find current laptop prices', 'research', 'RESEARCH'],
  ['Calculate 18% of 1,250', 'mathematics', 'EXECUTE'],
  ['Read this PDF and summarise it', 'file_analysis', 'EXECUTE', { uri: 'file:///doc.pdf' }],
  ['What is in this screenshot?', 'file_analysis', 'EXECUTE', { uri: 'file:///x.png' }],
  ['Build a complete school system', 'project', 'EXECUTE'],
  ['Build a school application', 'project', 'EXECUTE'],
  ['delete all my customer records', 'safety', 'ASK'],
  ['drop table users from the database', 'safety', 'ASK'],
  ['Book me a flight', 'task', 'ASK'],
  ['Send an approved email to my client', 'creation', 'EXECUTE'],
  ['Teach me Python from zero', 'education', 'ANSWER'],
];
for (const [text, wantIntent, wantDecision, att] of intentCases) {
  const r = classifyIntent(text, [], att || null, 'chat');
  check('intent', `"${text.slice(0, 42)}" intent=${wantIntent}`, r.intent === wantIntent);
  check('intent', `"${text.slice(0, 42)}" decision=${wantDecision}`, r.decision === wantDecision);
}

// ---------- Specialist routing ----------
const specialistCases = [
  ['Make a flyer for my bakery', 'designer'],
  ['trending songs today', 'researcher'],
  ['debug my python error', 'developer'],
  ['build a full app with payments', 'planner'],
  ['calculate the profit margin', 'analyst'],
  ['explain how vaccines work', 'tutor'],
  ['write a report about sales', 'writer'],
  ['best business plan for a salon', 'planner'],
];
for (const [text, want] of specialistCases) {
  check('specialist', `"${text.slice(0, 36)}" -> ${want}`, classifyIntent(text, [], null, 'chat').specialist === want);
}

// ---------- Request routing (autoConfigureRequest) ----------
const routeCases = [
  ['Design a flier for my bakery', [], 'chat', 'image_generate'],
  ['Design a 1080x1080 square flier for', [], 'image', 'chat'],
  ['whats the most trending songs in the country right now', [], 'chat', 'chat'],
  ['make the sky darker', [], 'chat', 'chat'],
];
for (const [text, hist, mode, want] of routeCases) {
  check('routing', `"${text.slice(0, 40)}" -> ${want}`, autoConfigureRequest(text, hist, null, mode).action === want);
}
const breadHist = [{ role: 'user', text: 'I need a promotional flyer for BlueBrands Software Development' }];
check('routing', 'dangling + context generates from context',
  autoConfigureRequest('Design a 1080x1080 square flier for', breadHist, null, 'chat').action === 'image_generate');
check('routing', '"make the flier" rebuilt from history',
  /BlueBrands/.test(autoConfigureRequest('make the flier', breadHist, null, 'chat').prompt));
check('routing', 'attachment edit detected',
  autoConfigureRequest('make the sky darker', [], { uri: 'file:///x.jpg' }, 'chat').action === 'image_edit');
check('routing', 'ambiguous visual asks first',
  autoConfigureRequest('visualize what 2027 will look like', [], null, 'chat').reason === 'ambiguous_visual_ask_first');
check('routing', 'plain question stays chat',
  autoConfigureRequest('what is photosynthesis', [], null, 'chat').reason === 'default_chat');
check('routing', 'image mode generates',
  autoConfigureRequest('a cat astronaut', [], null, 'image').action === 'image_generate');
check('clarity', 'vague image-mode prompt asks before generating',
  autoConfigureRequest('make a picture', [], null, 'image').reason === 'image_clarity_ask');
check('clarity', 'vague attachment edit asks before editing',
  autoConfigureRequest('fix it', [], { uri: 'file:///x.jpg' }, 'chat').reason === 'image_clarity_ask');
check('clarity', 'clear image prompt generates immediately',
  autoConfigureRequest('Design a flier for my bakery', [], null, 'image').action === 'image_generate');
const askHist = [
  { role: 'user', text: 'make a picture' },
  { role: 'assistant', text: "I can help with that. What should I create or change? Tell me the subject or the edit you want, and I'll do it right away." },
];
const clarityAnswer = autoConfigureRequest('a bakery flyer', askHist, null, 'chat');
check('clarity', 'subject answer after ask generates with that subject',
  clarityAnswer.action === 'image_generate' && clarityAnswer.reason === 'clarity_answer' && /bakery/.test(clarityAnswer.prompt));
check('clarity', 'question about attached image still answered in chat',
  autoConfigureRequest('what is in this image?', [], { uri: 'file:///x.jpg' }, 'image').action === 'chat');
check('clarity', 'dangling +menu flier template asks for subject (image mode)',
  autoConfigureRequest('Design a 1080x1080 square flier for ', [], null, 'image').reason === 'incomplete_image_ask_subject');

const vizHist = [
  { role: 'user', text: 'Visualize what 2027 will look like' },
  { role: 'assistant', text: 'In 2027, African cities could look vibrant and tech-driven with electric buses and rooftop gardens. Would you like me to generate this as a real JPG image?' },
];
const makeOne = autoConfigureRequest('make one', vizHist, null, 'chat');
check('clarity', '"make one" after JPG offer generates (screenshot loop)', makeOne.action === 'image_generate' && /2027/.test(makeOne.prompt));
const bareGenerate = autoConfigureRequest('generate', vizHist, null, 'chat');
check('clarity', 'bare "generate" after offer generates with prior brief', bareGenerate.action === 'image_generate' && /2027/.test(bareGenerate.prompt));
const redCar = autoConfigureRequest('generate a red car', vizHist, null, 'chat');
check('clarity', '"generate a red car" uses the new subject', redCar.action === 'image_generate' && /red car/.test(redCar.prompt));
const paraHist = [
  { role: 'user', text: 'Visualize what 2027 will look like' },
  { role: 'assistant', text: 'A cinematic, photorealistic vision of 2027 at dusk: a vibrant African city with electric buses gliding along clean streets, people checking AI assistants on their phones, rooftop gardens above lively buildings, warm shop lights and a glowing skyline.' },
];
const afterPara = autoConfigureRequest('generate', [...paraHist, { role: 'user', text: 'make one' }, { role: 'assistant', text: 'A cinematic, photorealistic vision of 2027 at dusk: a lively African city with electric buses gliding through clean streets, people using AI assistants on their phones, rooftop gardens, bustling shops, and a glowing skyline beneath a golden sunset.' }], null, 'chat');
check('clarity', '"generate" after prompt-paragraph replies still generates original brief', afterPara.action === 'image_generate' && /2027/.test(afterPara.prompt));
check('clarity', '"make a business plan" is NOT hijacked as image confirmation',
  autoConfigureRequest('make a business plan', vizHist, null, 'chat').action !== 'image_generate');

// ---------- Memory extraction / merge / selection ----------
const memCases = [
  ["I'm building a property application called Hlala Link", 'Hlala Link'],
  ['remember that my shop opens at 8am', 'shop opens at 8am'],
  ['My business is BlueBrands', 'BlueBrands'],
  ['My name is Tendai Moyo', 'Tendai Moyo'],
  ['I prefer sky blue branding', 'sky blue branding'],
  ['I am based in Harare', 'Harare'],
  ['my phone is +263 77 123 4567', '+263'],
  ['my email is tendai@example.com', 'tendai@example.com'],
  ['my project is called School Management System', 'School Management System'],
];
for (const [text, needle] of memCases) {
  check('memory-extract', `"${text.slice(0, 40)}" -> ${needle}`,
    extractMemoriesFromText(text).some((x) => x.text.includes(needle)));
}
check('memory-extract', 'greeting stores nothing', extractMemoriesFromText('hello how are you').length === 0);
check('memory-extract', 'build verb is not a preference', extractMemoriesFromText('I like building apps').length === 0);
check('memory-extract', 'plain flier request stores nothing', extractMemoriesFromText('please make a flier for my bakery').length === 0);

const mergedReplace = mergeMemories(
  [{ kind: 'business', text: "User's business: OldCo" }],
  [{ kind: 'business', text: "User's business: BlueBrands" }],
);
check('memory-merge', 'business correction replaces outdated fact',
  mergedReplace.length === 1 && /BlueBrands/.test(mergedReplace[0].text) && !/OldCo/.test(mergedReplace[0].text));
const mergedName = mergeMemories(
  [{ kind: 'fact', text: "User's name: Old Name" }],
  [{ kind: 'fact', text: "User's name: Tendai Moyo" }],
);
check('memory-merge', 'name correction replaces outdated fact',
  mergedName.length === 1 && /Tendai/.test(mergedName[0].text));
const mergedDup = mergeMemories(
  [{ kind: 'fact', text: 'User shop opens at 8am' }],
  [{ kind: 'fact', text: 'User shop opens at 8am' }],
);
check('memory-merge', 'duplicates deduped', mergedDup.length === 1);

const sampleMem = [
  { kind: 'project', text: "Project: Hlala Link — I'm building a property application called Hlala Link" },
  { kind: 'fact', text: 'User shop opens at 8am' },
  { kind: 'business', text: "User's business: BlueBrands" },
];
check('memory-select', 'referential message picks project first',
  selectRelevantMemories(sampleMem, 'help me improve its dashboard')[0].kind === 'project');
check('memory-select', 'keyword message picks matching fact first',
  /shop/.test(selectRelevantMemories(sampleMem, 'when does my shop open')[0].text));
check('memory-select', 'context string renders chosen memories',
  /LONG-TERM MEMORY/.test(memoryContextFromList(sampleMem, 'what is my project')) && /Hlala Link/.test(memoryContextFromList(sampleMem, 'its dashboard')));

// ---------- Adaptive reasoning tiers ----------
check('tier', 'greeting -> fast', pickReasoningTier('hi there', 'chat') === 'fast');
check('tier', 'translate short -> fast', pickReasoningTier('translate hello to Shona', 'chat') === 'fast');
check('tier', 'capital question -> fast', pickReasoningTier('what is the capital of Zimbabwe', 'chat') === 'fast');
check('tier', 'debugging -> deep', pickReasoningTier('debug this complex architecture problem', 'chat') === 'deep');
check('tier', 'step-by-step build -> deep', pickReasoningTier('build a full app step by step', 'chat') === 'deep');
check('tier', 'long prompt -> deep', pickReasoningTier('x'.repeat(500), 'chat') === 'deep');
check('tier', 'think mode -> deep', pickReasoningTier('hi', 'think') === 'deep');
check('tier', 'ordinary question -> standard', pickReasoningTier('explain photosynthesis simply', 'chat') === 'standard');

// ---------- Self-evaluation guard ----------
check('eval-guard', 'empty reply flagged', evaluateReply('', 'hello').issues.includes('empty'));
check('eval-guard', 'whitespace reply flagged', evaluateReply('   ', 'hello').issues.includes('empty'));
check('eval-guard', 'cannot-generate claim flagged for flier requests',
  evaluateReply("Sorry, I can't generate images.", 'make a flier').issues.includes('claims_cannot_generate_image'));
check('eval-guard', 'cannot-generate irrelevant for non-image requests',
  evaluateReply("Sorry, I can't generate images.", 'give me a recipe').ok === true);
check('eval-guard', 'robotic disclaimer flagged', evaluateReply('As an AI language model, here is...', 'hi').issues.includes('robotic_disclaimer'));
check('eval-guard', 'normal reply passes', evaluateReply('Here is your answer.', 'question').ok === true);

// ---------- Design intelligence: sizes, palettes, brand ----------
const dimCases = [
  ['square flier for a bakery', 1080, 1080],
  ['A6 print flier for church', 1050, 1480],
  ['brochure for my company', 1050, 1480],
  ['business card for my shop', 1050, 600],
  ['presentation graphic for investors', 1280, 720],
];
for (const [text, w, h] of dimCases) {
  const dims = pickFlyerDimensions(text);
  check('design-dims', `"${text.slice(0, 36)}" -> ${w}x${h}`, dims.width === w && dims.height === h);
}
function styled(p) { return applyFlyerStyleGuide(p, pickFlyerDimensions(p)); }
check('design-style', 'bakery flier uses NO-PHOTO mode', styled('flier for my bakery').includes('NO-PHOTO MODE'));
check('design-style', 'pastor photo flier uses PHOTO mode', styled('Sunday flier with pastor photo').includes('PHOTO MODE:') && !styled('Sunday flier with pastor photo').includes('NO-PHOTO MODE'));
check('design-style', 'Bluebrands brand identity applied', styled('promotional flyer for BlueBrands').includes('BRAND IDENTITY — BLUEBRANDS') && /sky blue|sky-blue/i.test(styled('promotional flyer for BlueBrands')));
check('design-style', 'no Bluebrands block for bakery', !styled('flier for my bakery').includes('BRAND IDENTITY — BLUEBRANDS'));
check('design-style', 'business flier gets BUSINESS STYLE', styled('corporate conference flyer for my agency').includes('BUSINESS STYLE'));
check('design-style', 'church flier gets EVENT STYLE + Sunday palette', styled('Sunday service flier with pastor photo').includes('EVENT STYLE') && styled('Sunday service flier with pastor photo').includes('Sunday/worship palette'));
check('design-style', 'restaurant sale gets Retail palette', styled('restaurant sale promo flier').includes('Retail palette'));
check('design-style', 'topic fidelity anti-church rule present', styled('business flyer for my agency').includes('ZERO religious elements'));
check('design-style', 'soft strokes rule present', /NO heavy black outlines/.test(styled('business flyer for my agency')));
check('design-style', 'density cap present', /MAXIMUM four information elements/.test(styled('business flyer for my agency')));
check('design-style', 'non-flyer prompt untouched', applyFlyerStyleGuide('what is photosynthesis', { width: 768, height: 768 }) === 'what is photosynthesis');

// ---------- Guide examples: context extraction, verified math, safety, brand memory ----------
const guideHist = [{ role: 'user', text: 'My company is BlueBrands. We offer Software Development and Graphic Design. Our main colour is sky blue.' }];
const guideIntent = classifyIntent('Create a website for my company', guideHist, null, 'chat');
const guideCtx = extractRequestContext('Create a website for my company', guideHist, guideIntent);
check('guide-context', 'company extracted from history without re-asking', guideCtx.company === 'BlueBrands');
check('guide-context', 'brand colour extracted', /sky/i.test(guideCtx.brandColor || ''));
check('guide-context', 'services extracted', guideCtx.services.includes('Software Development') && guideCtx.services.includes('Graphic Design'));
check('guide-context', 'decision EXECUTE_WITH knowledge (EXECUTE)', guideCtx.decision === 'EXECUTE');

const calc1 = evaluateSimpleMath('Calculate 17% of $850');
check('verified-math', '17% of $850 = $144.50 (self-correction example)', calc1 && calc1.result === 144.5 && calc1.formatted === '$144.50');
const calc2 = evaluateSimpleMath('Calculate 18% of 1,250');
check('verified-math', '18% of 1,250 = 225 (commas handled)', calc2 && calc2.result === 225);
const calc3 = evaluateSimpleMath('What is 245 * 18?');
check('verified-math', '245 * 18 = 4410', calc3 && calc3.result === 4410 && calc3.formatted === '4410');
check('verified-math', 'non-math text returns null', evaluateSimpleMath('hello there') === null);
check('verified-math', 'math routing injects verified result',
  /144\.50/.test((autoConfigureRequest('Calculate 17% of $850', [], null, 'chat').hint || '')));

const safetyRoute = autoConfigureRequest('Delete all my customer records', [], null, 'chat');
check('safety', 'destructive request routed to confirmation', safetyRoute.reason === 'safety_confirmation');
check('safety', 'confirmation hint present', /explicit confirmation/i.test(safetyRoute.hint || ''));

const brandPrompt = 'Design another company flyer\nKnown user brand/business context: User\'s business: BlueBrands; main colour is sky blue';
const brandStyled = applyFlyerStyleGuide(brandPrompt, pickFlyerDimensions(brandPrompt));
check('brand-memory', 'stored Bluebrands identity reapplied to later flyer', brandStyled.includes('BRAND IDENTITY — BLUEBRANDS'));
check('brand-memory', 'brand hex profile present (#38BDF8)', brandStyled.includes('#38BDF8'));
check('brand-memory', '"remember my company is BlueBrands" captured',
  extractMemoriesFromText('Remember that my company is called BlueBrands and our main colour is sky blue').some((x) => x.text.includes('BlueBrands')));

// ---------- Web search triggers (search / deep search everything asked) ----------
check('web-search', '"find information about bluebrands" triggers search',
  shouldWebSearch('find information about bluebrands', classifyIntent('find information about bluebrands', [], null, 'chat')) === true);
check('web-search', '"search all about BlueBrands" triggers search',
  shouldWebSearch('search all about BlueBrands Zimbabwe', classifyIntent('search all about BlueBrands Zimbabwe', [], null, 'chat')) === true);
check('web-search', '"deep search everything about this company" triggers search',
  shouldWebSearch('deep search everything about this company', classifyIntent('deep search everything about this company', [], null, 'chat')) === true);
check('web-search', 'plain explanation question does not search',
  shouldWebSearch('what is photosynthesis', classifyIntent('what is photosynthesis', [], null, 'chat')) === false);
check('web-search', 'greeting does not search',
  shouldWebSearch('hi there', classifyIntent('hi there', [], null, 'chat')) === false);
check('web-search', 'query extraction strips command phrases',
  extractSearchQuery('find information about bluebrands') === 'bluebrands');
check('web-search', 'query extraction keeps the subject',
  /fuel prices/.test(extractSearchQuery('search the web for current fuel prices Zimbabwe')));
check('web-search', 'query extraction strips trailing trusted-sources phrase',
  extractSearchQuery('deep search everything about BlueBrands from trusted sources') === 'BlueBrands');
check('web-search', '"search all about BlueBrands" classifies RESEARCH',
  classifyIntent('search all about BlueBrands', [], null, 'chat').decision === 'RESEARCH');
check('web-search', 'BlueBrands info request routes to research',
  autoConfigureRequest('find information about BlueBrands', [], null, 'chat').reason === 'research_intent');

// ---------- Vision content helpers (image understanding architecture) ----------
check('vision', 'text-only content stays a plain string', userContentWithImages('hello', []) === 'hello');
const vc = userContentWithImages('Describe this', ['data:image/jpeg;base64,AAA', 'data:image/png;base64,BBB']);
check('vision', 'multimodal parts built (text + 2 images)',
  Array.isArray(vc) && vc.length === 3 && vc[0].type === 'text' && vc[1].type === 'image_url' && vc[2].image_url.url.includes('BBB'));
check('vision', 'multi-attach URIs read from message', JSON.stringify(messageImageUris({ attachmentUris: ['a', 'b'] })) === JSON.stringify(['a', 'b']));
check('vision', 'single attach URI read from message', JSON.stringify(messageImageUris({ attachmentUri: 'x.jpg' })) === JSON.stringify(['x.jpg']));
check('vision', 'no attach -> empty list', messageImageUris({ text: 'hi' }).length === 0);
check('vision', 'latest image message wins (active context)',
  latestImageMessage([
    { role: 'user', text: 'first', attachmentUri: 'one.jpg' },
    { role: 'assistant', text: 'ok' },
    { role: 'user', text: 'second', attachmentUris: ['two.jpg', 'three.jpg'] },
  ]).uris.length === 2);
check('vision', 'mime detection png/webp/heic/jpeg',
  imageMimeForUri('a/b.PNG') === 'image/png' && imageMimeForUri('x.webp') === 'image/webp' && imageMimeForUri('x.heic') === 'image/heic' && imageMimeForUri('x.jpg') === 'image/jpeg');
check('vision', 'unsupported type rejected (pdf)', isSupportedImageUri('doc.pdf') === false && isSupportedImageUri('photo.png') === true);
check('vision', 'OCR request with attachment -> file_analysis',
  classifyIntent('Extract all visible text from this image', [], { uri: 'file:///x.jpg' }, 'chat').intent === 'file_analysis');
check('vision', 'compare two images with attachment -> file_analysis',
  classifyIntent('Compare these two images', [], { uri: 'file:///x.jpg' }, 'chat').intent === 'file_analysis');
check('vision', 'imitate flyer with attachment -> image_edit (visual reference)',
  classifyIntent('Imitate this flyer', [], { uri: 'file:///x.jpg' }, 'chat').intent === 'image_edit');

// ---------- Image prompt capping (long fetched-facts prompts must not blow URL limits) ----------
const longPrompt = 'Design a cooperative business flier about Bluebrands.co.zw\n' + 'FACT '.repeat(3000) + 'STYLEGUIDE-TAIL';
const capped = capImagePrompt(longPrompt);
check('prompt-cap', 'over-long prompt capped to 6500 chars', capped.length <= 6500);
check('prompt-cap', 'head (user brief) preserved', capped.startsWith('Design a cooperative business flier'));
check('prompt-cap', 'tail (style guide) preserved', capped.endsWith('STYLEGUIDE-TAIL'));
check('prompt-cap', 'short prompt untouched', capImagePrompt('a small bakery flier') === 'a small bakery flier');

check('photo-vs-flier', 'soccer picture is NOT styled as a flier',
  applyFlyerStyleGuide('generate a picture of kids playing soccer', { width: 768, height: 768 }) === 'generate a picture of kids playing soccer');
check('photo-vs-flier', 'product photo is NOT styled as a flier',
  applyFlyerStyleGuide('product photo of a red shoe', { width: 768, height: 768 }) === 'product photo of a red shoe');
check('photo-vs-flier', 'soccer picture keeps plain photo dimensions (768)',
  pickFlyerDimensions('generate a picture of kids playing soccer').width === 768);
check('photo-vs-flier', 'flier mentioning a photo is still styled',
  styled('Sunday flier with pastor photo').includes('PHOTO MODE:'));
check('photo-vs-flier', 'movie poster request is still styled as design',
  styled('Design a movie poster for kids playing soccer').includes('Photoshop-style'));

// ---------- LIX Edu: teacher resource routing + context extraction ----------
const eduRouteCases = [
  ['Create a scheme of work for Grade 5 Mathematics Term 1 in Zimbabwe covering 12 weeks', 'scheme'],
  ['Create a 40-minute lesson plan for Grade 4 Science in Zimbabwe following the curriculum', 'lesson-plan'],
  ['Create a practice examination for Grade 5 Mathematics in Zimbabwe totalling 50 marks with a marking guide', 'exam'],
  ['Create a revision pack for Grade 7 English Term 2 in Zimbabwe', 'revision'],
];
for (const [text, kind] of eduRouteCases) {
  const r = autoConfigureRequest(text, [], null, 'chat');
  check('lix-edu', `"${text.slice(0, 42)}" -> edu_generate/${kind}`, r.action === 'edu_generate' && r.kind === kind);
}
const eduCtx1 = extractEduContext('Create a scheme of work for Grade 5 Mathematics Term 1 in Zimbabwe covering 12 weeks');
check('lix-edu', 'context extraction: country/grade/subject/term/weeks',
  eduCtx1.country === 'Zimbabwe' && eduCtx1.grade === 'Grade 5' && eduCtx1.subject === 'Mathematics' && eduCtx1.term === '1' && eduCtx1.weeks === 12);
const eduCtx2 = extractEduContext('Create a 40-minute lesson plan for Form 2 Physics in Kenya');
check('lix-edu', 'context extraction: form/duration/country',
  eduCtx2.grade === 'Form 2' && eduCtx2.durationMinutes === 40 && eduCtx2.country === 'Kenya' && eduCtx2.subject === 'Physics');
check('lix-edu', 'plain chat question is not an edu generation',
  autoConfigureRequest('what is photosynthesis', [], null, 'chat').action === 'chat');

// ---------- Universal creation routing (file generation intents) ----------
const fileCases = [
  ['Create a Word CV for a software developer', 'document'],
  ['Create a PDF report on solar energy', 'pdf'],
  ['Create an Excel budget spreadsheet', 'spreadsheet'],
  ['Make a PowerPoint presentation on marketing', 'presentation'],
  ['Package this project into a ZIP', 'zip'],
  ['Create a flowchart diagram of an online shopping system', 'diagram'],
  ['Create a bar chart of monthly sales', 'chart'],
  ['Explain visually how a database works', 'diagram'],
];
for (const [text, kind] of fileCases) {
  const r = autoConfigureRequest(text, [], null, 'chat');
  check('file-generation', `"${text.slice(0, 38)}" -> file_generate/${kind}`, r.action === 'file_generate' && r.kind === kind);
}
check('file-generation', 'plain essay request stays chat creation (no file)',
  autoConfigureRequest('write an essay about climate change', [], null, 'chat').action === 'chat');
check('file-generation', 'soccer picture unaffected by creation routing',
  autoConfigureRequest('generate a picture of kids playing soccer', [], null, 'chat').action === 'image_generate');
const cvHist = [
  { role: 'user', text: 'Write a CV for a software developer from Harare' },
  { role: 'assistant', text: 'Tinashe Moyo — Software Developer CV. EDUCATION: Advanced Level Certificate, completed 2023. EXPERIENCE: React Native and Node.js developer at a Harare software studio. REFERENCES: Available upon request. '.repeat(2) },
];
const followPdf = autoConfigureRequest('I want a pdf', cvHist, null, 'chat');
check('file-generation', 'follow-up "I want a pdf" after CV content -> file_generate/pdf',
  followPdf.action === 'file_generate' && followPdf.kind === 'pdf');
const barePdf = autoConfigureRequest('I want a pdf', [], null, 'chat');
check('file-generation', 'bare "I want a pdf" with no content asks for subject first',
  barePdf.action === 'chat' && barePdf.reason === 'file_clarity_ask');
check('file-generation', '"Design a CV for a teacher" -> document file',
  autoConfigureRequest('Design a CV for a teacher', [], null, 'chat').kind === 'document');
check('file-generation', '"turn this into a Word document" after content -> document file',
  autoConfigureRequest('turn this into a Word document', cvHist, null, 'chat').kind === 'document');
check('file-generation', '"visualize this spreadsheet" -> file_generate/chart',
  autoConfigureRequest('visualize this spreadsheet', [], null, 'chat').kind === 'chart');
check('file-generation', '"plot the csv data" -> file_generate/chart',
  autoConfigureRequest('plot the csv data', [], null, 'chat').kind === 'chart');

// ---------- Report (quality scoring over deterministic engines) ----------
console.log('\n===== LIX INTELLIGENCE EVALUATION =====');
let scoreSum = 0;
for (const [name, s] of Object.entries(suites)) {
  const pct = Math.round((s.pass / s.total) * 100);
  scoreSum += pct;
  console.log(`${name.padEnd(16)} ${s.pass}/${s.total} (${pct}%)`);
}
const overall = Math.round((total - failed) / total * 100);
console.log(`TOTAL            ${total - failed}/${total} (${overall}%)`);
console.log(failed === 0 ? '\nALL EVALUATION TESTS PASSED' : `\n${failed} TEST(S) FAILED`);
process.exit(failed ? 1 : 0);
