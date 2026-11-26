import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { activeBranch, conversationId, fetchConversation, parseConversation } from '../src/conversation.js';
import { codeFence, demoteHeadings, mapProse, renderMarkdown } from '../src/markdown.js';
import { mountedTurns } from '../src/dom.js';

const require = createRequire(import.meta.url);
const { createWindow } = require('@mixmark-io/domino');
const chatUrl = 'https://chatgpt.com/c/test-conversation';
const windowFor = (html) => createWindow(`<main>${html}</main>`, chatUrl);

const node = (id, parent, role, text, extra = {}) => ({
    id, parent, children: [],
    message: { id, author: { role }, content: { content_type: 'text', parts: [text] }, ...extra },
});
function tree(nodes, current = nodes.at(-1).id) {
    const mapping = Object.fromEntries(nodes.map((item) => [item.id, item]));
    for (const item of nodes) if (mapping[item.parent]) mapping[item.parent].children.push(item.id);
    return { title: 'Test conversation', mapping, current_node: current };
}
const parseText = (data, options) => renderMarkdown(parseConversation(data, options));

test('exports 1,200 messages even when only the final reply is mounted', () => {
    const nodes = Array.from({ length: 1200 }, (_, index) => node(`n${index}`, index ? `n${index - 1}` : null,
        index % 2 ? 'assistant' : 'user', `Message ${index}`));
    const result = parseConversation(tree(nodes), { visibleIds: ['n1199'] });
    assert.equal(result.messages.length, 1200);
    const markdown = renderMarkdown(result);
    assert.match(markdown, /# PROMPT 1\n\nMessage 0/);
    assert.match(markdown, /# RESPONSE 600\n\nMessage 1199/);
});

test('follows the selected branch, excludes system, hidden, tool calls and reasoning', () => {
    const data = tree([
        node('root', null, 'system', 'SYSTEM SECRET'),
        node('prompt', 'root', 'user', 'Question'),
        node('old', 'prompt', 'assistant', 'Abandoned answer'),
        node('analysis', 'prompt', 'assistant', 'PRIVATE REASONING', { channel: 'analysis' }),
        node('call', 'analysis', 'assistant', 'TOOL CALL', { recipient: 'python', content: { content_type: 'code', text: 'run()' } }),
        node('tool', 'call', 'tool', 'TOOL RAW DATA'),
        node('hidden', 'tool', 'assistant', 'HIDDEN TEXT', { metadata: { is_visually_hidden_from_conversation: true } }),
        node('answer1', 'hidden', 'assistant', 'First paragraph.'),
        node('answer2', 'answer1', 'assistant', 'Second paragraph.'),
    ]);
    const markdown = parseText(data);
    assert.match(markdown, /First paragraph\.\n\nSecond paragraph\./);
    assert.doesNotMatch(markdown, /SECRET|REASONING|CALL|RAW DATA|HIDDEN|Abandoned/);
    assert.equal(parseConversation(data).messages.length, 2);
    assert.match(parseText(data, { visibleIds: ['prompt', 'old'] }), /Abandoned answer/);
    assert.doesNotMatch(parseText(data, { visibleIds: ['old'] }), /First paragraph/);
});

test('rejects malformed and cyclic branches rather than exporting their tails', () => {
    assert.throws(() => activeBranch({ mapping: {} }), /unfamiliar/);
    assert.throws(() => parseConversation(tree([node('a', 'missing', 'user', 'Hi')])), /incomplete/);
    assert.throws(() => parseConversation(tree([node('a', 'a', 'user', 'Hi')])), /incomplete/);
});

test('numbers roles independently and keeps repeated prompts', () => {
    const markdown = parseText(tree([
        node('u1', null, 'user', 'Repeat'), node('u2', 'u1', 'user', 'Repeat'), node('a', 'u2', 'assistant', 'Answer'),
    ]));
    assert.match(markdown, /# PROMPT 1\n\nRepeat\n\n# PROMPT 2\n\nRepeat\n\n# RESPONSE 1/);
});

test('preserves Markdown, fences, literal HTML and user text while demoting prose H1', () => {
    const code = '# Literal heading\n\\(not math\\)\n<Cite>literal</Cite>\n```';
    const text = `# Answer\n\n| A | B |\n| --- | --- |\n| x | y |\n\n${codeFence(code, 'markdown')}\n\nInline \`<Cite>literal</Cite>\` and \\(x^2\\).`;
    const markdown = parseText(tree([
        node('u', null, 'user', '# Question\n\n<box>literal user text</box>'), node('a', 'u', 'assistant', text),
    ]));
    assert.match(markdown, /## Answer/);
    assert.ok(markdown.includes(codeFence(code, 'markdown')));
    assert.ok(markdown.includes('`<Cite>literal</Cite>`'));
    assert.ok(markdown.includes('and $x^2$.'));
    assert.ok(markdown.includes('<box>literal user text</box>'));
    assert.ok(markdown.includes('| A | B |'));
    assert.equal(demoteHeadings('Heading\n=======\n\n## Existing'), '## Heading\n\n## Existing');
    assert.equal(mapProse('a `x` b ``y`z`` c', (p) => p.toUpperCase()), 'A `x` B ``y`z`` C');
});

test('new rich replies use fallback Markdown, resolve citations and export chart data', () => {
    const citation = '\uE200cite\uE202turn0search0\uE201';
    const file = '\uE200filecite\uE202turn0file0\uE202L1-L3\uE201';
    const widget = '\uE200genui\uE202chart-id\uE201';
    const data = tree([node('u', null, 'user', 'Compare'), node('a', 'u', 'assistant', '<grid>raw layout</grid>', {
        metadata: {
            model_dil_v2: {
                code: 'throw new Error("NEVER EXECUTE")',
                fallbackMarkdown: `<box># Results\n\nEvidence ${citation}. File ${file}.\n\n${widget}\n\n\\[x=1\\]</box>`,
                appData: { opGenui: { componentResults: {
                    component1: { componentName: 'Cite', state: { items: [{ ref_id: 'turn0search0', title: null, url: 'https://example.com/source' }] } },
                    component2: { componentName: 'FileCite', state: { refid: 'turn0file0', file_name: 'Report.pdf', safe_file_url: null } },
                } } },
            },
            content_references: [{ type: 'client_defined_widget', category: 'visualization', matched_text: widget,
                data: { content: { meta: { title: 'Sales' }, formattedData: [{ Year: 2025, Sales: '25%' }, { Year: 2026, Sales: '30%' }] } } }],
        },
    })]);
    const markdown = parseText(data);
    assert.ok(markdown.includes('[example.com](<https://example.com/source>)'));
    assert.ok(markdown.includes('Report.pdf'));
    assert.ok(markdown.includes('| Year | Sales |\n| --- | --- |\n| 2025 | 25% |\n| 2026 | 30% |'));
    assert.ok(markdown.includes('$$\nx=1\n$$'));
    assert.doesNotMatch(markdown, /raw layout|NEVER EXECUTE|<box>|[\uE200-\uE202]/);
});

test('unknown rich elements, missing sources, image/audio and attachments are explicit', () => {
    const data = tree([
        node('u', null, 'user', '', { content: { content_type: 'multimodal_text', parts: [
            'Describe these.', { content_type: 'image_asset_pointer', asset_pointer: 'sediment://private-image' },
            { content_type: 'audio_asset_pointer', asset_pointer: 'sediment://private-audio' },
        ] }, metadata: { attachments: [{ id: 'file-1', name: 'Data.csv' }] } }),
        node('a', 'u', 'assistant', 'Text \uE200cite\uE202missing-source\uE201 <Widget name="app"/>'),
    ]);
    const markdown = parseText(data);
    assert.match(markdown, /Image: view in original conversation/);
    assert.match(markdown, /Audio: view in original conversation/);
    assert.match(markdown, /Attachment: Data\.csv/);
    assert.match(markdown, /Source citation: view in original conversation/);
    assert.match(markdown, /Widget: view in original conversation/);
    assert.match(markdown, /Export note:/);
    assert.doesNotMatch(markdown, /sediment:|private-image|\[object Object\]/);
});

test('generated images and Canvas actions survive as references while internal tool text stays out', () => {
    const markdown = parseText(tree([
        node('u', null, 'user', 'Create a picture and document'),
        node('image', 'u', 'tool', '', { content: { content_type: 'multimodal_text', parts: [
            'PRIVATE TOOL TEXT', { content_type: 'text', text: 'NESTED TOOL TEXT' },
            { content_type: 'image_asset_pointer', asset_pointer: 'sediment://asset' },
        ] } }),
        node('canvas', 'image', 'assistant', '', { recipient: 'canmore.create_textdoc', content: { content_type: 'code', text: '{"content":"canvas source"}' } }),
        node('a', 'canvas', 'assistant', 'Done.'),
    ]));
    assert.match(markdown, /Image: view in original conversation/);
    assert.match(markdown, /Canvas document created or updated/);
    assert.match(markdown, /Done\./);
    assert.doesNotMatch(markdown, /PRIVATE TOOL TEXT|NESTED TOOL TEXT|canvas source/);
});

test('structured chart source and literal copy-code widgets retain their code', () => {
    const widget = '\uE200genui\uE202chart-id\uE201';
    const source = { specification: '<Widget/> and \\(literal\\)', options: true };
    const markdown = parseText(tree([node('a', null, 'assistant', `${widget}\n\n\`\`\`js\nconst x = "<Cite>literal</Cite>";\n\`\`\``, {
        metadata: { content_references: [
            { type: 'client_defined_widget', category: 'visualization', matched_text: widget, data: { content: source } },
            { type: 'client_defined_widget', category: 'code', matched_text: 'const x = "<Cite>literal</Cite>";', data: { content: 'copy button' } },
        ] },
    })]));
    assert.ok(markdown.includes(JSON.stringify(source, null, 2)));
    assert.ok(markdown.includes('const x = "<Cite>literal</Cite>";'));
    assert.doesNotMatch(markdown, /copy button/);
});

test('does not claim a full alternative branch when its endpoint is not mounted', () => {
    const data = tree([
        node('u', null, 'user', 'Question'), node('old', 'u', 'assistant', 'Old'),
        node('new', 'u', 'assistant', 'New'), node('followup', 'new', 'user', 'Followup'),
    ], 'old');
    assert.throws(() => parseConversation(data, { visibleIds: ['new'] }), /selected branch has more saved messages/);
    assert.throws(() => parseConversation(tree([node('a', null, 'assistant', 'Partial reply', { status: 'in_progress' })])), /still responding/);
});

test('fetches only the same-origin session and selected conversation; never follows redirects', async () => {
    const calls = [];
    const data = tree([node('u', null, 'user', 'Hi')]);
    const result = await fetchConversation('https://chatgpt.com/g/project/c/test-id', {
        fetchImpl: async (url, options) => {
            calls.push({ url, options });
            return { ok: true, json: async () => calls.length === 1 ? { accessToken: 'test-token' } : data };
        },
    });
    assert.equal(result, data);
    assert.deepEqual(calls.map((call) => call.url), ['https://chatgpt.com/api/auth/session', 'https://chatgpt.com/backend-api/conversation/test-id']);
    assert.equal(calls[1].options.headers.Authorization, 'Bearer test-token');
    for (const call of calls) {
        assert.equal(call.options.redirect, 'error');
        assert.equal(call.options.credentials, 'same-origin');
        assert.equal(call.options.cache, 'no-store');
    }
    assert.equal(conversationId('https://example.com/c/test'), null);
    assert.equal(conversationId('https://chatgpt.com/share/test'), null);
    assert.equal(conversationId('https://chatgpt.com.evil.test/c/test'), null);
});

test('missing session, blocked requests, timeouts and cancellation settle without hanging', async () => {
    await assert.rejects(fetchConversation(chatUrl, { fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }), /signed-in/);
    await assert.rejects(fetchConversation(chatUrl, { fetchImpl: async () => ({ ok: false, status: 429 }) }), /429/);
    const blocked = (_, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
    await assert.rejects(fetchConversation(chatUrl, { fetchImpl: blocked, timeout: 5 }), /timed out/);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(fetchConversation(chatUrl, { fetchImpl: blocked, signal: controller.signal }), { name: 'AbortError' });
});

test('visible message IDs support modern attributes and exclude hidden workspaces', () => {
    const window = windowFor(`
        <div hidden><section data-turn="assistant"><div data-message-author-role="assistant">OLD CHAT</div></section></div>
        <section data-turn="user" data-testid="conversation-turn-0"><div data-message-author-role="user" data-message-id="u"><div data-user-message-bubble>Line 1\nLine 2</div></div></section>
        <section data-turn="assistant" data-testid="conversation-turn-1"><div data-chatgpt-selection-message-id="a"><div data-markdown-text-style="assistant-message"><h1>Title</h1><p>Hello <strong>world</strong>.</p><button aria-label="Copy response">Copy</button></div></div></section>`);
    const turns = mountedTurns(window.document);
    assert.deepEqual(turns.map(({ role, id }) => ({ role, id })), [{ role: 'user', id: 'u' }, { role: 'assistant', id: 'a' }]);
    const staleWorkspace = window.document.createElement('main');
    staleWorkspace.hidden = true;
    staleWorkspace.innerHTML = '<section data-turn="assistant"><p>PREVIOUS WORKSPACE</p></section>';
    window.document.body.insertBefore(staleWorkspace, window.document.body.firstChild);
    assert.equal(mountedTurns(window.document).length, 2);
});

async function runBookmarklet({ apiAvailable = true, clipboardAvailable = true, assistantText = 'Answer with **formatting**.' } = {}) {
    const window = windowFor('<section data-turn="user"><div data-message-id="u" data-message-author-role="user"><p>Question</p></div></section>');
    const data = tree([node('u', null, 'user', 'Question'), node('a', 'u', 'assistant', assistantText)]);
    const copied = [];
    const downloads = [];
    const blobs = [];
    const timerDelays = [];
    window.Element.prototype.attachShadow = function () {
        const root = window.document.createElement('div');
        Object.defineProperty(this, 'shadowRoot', { value: root });
        return root;
    };
    window.Element.prototype.replaceChildren = function (...children) {
        while (this.firstChild) this.removeChild(this.firstChild);
        children.forEach((child) => this.appendChild(child));
    };
    const createElement = window.document.createElement.bind(window.document);
    Object.defineProperty(window.document, 'createElement', { value: (name, ...args) => {
        const element = createElement(name, ...args);
        if (name === 'a') Object.defineProperty(element, 'click', { value() { downloads.push({ name: this.download, href: this.href }); } });
        if (name === 'textarea') element.select = () => {};
        return element;
    } });
    window.navigator.clipboard = { writeText: async (text) => {
        if (!clipboardAvailable) throw new Error('Clipboard denied');
        copied.push(text);
    } };
    window.AbortController = AbortController;
    window.Blob = Blob;
    window.URL = class extends URL {
        static createObjectURL(blob) { blobs.push(blob); return 'blob:test-export'; }
        static revokeObjectURL() {}
    };
    window.setTimeout = (callback, delay) => {
        timerDelays.push(delay);
        const timer = setTimeout(callback, delay);
        timer.unref();
        return timer;
    };
    window.clearTimeout = clearTimeout;
    window.fetch = async (url) => {
        if (!apiAvailable) return { ok: false, status: 403 };
        return { ok: true, json: async () => url.endsWith('/api/auth/session') ? { accessToken: 'test-only-token' } : data };
    };
    const bundle = await readFile(new URL('../dist/gpt2md.bookmarklet.js', import.meta.url), 'utf8');
    const code = decodeURI(bundle).replace(/^javascript:/, '');
    const context = vm.createContext(window);
    vm.runInContext(code, context);
    await new Promise((resolve) => setImmediate(resolve));
    const host = window.document.getElementById('gpt2md-export');
    const root = host.shadowRoot;
    const click = async (name) => {
        const element = Array.from(root.querySelectorAll('button')).find((button) => button.textContent === name);
        assert.ok(element, `Expected button: ${name}`);
        element.click();
        await new Promise((resolve) => setImmediate(resolve));
    };
    return { window, root, host, code, context, copied, downloads, blobs, timerDelays, click };
}

test('built bookmarklet opens controls, copies/downloads Markdown and avoids duplicate panels', async () => {
    const app = await runBookmarklet();
    assert.deepEqual(app.timerDelays, [15_000, 60_000]);
    assert.match(app.root.querySelector('[role="status"]').textContent, /2 messages ready/);
    await app.click('Copy Markdown');
    assert.match(app.copied[0], /# PROMPT 1\n\nQuestion/);
    assert.match(app.copied[0], /# RESPONSE 1\n\nAnswer with \*\*formatting\*\*\./);
    await app.click('Download .md');
    assert.equal(app.downloads[0].name, 'Test conversation.md');
    assert.equal(await app.blobs[0].text(), app.copied[0]);
    assert.equal(app.blobs[0].type, 'text/markdown;charset=utf-8');
    vm.runInContext(app.code, app.context);
    assert.equal(app.window.document.querySelectorAll('#gpt2md-export').length, 1);
    await app.click('Close');
    assert.equal(app.window.document.getElementById('gpt2md-export'), null);
});

test('built bookmarklet stops with an error when the direct read fails', async () => {
    const app = await runBookmarklet({ apiAvailable: false });
    assert.match(app.root.querySelector('[role="status"]').textContent, /Export failed\.[\s\S]*403/);
    assert.deepEqual(Array.from(app.root.querySelectorAll('button')).map((button) => button.textContent), ['Close']);
    assert.equal(app.downloads.length, 0);
    assert.equal(app.copied.length, 0);
    await app.click('Close');
    assert.equal(app.window.document.getElementById('gpt2md-export'), null);
});

test('built bookmarklet offers manual copy after clipboard failure', async () => {
    const app = await runBookmarklet({ clipboardAvailable: false });
    await app.click('Copy Markdown');
    const textarea = app.root.querySelector('textarea');
    assert.ok(textarea);
    assert.match(textarea.value, /# PROMPT 1\n\nQuestion/);
    assert.match(textarea.value, /# RESPONSE 1/);
    assert.equal(app.downloads.length, 0);
    await app.click('Download .md');
    assert.equal(await app.blobs[0].text(), textarea.value);
});

test('the panel shows counts while export notes remain in the copied and downloaded Markdown', async () => {
    const app = await runBookmarklet({ assistantText: 'Answer. <Widget/>' });
    const status = app.root.querySelector('[role="status"]');
    assert.equal(status.textContent, '2 messages ready.');
    assert.equal(app.root.querySelectorAll('small').length, 0);
    assert.doesNotMatch(app.root.textContent, /labelled placeholders|Export note:|using your ChatGPT session/);
    await app.click('Copy Markdown');
    assert.equal(status.textContent, 'Copied 2 messages to clipboard.');
    assert.match(app.copied[0], /> Export note: Some rich content/);
    await app.click('Download .md');
    assert.equal(status.textContent, 'Download started: 2 messages.');
    assert.equal(await app.blobs[0].text(), app.copied[0]);
});
