import test from 'node:test';
import assert from 'node:assert/strict';
import domino from '@mixmark-io/domino';
import { parseConversation } from '../src/conversation.js';
import { codeFence, mapProse, normalizeMath, renderMarkdown } from '../src/markdown.js';
import { restoreSvgFigures, serializeSvg } from '../src/svg.js';
import { mountedTurns, mountedSvgFigures } from '../src/dom.js';

const rawSvg = '<svg viewBox="0 0 120 40" width="100%"><path d="M0 20 H100" strokeWidth="2"/><text x="60" y="15" textAnchor="middle" fontSize="12">Figure A</text></svg>';
const fallbackSvg = '<svg width="100%" viewBox="0 0 120 40"><path stroke-width="2" d="M0 20 H100"></path><text font-size="12" text-anchor="middle" y="15" x="60">Figure A</text></svg>';

function answer(original, fallback, options) {
    return parseConversation({
        title: 'Rendering example', current_node: 'answer', mapping: {
            answer: { parent: null, children: [], message: {
                id: 'answer', author: { role: 'assistant' }, content: { content_type: 'text', parts: [original] },
                metadata: fallback === undefined ? {} : { model_dil_v2: { fallbackMarkdown: fallback } },
            } },
        },
    }, options);
}

test('display maths has exactly one empty line on each side, including pre-existing spacing', () => {
    const expected = 'Before\n\n$$\nx^2+y^2\n$$\n\nAfter';
    for (const gap of ['\n', '\n\n', '\n\n\n\n', ' \n \n\n']) {
        assert.equal(normalizeMath(`Before${gap}\\[\nx^2+y^2\n\\]${gap}After`), expected);
        assert.equal(normalizeMath(`Before${gap}$$\nx^2+y^2\n$$${gap}After`), expected);
    }
    assert.equal(normalizeMath(normalizeMath(expected)), expected);
    assert.equal(normalizeMath('Before\\[x^2+y^2\\]After'), expected);
});

test('maths formatting preserves equation lines, surrounding indentation and unrelated spacing', () => {
    const equation = '\\begin{matrix}\na & b \\\\\n\nc & d\n\\end{matrix}';
    const result = normalizeMath(`Before\n\n\\[\n${equation}\n\\]\n\n\n    - Nested item\n\n\nUnrelated paragraph`);
    assert.equal(result, `Before\n\n$$\n${equation}\n$$\n\n    - Nested item\n\n\nUnrelated paragraph`);
    assert.equal(normalizeMath('Before\n\n$$a$$\n\n\n$$b$$\n\nAfter'), 'Before\n\n$$\na\n$$\n\n$$\nb\n$$\n\nAfter');
});

test('maths conversion leaves literal inline code and fenced code unchanged', () => {
    const code = codeFence('Before\n\n\n\\[x\\]\n\n\n$$\ny\n$$\n\n\nAfter', 'markdown');
    const input = `Inline \\(x\\) with \`\\[literal\\]\` and \`$$literal$$\`.\n\n${code}`;
    const result = normalizeMath(input);
    assert.equal(result, `Inline $x$ with \`\\[literal\\]\` and \`$$literal$$\`.\n\n${code}`);
});

test('an SVG figure fenced by the supplied fallback is restored as inline markup', () => {
    const original = `Before\n\n<box>\n${rawSvg}\n</box>\n\nAfter`;
    const fallback = `Before\n\n${codeFence(fallbackSvg, 'svg')}\n\nAfter`;
    const result = renderMarkdown(answer(original, fallback));
    assert.ok(result.includes(`Before\n\n${fallbackSvg}\n\nAfter`));
    assert.doesNotMatch(result, /```svg|Diagram:|<box>/);
    assert.ok(result.includes('<text font-size="12" text-anchor="middle"'));
});

test('intentional SVG code blocks, inline examples and SVG code messages stay copyable', () => {
    for (const fence of ['```', '~~~~']) {
        const example = `${fence}svg\n${rawSvg}\n${fence}`;
        const original = `Source example:\n\n${example}\n\nInline \`${rawSvg}\``;
        assert.equal(restoreSvgFigures(original, original), original);
        assert.ok(renderMarkdown(answer(original, original)).includes(example));
    }
    const result = parseConversation({ current_node: 'a', mapping: {
        a: { parent: null, message: { author: { role: 'assistant' }, content: { content_type: 'code', language: 'svg', text: rawSvg } } },
    } });
    assert.equal(result.messages[0].markdown, codeFence(rawSvg, 'svg'));
});

