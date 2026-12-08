const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

// Run the actual server modules against isolated auth/database boundaries.
function load(file, dependencies = {}) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.CommonJS, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
    fileName: file,
  });
  const module = { exports: {} };
  vm.runInNewContext(outputText, {
    module, exports: module.exports, Error, URLSearchParams,
    require(name) {
      if (name in dependencies) return dependencies[name];
      if (['react', 'react/jsx-runtime', 'zod'].includes(name)) return require(name);
      throw new Error(`Unexpected dependency: ${name}`);
    },
  }, { filename: file });
  return module.exports;
}
const errors = load('lib/http-errors.ts');
const handleError = load('lib/handlers/error.ts', {
  'next/server': { NextResponse: { json: (body, options) => ({ ...body, status: options.status }) } },
  '../http-errors': errors,
  '../logger': { error() {} },
}).default;
const schemas = load('lib/validations.ts');
const id = '6847404aa4cf001307187585';
const question = {
  _id: id, title: 'A public question', content: 'Public question content', createdAt: new Date(),
  author: { _id: 'member', name: 'Member', image: '', email: 'private@example.test', password: 'private-password' },
  tags: [{ _id: 'tag', name: 'react', privateField: 'private-tag' }],
  upvotes: 1, answers: 0, views: 2, privateField: 'private-question',
};
function fixture({ session = null, result = question, databaseError = false, queryError = false, transaction } = {}) {
  let connections = 0;
  const projection = [];
  const auth = async () => session;
  const action = load('lib/handlers/action.ts', {
    '@/auth': { auth }, '@/lib/http-errors': errors,
    '@/lib/mongoose': async () => { connections++; if (databaseError) throw new Error('private database address'); },
  }).default;
  const query = {
    select(fields) { projection.push(['select', fields]); return this; },
    populate(...args) { projection.push(['populate', ...args]); return this; },
    then(resolve, reject) { return (queryError ? Promise.reject(new Error('private query details')) : Promise.resolve(result)).then(resolve, reject); },
  };
  const dependencies = {
    mongoose: { startSession: async () => transaction ?? assert.fail('guest must not start a transaction') },
    'next/cache': { revalidatePath: () => assert.fail('guest must not revalidate') },
    '@/constants/routes': { QUESTION: value => `/questions/${value}` },
    '@/database/question.model': { findById: () => query },
    '@/database/tag-question.model': {}, '@/database/tag.model': {},
    '../handlers/action': action, '../handlers/error': handleError,
    '../http-errors': errors, '../validations': schemas,
  };
  return {
    questions: load('lib/actions/question.action.ts', dependencies),
    answers: load('lib/actions/answer.action.ts', { ...dependencies, '@/database': {}, '@/database/answer.model': {} }),
    connections: () => connections, projection, auth,
  };
}

test('guests and members can read questions, with no private fields in the response', async () => {
  for (const session of [null, { user: { id: 'member' } }]) {
    const f = fixture({ session });
    const result = await f.questions.getQuestion({ questionId: id });
    assert.equal(result.success, true);
    assert.equal(result.data.content, question.content);
    assert.equal(result.data.author.name, 'Member');
    assert.doesNotMatch(JSON.stringify(result), /private|password|email/);
    assert.ok(f.projection.some(row => row.join(' ') === 'populate author _id name image'));
    assert.ok(f.projection.some(row => row.join(' ') === 'populate tags _id name'));
  }
});

test('absent and malformed question IDs are 404, without treating database failures as missing', async () => {
  const missing = await fixture({ result: null }).questions.getQuestion({ questionId: id });
  assert.equal(missing.status, 404);
  for (const questionId of ['bad-id', '', 'z'.repeat(24)]) {
    const f = fixture();
    assert.equal((await f.questions.getQuestion({ questionId })).status, 404);
    assert.equal(f.connections(), 0);
  }
  for (const options of [{ databaseError: true }, { queryError: true }]) {
    const result = await fixture(options).questions.getQuestion({ questionId: id });
    assert.equal(result.status, 503);
    assert.doesNotMatch(JSON.stringify(result), /private/);
  }
});

test('guests cannot create/edit questions, post answers or increment views', async () => {
  const f = fixture();
  const valid = { title: 'A valid title', content: 'A valid question', tags: ['react'] };
  for (const result of [
    await f.questions.createQuestion(valid),
    await f.questions.editQuestion({ ...valid, questionId: id }),
    await f.answers.createAnswer({ questionId: id, content: 'a'.repeat(120) }),
    await f.questions.incrementViews({ questionId: id }),
  ]) assert.equal(result.status, 401);
  assert.equal(f.connections(), 0);
});

