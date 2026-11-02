// Keep code and SVG figures opaque to prose conversions (headings, maths, layout tags).
export function mapProse(markdown, transform, { fencedCode = (block) => block, svg = (figure) => figure, inlineCode = (code) => code } = {}) {
    const inline = (text) => {
        const tokens = /`+|<svg\b/gi;
        let cursor = 0;
        let result = '';
        let opening;
        while ((opening = tokens.exec(text))) {
            if (opening[0][0] === '<') {
                const figure = text.slice(opening.index).match(/^<svg\b[^>]*>[\s\S]*?<\/svg\s*>/i)?.[0];
                if (!figure) continue;
                result += transform(text.slice(cursor, opening.index)) + svg(figure);
                cursor = opening.index + figure.length;
                tokens.lastIndex = cursor;
                continue;
            }
            const escapes = text.slice(0, opening.index).match(/\\+$/)?.[0].length || 0;
            if (escapes % 2) continue;
            const ticks = /`+/g;
            ticks.lastIndex = tokens.lastIndex;
            let closing;
            while ((closing = ticks.exec(text)) && closing[0].length !== opening[0].length) { /* Find the matching run. */ }
            if (!closing) continue;
            result += transform(text.slice(cursor, opening.index)) + inlineCode(text.slice(opening.index, closing.index + closing[0].length));
            cursor = closing.index + closing[0].length;
            tokens.lastIndex = cursor;
        }
        return result + transform(text.slice(cursor));
    };
    let fence = null;
    let prose = '';
    let output = '';
    for (const line of markdown.split('\n')) {
        const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
        if (!fence && marker) {
            output += inline(prose);
            prose = '';
            fence = { marker: marker[1], info: marker[2].trim(), lines: [line] };
        } else if (fence) {
            fence.lines.push(line);
            if (new RegExp(`^ {0,3}${fence.marker[0]}{${fence.marker.length},}\\s*$`).test(line)) {
                output += `${fencedCode(fence.lines.join('\n'), { info: fence.info, content: fence.lines.slice(1, -1).join('\n') })}\n`;
                fence = null;
            }
        } else {
            prose += `${line}\n`;
        }
    }
    if (fence) output += `${fence.lines.join('\n')}\n`;
    return (output + inline(prose)).replace(/\n$/, '');
}

export function normalizeMath(markdown) {
    return mapProse(markdown, (prose) => {
        let output = '';
        let cursor = 0;
        for (const match of prose.matchAll(/(?<!\\)(?:\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$)/g)) {
            output += prose.slice(cursor, match.index);
            // Consume the existing boundary before adding exactly one empty line.
            output = output.replace(/[ \t]*(?:\r?\n[ \t]*)*$/, '');
            output += `\n\n$$\n${(match[1] ?? match[2]).trim()}\n$$\n\n`;
            cursor = match.index + match[0].length;
            // Skip blank lines, keeping indentation on the following nonblank line.
            cursor += prose.slice(cursor).match(/^[ \t]*(?:\r?\n[ \t]*(?=\r?\n))*\r?\n?/)?.[0].length || 0;
        }
        return (output + prose.slice(cursor)).replace(/\\\(([\s\S]*?)\\\)/g, (_, math) => `$${math}$`);
    });
}

export const demoteHeadings = (text) => mapProse(text, (prose) => prose
    .replace(/^#(?=\s)/gm, '##')
    .replace(/^([^\n]+)\n={2,}[ \t]*$/gm, '## $1'));

export function codeFence(text, language = '') {
    const runs = String(text).match(/`+/g) || [];
    const fence = '`'.repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
    return `${fence}${String(language).replace(/[^\w.+-]/g, '')}\n${text}\n${fence}`;
}

export const label = (text) => String(text || '').replace(/\s+/g, ' ').replace(/[\\[\]<>*_`]/g, '\\$&').trim();

export function safeUrl(value) {
    try {
        const url = new URL(value);
        return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
    } catch {
        return null;
    }
}

export function link(title, url) {
    const href = safeUrl(url);
    return href ? `[${label(title || new URL(href).hostname)}](<${href.replace(/>/g, '%3E')}>)` : label(title);
}

export function renderMarkdown({ title, messages, url, warnings = [] }) {
    const counts = { user: 0, assistant: 0 };
    const body = messages.map(({ role, markdown }) => {
        const heading = role === 'user' ? 'PROMPT' : 'RESPONSE';
        return `# ${heading} ${++counts[role]}\n\n${demoteHeadings(markdown.trim())}`;
    }).join('\n\n');
    const notes = [...new Set(warnings)].map((note) => `> Export note: ${note}`).join('\n>\n');
    return `# ${label(title || 'ChatGPT conversation')}\n\n${url ? `Source: ${link('Original conversation', url)}\n\n` : ''}${notes ? `${notes}\n\n` : ''}${body}\n`;
}
