import { label, mapProse } from './markdown.js';

const figures = (text) => text.match(/<svg\b[^>]*>[\s\S]*?<\/svg\s*>/gi) || [];
const blank = (text) => text.replace(/[^\n]/g, ' ');
const isTemplate = (figure) => /\{[#/:@]|=\s*\{|>\s*\{[^}]+\}\s*</.test(figure);

function svgLabels(figure) {
    return [...figure.matchAll(/<(?:text|title|desc)\b[^>]*>([\s\S]*?)<\/(?:text|title|desc)>/gi)]
        .map((match) => match[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()).filter((text) => text && !/[{}]/.test(text));
}

export function svgReference(figure, warnings) {
    const title = figure.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1].replace(/<[^>]+>/g, '').trim()
        || svgLabels(figure).sort((a, b) => b.length - a.length)[0];
    const description = `SVG diagram${title ? ` “${label(title)}”` : ''}`;
    warnings.add(`${description} could not be included as SVG; a labelled reference marks its position.`);
    return `[${description}: view in original conversation]`;
}

export function serializeSvg(figure) {
    const presentation = /^(?:strokeWidth|strokeLinecap|strokeLinejoin|strokeDasharray|strokeDashoffset|strokeOpacity|fillOpacity|fillRule|clipRule|clipPath|fontSize|fontFamily|fontWeight|fontStyle|textAnchor|dominantBaseline|alignmentBaseline|stopColor|stopOpacity|pointerEvents)$/;
    return figure.replace(/<(?:[^<>"']|"[^"]*"|'[^']*')+>/g, (tag) => tag.replace(/([\w:.-]+)(\s*=\s*)("[^"]*"|'[^']*')/g, (_, name, equals, value) => {
        const attribute = presentation.test(name) ? name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
            : name === 'className' ? 'class' : name;
        return `${attribute}${equals}${value}`;
    }));
}

export function resolveSvgFigure(figure, mounted = []) {
    // The same rendering may occur more than once in the page or supplied Markdown.
    const candidates = [...new Map(mounted.filter((candidate) => !isTemplate(candidate))
        .map((candidate) => [signature(candidate), candidate])).values()];
    const exact = candidates.filter((candidate) => signature(candidate) === signature(figure));
    if (exact.length === 1) return exact[0];
    const viewBox = figure.match(/\bviewBox\s*=\s*(["'])(.*?)\1/i)?.[2];
    const labels = svgLabels(figure);
    const matches = candidates.filter((candidate) => viewBox && labels.length
        && candidate.match(/\bviewBox\s*=\s*(["'])(.*?)\1/i)?.[2] === viewBox
        && labels.every((text) => candidate.includes(text)));
    if (matches.length === 1) return matches[0];
    // Drawing templates are not SVG. Keep an explicit reference when no rendered copy is mounted.
    if (isTemplate(figure)) return null;
    return serializeSvg(figure);
}

// Compare markup without running or rendering it. React-style attribute names, quote
// styles and serialization whitespace can differ between raw parts and fallback Markdown.
function signature(markup) {
    const tokens = markup.replace(/<!--[\s\S]*?-->/g, '').match(/<(?:[^<>"']|"[^"]*"|'[^']*')+>|[^<]+/g) || [];
    const result = [];
    for (const token of tokens) {
        if (token[0] !== '<') {
            const text = token.replace(/\s+/g, ' ').trim();
            if (text) result.push(['text', text]);
            continue;
        }
        const tag = token.match(/^<\s*(\/?)([\w:.-]+)/);
        if (!tag) return null;
        const name = tag[2].toLowerCase();
        if (tag[1]) { result.push(['end', name]); continue; }
        const attributes = [...token.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^{}]*)\})/g)]
            .map(([, key, double, single, expression]) => [key.replace(/-/g, '').toLowerCase(), double ?? single ?? expression])
            .sort(([a], [b]) => a.localeCompare(b));
        result.push(['start', name, attributes]);
        if (/\/\s*>$/.test(token)) result.push(['end', name]);
    }
    return JSON.stringify(result);
}

// Markdown escaping and layout whitespace can differ around a missing figure.
function searchable(text) {
    let content = '';
    const positions = [];
    for (let i = 0; i < text.length; i++) {
        if (/\s/.test(text[i])) continue;
        if (text[i] === '\\' && /[!"#$%&'()*+,\-./:;<=>?@[\\\\\]^_`{|}~]/.test(text[i + 1] || '')) continue;
        content += text[i];
        positions.push(i);
    }
    return { content, positions };
}

export function restoreSvgFigures(markdown, original, warnings = new Set(), mounted = []) {
    const examples = new Set();
    const hideCode = (block) => {
        figures(block).forEach((figure) => examples.add(signature(figure)));
        return blank(block);
    };
    const visibleSource = mapProse(original, (text) => text, {
        inlineCode: hideCode, fencedCode: hideCode,
    });
    // A usable rendered copy can also be supplied by the Markdown fallback itself.
    // Exclude deliberate source examples and SVG embedded inside other code blocks.
    const supplied = [];
    const remember = (figure) => {
        if (!isTemplate(figure) && !examples.has(signature(figure))) supplied.push(figure);
        return figure;
    };
    mapProse(markdown, (text) => text, {
        svg: remember,
        fencedCode: (block, { info, content }) => {
            const figure = info.toLowerCase() === 'svg' && figures(content)[0];
            if (figure && content.trim() === figure) remember(figure);
            return block;
        },
    });
    const rendered = new Map([...visibleSource.matchAll(/<svg\b[^>]*>[\s\S]*?<\/svg\s*>/gi)]
        .map((match) => {
            const figure = resolveSvgFigure(match[0], mounted) || resolveSvgFigure(match[0], supplied);
            return [signature(figure || match[0]), { figure, original: match[0], end: match.index + match[0].length }];
        }));
    rendered.delete(null);
    if (!rendered.size) return markdown;
    let restored = mapProse(markdown, (text) => text, {
        fencedCode: (block, { info, content }) => {
            if (info.toLowerCase() !== 'svg') return block;
            const figure = figures(content)[0];
            if (!figure || content.trim() !== figure) return block;
            const key = signature(figure);
            // Ambiguous duplicates stay fenced: a literal code example must remain copyable.
            return rendered.has(key) && !examples.has(key) ? figure : block;
        },
    });
    const present = new Set(figures(restored).map(signature));
    for (const [key, { figure, original, end }] of rendered) {
        if (present.has(key)) continue;
        const replacement = figure || `> ${svgReference(original, warnings)}`;
        const following = visibleSource.slice(end).replace(/<\/?(?:box|row|grid|column|text|title|description|list|item)\b[^>]*>/gi, '').trimStart().split(/\n[ \t]*\n/)[0];
        const anchor = searchable(following).content;
        const prose = mapProse(restored, (text) => text, { fencedCode: blank, inlineCode: blank, svg: blank });
        const haystack = searchable(prose);
        const index = anchor.length >= 16 ? haystack.content.indexOf(anchor) : -1;
        if (index >= 0 && haystack.content.indexOf(anchor, index + 1) < 0) {
            const offset = haystack.positions[index];
            const paragraph = restored.lastIndexOf('\n\n', offset);
            const insertion = paragraph < 0 ? 0 : paragraph + 2;
            restored = `${restored.slice(0, insertion)}${replacement}\n\n${restored.slice(insertion)}`;
        } else {
            restored += `\n\n${replacement}`;
            if (figure) warnings.add('A figure missing from the supplied Markdown was restored at the end of its response.');
        }
    }
    return restored;
}