test('a rendered figure does not unwrap a different SVG code example or an outer code fence', () => {
    const different = fallbackSvg.replace('Figure A', 'Example B');
    const fallback = `${codeFence(fallbackSvg, 'svg')}\n\n${codeFence(different, 'svg')}\n\n${codeFence(codeFence(fallbackSvg, 'svg'), 'markdown')}`;
    const restored = restoreSvgFigures(fallback, rawSvg);
    assert.ok(restored.startsWith(fallbackSvg));
    assert.ok(restored.includes(codeFence(different, 'svg')));
    assert.ok(restored.includes(codeFence(codeFence(fallbackSvg, 'svg'), 'markdown')));
    const ambiguous = `${rawSvg}\n\n${codeFence(rawSvg, 'svg')}`;
    assert.equal(restoreSvgFigures(codeFence(fallbackSvg, 'svg'), ambiguous), codeFence(fallbackSvg, 'svg'));
});

test('raw SVG figures retain all markup through prose and maths conversions', () => {
    const figure = '<svg viewBox="0 0 100 40"><title># Title</title><text>literal `ticks` and \\(math\\)</text></svg>';
    const result = renderMarkdown(answer(`Before\n\n${figure}\n\n\\[x\\]\n\nAfter`));
    assert.ok(result.includes(figure));
    assert.ok(result.includes('$$\nx\n$$'));
    assert.equal(mapProse(figure, (prose) => prose.toUpperCase()), figure);
    assert.equal(serializeSvg(rawSvg), rawSvg.replace('strokeWidth', 'stroke-width').replace('textAnchor', 'text-anchor').replace('fontSize', 'font-size'));
});