test('only the signed-in author can save question edits', async () => {
  for (const userId of ['member', 'other-member']) {
    let saves = 0;
    let commits = 0;
    const record = {
      ...question, author: 'member', tags: [{ _id: 'tag', name: 'react' }],
      save: async () => { saves++; },
    };
    const transaction = { startTransaction() {}, abortTransaction() {}, endSession() {}, commitTransaction() { commits++; } };
    const f = fixture({ session: { user: { id: userId } }, result: record, transaction });
    const result = await f.questions.editQuestion({ questionId: id, title: record.title, content: record.content, tags: ['react'] });
    assert.equal(result.success, userId === 'member');
    assert.equal(saves, userId === 'member' ? 1 : 0);
    assert.equal(commits, userId === 'member' ? 1 : 0);
  }
});

test('answer connection failures produce a safe retryable error', async () => {
  const f = fixture({ databaseError: true });
  const result = await f.answers.getAnswers({ questionId: id, page: 1, pageSize: 10 });
  assert.equal(result.status, 503);
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test('AI assistance rejects guests before reading input or contacting the provider', async () => {
  const { POST } = load('app/api/ai/answers/route.ts', {
    '@ai-sdk/groq': { groq: () => assert.fail('must not contact provider') },
    ai: { generateText: () => assert.fail('must not generate') },
    'next/server': {}, '@/auth': { auth: async () => null },
    '@/lib/handlers/error': handleError, '@/lib/http-errors': errors, '@/lib/validations': schemas,
  });
  const result = await POST({ json: () => assert.fail('must authorize first') });
  assert.equal(result.status, 401);
});

function page(result, session = null) {
  const dependencies = {
    'next/link': 'Link', 'next/navigation': { notFound: () => { throw new Error('NOT_FOUND'); } },
    '@/auth': { auth: async () => session },
    '@/constants/routes': { HOME: '/', SIGN_IN: '/sign-in', COMMUNITY: '/community', QUESTION: value => `/questions/${value}`, PROFILE: value => `/profile/${value}` },
    '@/lib/actions/question.action': { getQuestion: async () => result },
    '@/lib/actions/answer.action': { getAnswers: async () => ({ success: true, data: { answers: [], totalAnswers: 0 } }) },
    '@/lib/utils': { formatNumber: String, getTimeStamp: () => 'now' },
  };
  for (const name of ['answers/AllAnswers', 'cards/TagCard', 'forms/AnswerForm', 'Metric', 'UserAvatar']) dependencies[`@/components/${name}`] = name;
  dependencies['@/components/editor/Preview'] = { Preview: 'Preview' };
  dependencies['../view'] = 'View';
  return load('app/(root)/questions/[id]/page.tsx', dependencies).default({ params: Promise.resolve({ id }) });
}

test('guest page shows content and question-specific sign-in, member page keeps the editor', async () => {
  const guest = JSON.stringify(await page({ success: true, data: question }));
  assert.match(guest, /Public question content/);
  assert.match(guest, /Sign in to answer/);
  assert.match(guest, new RegExp(`/sign-in\\?callbackUrl=%2Fquestions%2F${id}`));
  assert.doesNotMatch(guest, /forms\/AnswerForm|"type":"View"/);
  const member = JSON.stringify(await page({ success: true, data: question }, { user: { id: 'member' } }));
  assert.match(member, /forms\/AnswerForm/);
  assert.match(member, /"type":"View"/);
  assert.doesNotMatch(member, /Sign in to answer/);
});

test('page distinguishes missing content from temporary failure and supports removed authors', async () => {
  await assert.rejects(page({ success: false, status: 404 }), /NOT_FOUND/);
  const unavailable = JSON.stringify(await page({ success: false, status: 503 }));
  assert.match(unavailable, /Question temporarily unavailable/);
  assert.match(unavailable, /Try again/);
  assert.doesNotMatch(unavailable, /Question not found/);
  assert.match(JSON.stringify(await page({ success: true, data: { ...question, author: null } })), /Former member/);
});

test('sign-in return path accepts only local question URLs', () => {
  const { questionReturnPath } = load('lib/question-return-path.ts');
  assert.equal(questionReturnPath(`?callbackUrl=${encodeURIComponent(`/questions/${id}`)}`), `/questions/${id}`);
  for (const target of ['', 'https://evil.test', '//evil.test', '/questions/../admin', `/questions/${id}?next=https://evil.test`]) {
    assert.equal(questionReturnPath(`?callbackUrl=${encodeURIComponent(target)}`), '/');
  }
});


test('secure renderer preserves markdown and fenced code while blocking JavaScript expressions', async () => {
  const { compileMDX } = await import('next-mdx-remote/rsc');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { content } = await compileMDX({
    source: '# Public heading\n\n- First item\n- Second item\n\n```js\nconst value = { public: true };\n```\n\n{(() => { throw new Error("must not execute visitor content") })()}',
    options: { blockJS: true, blockDangerousJS: true },
  });
  const html = renderToStaticMarkup(content);
  assert.match(html, /<h1>Public heading<\/h1>/);
  assert.match(html, /<li>First item<\/li>/);
  assert.match(html, /const value =/);
  assert.doesNotMatch(html, /must not execute visitor content/);
});