test('a figure omitted by the fallback is restored before its next unique paragraph', () => {
    const after = 'The equation describes the following system:';
    const original = `An introduction.\n\n<box>\n${rawSvg}\n</box>\n\n${after}\n\n\\[x=1\\]`;
    const fallback = `An introduction.\n\n${after.replace(':', '\\:')}\n\n\\[x=1\\]`;
    const result = answer(original, fallback);
    assert.ok(result.messages[0].markdown.includes(`${serializeSvg(rawSvg)}\n\n${after.replace(':', '\\:')}`));
    assert.equal(result.warnings.length, 0);
    assert.doesNotMatch(result.messages[0].markdown, /```svg/);
});

test('an omitted figure is retained at the end with a note when placement is ambiguous', () => {
    const warnings = new Set();
    const result = restoreSvgFigures('Changed explanation.', `Original explanation.\n\n${rawSvg}`, warnings);
    assert.equal(result, `Changed explanation.\n\n${serializeSvg(rawSvg)}`);
    assert.match([...warnings].join(' '), /restored at the end/);
});

test('drawing templates use their rendered SVG from the matching message without evaluating source', () => {
    const template = '<svg viewBox="0 0 120 40">{#each [0,1] as i}<text x={i*20}>{i}</text>{/each}<text>Template figure</text></svg>';
    const rendered = '<svg viewBox="0 0 120 40"><text x="0">0</text><text x="20">1</text><text>Template figure</text></svg>';
    const window = domino.createWindow(`<main>
        <section data-turn="assistant"><div data-message-id="other" data-message-author-role="assistant">${rawSvg}</div></section>
        <section data-turn="assistant"><div data-message-id="answer" data-message-author-role="assistant">${rendered}<pre><svg viewBox="0 0 1 1"></svg></pre></div></section>
        <section data-turn="assistant" hidden><div data-message-id="hidden" data-message-author-role="assistant">${rendered}</div></section>
    </main>`);
    const renderedSvgs = mountedSvgFigures(mountedTurns(window.document));
    assert.deepEqual(renderedSvgs.get('answer'), [rendered]);
    assert.equal(renderedSvgs.has('hidden'), false);
    const following = 'This paragraph explains the figure.';
    const result = answer(`Before\n\n${template}\n\n${following}`, `Before\n\n${following}`, { renderedSvgs });
    assert.ok(result.messages[0].markdown.includes(`${rendered}\n\n${following}`));
    assert.doesNotMatch(result.messages[0].markdown, /#each|i\*20|view in original/);
    assert.equal(result.warnings.length, 0);
});

test('an unloaded drawing template gets a reference instead of invalid SVG or guessed geometry', () => {
    const template = '<svg viewBox="0 0 120 40">{#each [0,1] as i}<text x={i*20}>{i}</text>{/each}<text>Template figure</text></svg>';
    for (const fallback of [undefined, 'Before\n\nThis paragraph explains the figure.']) {
        const result = answer(`Before\n\n${template}\n\nThis paragraph explains the figure.`, fallback);
        assert.match(result.messages[0].markdown, /SVG diagram.*view in original conversation/);
        assert.doesNotMatch(result.messages[0].markdown, /<svg|#each|i\*20/);
        assert.ok(result.warnings.length);
    }
});

test('a template with usable SVG in the supplied Markdown gets no missing-diagram note', () => {
    const template = '<svg viewBox="0 0 120 40">{#each [0,1] as i}<text x={i*20}>{i}</text>{/each}<text>Energy levels</text></svg>';
    const rendered = '<svg viewBox="0 0 120 40"><text x="0">0</text><text x="20">1</text><text>Energy levels</text></svg>';
    for (const fallback of [rendered, codeFence(rendered, 'svg')]) {
        const result = answer(template, fallback);
        assert.equal(result.messages[0].markdown, rendered);
        assert.equal(result.warnings.length, 0);
    }
});

test('duplicate observations of the same rendered SVG do not create a missing-diagram note', () => {
    const template = '<svg viewBox="0 0 120 40"><text x={i}>Energy levels</text></svg>';
    const rendered = '<svg viewBox="0 0 120 40"><text x="20">Energy levels</text></svg>';
    const result = answer(template, '', { renderedSvgs: new Map([['answer', [rendered, rendered]]]) });
    assert.equal(result.messages[0].markdown, rendered);
    assert.equal(result.warnings.length, 0);
});

test('a missing-diagram note identifies the omitted figure without claiming a page rendering state', () => {
    const template = '<svg viewBox="0 0 120 40"><text x={i}>Missing energy diagram</text></svg>';
    const result = answer(`${rawSvg}\n\n${template}`, fallbackSvg);
    assert.ok(result.messages[0].markdown.includes(fallbackSvg));
    assert.match(result.messages[0].markdown, /SVG diagram “Missing energy diagram”: view in original conversation/);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /Missing energy diagram.*labelled reference/);
    assert.doesNotMatch(result.warnings[0], /Figure A|rendered in the page|drawing-template/);
});

test('a deliberate SVG code example cannot satisfy a missing drawing template', () => {
    const template = '<svg viewBox="0 0 120 40"><text x={i}>Energy levels</text></svg>';
    const example = codeFence('<svg viewBox="0 0 120 40"><text x="20">Energy levels</text></svg>', 'svg');
    const result = answer(`${template}\n\nCopyable example:\n\n${example}`, `Copyable example:\n\n${example}`);
    assert.ok(result.messages[0].markdown.includes(example));
    assert.match(result.messages[0].markdown, /SVG diagram “Energy levels”: view in original conversation/);
    assert.equal(result.warnings.length, 1);
});
