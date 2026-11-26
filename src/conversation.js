import { codeFence, label, link, mapProse, normalizeMath } from './markdown.js';
import { restoreSvgFigures, resolveSvgFigure, svgReference } from './svg.js';

export function conversationId(url) {
    const { hostname, pathname, protocol } = new URL(url);
    if (protocol !== 'https:' || !['chatgpt.com', 'chat.openai.com'].includes(hostname)) return null;
    return pathname.match(/\/c\/([\w-]+)(?:\/|$)/)?.[1] || null;
}

// Fail closed on a broken tree instead of silently exporting only its tail.
export function activeBranch(data, visibleIds = []) {
    const mapping = data?.mapping;
    if (!mapping || typeof mapping !== 'object' || !mapping[data.current_node]) {
        throw new Error('The saved conversation has an unfamiliar structure.');
    }
    const byMessageId = new Map(Object.entries(mapping).map(([id, node]) => [node.message?.id || id, id]));
    const walk = (start) => {
        const seen = new Set();
        const nodes = [];
        let id = start;
        while (id) {
            if (seen.has(id) || !mapping[id]) throw new Error('The saved conversation branch is incomplete.');
            seen.add(id);
            nodes.push(mapping[id]);
            id = mapping[id].parent;
        }
        return nodes.reverse();
    };
    // A regenerated/edited branch selected in the UI may differ from the server's current_node.
    const visible = visibleIds.map((id) => byMessageId.get(id)).filter(Boolean);
    let branch = walk(data.current_node);
    const branchIds = new Set(branch.map((node) => node.message?.id));
    if (visible.some((id) => !branchIds.has(mapping[id].message?.id))) {
        // The last mounted message is the safest endpoint; never guess an unseen child branch.
        branch = walk(visible.at(-1));
        if (branch.at(-1).children?.length) {
            throw new Error('The selected branch has more saved messages. Scroll to its last reply and run the bookmarklet again.');
        }
    }
    return branch;
}

function chartMarkdown(reference) {
    const data = reference.data || {};
    let chart = data.content;
    if (typeof chart === 'string') {
        try { chart = JSON.parse(chart); } catch { /* Preserve source below. */ }
    }
    const title = chart?.meta?.title || chart?.title || 'Interactive chart';
    const rows = chart?.formattedData || chart?.data;
    if (Array.isArray(rows) && rows.length && rows.every((row) => row && typeof row === 'object' && !Array.isArray(row))) {
        const keys = [...new Set(rows.flatMap(Object.keys))];
        const cell = (value) => String(typeof value === 'object' && value !== null ? JSON.stringify(value) : value ?? '')
            .replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
        return `**${label(title)}**\n\n| ${keys.map(cell).join(' | ')} |\n| ${keys.map(() => '---').join(' | ')} |\n${rows.map((row) => `| ${keys.map((key) => cell(row[key])).join(' | ')} |`).join('\n')}`;
    }
    return `> [${label(title)}: source data]\n\n${codeFence(typeof chart === 'string' ? chart : JSON.stringify(chart ?? data, null, 2), data.language || 'json')}`;
}

function richText(text, metadata, warnings, renderedFigures) {
    const sources = new Map();
    const files = new Map();
    const references = metadata.content_references || [];
    const remember = (item) => {
        if (!item || typeof item !== 'object') return;
        const url = item.url || item.source?.url;
        const title = item.title || item.source?.title;
        const ids = [item.ref_id, ...(item.refs || []).map((ref) => typeof ref === 'string' ? ref : `turn${ref.turn_index}${ref.ref_type}${ref.ref_index}`)].filter(Boolean);
        for (const id of ids) sources.set(id, link(title, url) || '[Source unavailable]');
    };
    for (const item of [...references, ...(metadata.citations || [])]) {
        remember(item);
        for (const child of item.items || []) remember(child);
    }
    const results = metadata.model_dil_v2?.appData?.opGenui?.componentResults || {};
    for (const component of Object.values(results)) {
        for (const item of component?.state?.items || []) remember(item);
        const state = component?.state;
        if (component?.componentName === 'FileCite' && state?.refid) {
            files.set(state.refid, link(state.file_name || 'Attached file', state.safe_file_url));
        }
    }
    const missing = (type) => {
        warnings.add('Some rich content is represented by labelled placeholders; open the original conversation for interactive features.');
        return `[${label(type || 'Interactive content')}: view in original conversation]`;
    };
    const resolve = (ids, file = false) => ids.map((id) => (file ? files : sources).get(id)
        || missing(file ? 'File citation' : 'Source citation')).join(' ');
    const withWidgets = mapProse(text, (prose) => {
        for (const reference of references) {
            if (!reference.matched_text) continue;
            if (reference.type !== 'client_defined_widget') {
                if (reference.url) prose = prose.split(reference.matched_text).join(link(reference.title, reference.url));
                continue;
            }
            // Copy-code controls are also widgets. They must never consume the code itself.
            if (reference.category === 'visualization' || reference.data?.widget_type?.includes('chart')) {
                prose = prose.split(reference.matched_text).join(`\n\n${chartMarkdown(reference)}\n\n`);
            }
        }
        return prose;
    }, { svg: (figure) => resolveSvgFigure(figure, renderedFigures) || svgReference(figure, warnings) });
    // A widget can insert a fenced source block. Protect that block on this pass too.
    return normalizeMath(mapProse(withWidgets, (prose) => prose
            .replace(/\uE200([^\uE201]*)\uE201/g, (_, payload) => {
                const [kind, ...args] = payload.split('\uE202');
                if (kind === 'cite' || kind === 'filecite') return resolve(args.filter((id) => !/^L\d/.test(id)), kind === 'filecite');
                if (kind === 'url') return link(args[0], args[1]);
                if (kind === 'entity') {
                    try { return label(JSON.parse(args[0])[1]); } catch { return missing('Entity'); }
                }
                return missing(kind === 'genui' ? 'Interactive element' : kind);
            })
            .replace(/<(Cite|FileCite)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, type, ids) => resolve(ids.split(/[\s,]+/).filter(Boolean), type.toLowerCase() === 'filecite'))
            .replace(/<(?:Chart|Image|Video|Widget)\b[^>]*\/>/gi, (tag) => missing(tag.match(/\w+/)[0]))
            .replace(/<(Chart|Image|Video|Widget)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, type, content) => `${missing(type)}${content ? `\n\n${content}` : ''}`)
            .replace(/<\/?(?:box|row|grid|column|text|title|description|list|item)\b[^>]*>/gi, '\n')));
}

function contentPart(part, warnings) {
    if (typeof part === 'string') return part;
    if (!part || typeof part !== 'object') return '';
    const type = part.content_type || 'unknown';
    if (typeof part.text === 'string') return part.text;
    if (typeof part.transcription === 'string') return part.transcription;
    if (Array.isArray(part.parts)) return part.parts.map((item) => contentPart(item, warnings)).join('\n\n');
    warnings.add('Images, audio, video and attachments are referenced, not embedded in the Markdown file.');
    const name = type.includes('image') ? 'Image' : type.includes('audio') ? 'Audio' : type.includes('video') ? 'Video' : `Unsupported content: ${type}`;
    return `> [${label(name)}: view in original conversation]`;
}

export function parseConversation(data, { visibleIds = [], url = '', renderedSvgs = new Map() } = {}) {
    const messages = [];
    const warnings = new Set();
    const append = (role, markdown, id) => {
        if (!markdown.trim()) return;
        const previous = messages.at(-1);
        if (role === 'assistant' && previous?.role === role) previous.markdown += `\n\n${markdown}`;
        else messages.push({ role, markdown, id });
    };
    for (const { message } of activeBranch(data, visibleIds)) {
        if (!message) continue;
        const role = message.author?.role;
        const metadata = message.metadata || {};
        const content = message.content || {};
        if (metadata.is_visually_hidden_from_conversation) continue;
        if (role === 'tool' && content.content_type === 'multimodal_text') {
            // Image generation can return a tool node with no assistant text afterwards.
            const media = (content.parts || []).filter((part) => part && typeof part === 'object'
                && /image|audio|video/.test(part.content_type || ''));
            if (media.length) append('assistant', media.map((part) => contentPart(part, warnings)).join('\n\n'), message.id);
            continue;
        }
        if (role === 'assistant' && /^canmore\./.test(message.recipient || '')) {
            // Canvas changes live outside the transcript. Keep the event without presenting
            // an earlier source revision as the current document or executing update patterns.
            warnings.add('Canvas documents are referenced; export the current document from Canvas separately.');
            append('assistant', '> [Canvas document created or updated: view in original conversation]', message.id);
            continue;
        }
        if (!['user', 'assistant'].includes(role)
            || (message.recipient && message.recipient !== 'all')
            || ['analysis', 'commentary', 'justify', 'confidence'].includes(message.channel)
            || ['thoughts', 'reasoning_recap', 'model_editable_context', 'user_editable_context'].includes(content.content_type)) continue;
        if (message.status === 'in_progress') throw new Error('ChatGPT is still responding. Wait for it to finish, then export again.');
        let markdown;
        const fallback = metadata.model_dil_v2?.fallbackMarkdown;
        if (content.content_type === 'code') {
            markdown = codeFence(content.text || '', content.language);
        } else {
            const original = Array.isArray(content.parts) ? content.parts.map((part) => contentPart(part, warnings)).join('\n\n')
                : contentPart(content, warnings);
            const renderedFigures = renderedSvgs.get(message.id) || [];
            const raw = typeof fallback === 'string' && fallback.trim() ? restoreSvgFigures(fallback, original, warnings, renderedFigures) : original;
            // User text may contain literal HTML, citations and math delimiters.
            markdown = role === 'user' ? raw : richText(raw, metadata, warnings, renderedFigures);
        }
        const attachments = metadata.attachments || [];
        if (attachments.length) {
            markdown += `\n\n${attachments.map((file) => `> [Attachment: ${label(file.name || file.filename || file.id || 'file')}]`).join('\n')}`;
            warnings.add('Images, audio, video and attachments are referenced, not embedded in the Markdown file.');
        }
        // Tool cycles can yield multiple visible text nodes within one reply.
        append(role, markdown, message.id);
    }
    if (!messages.length) throw new Error('No exportable messages were found in the saved conversation.');
    return { title: data.title, messages, url, warnings: [...warnings] };
}

export async function fetchConversation(url, { fetchImpl = fetch, signal, timeout } = {}) {
    const id = conversationId(url);
    if (!id) throw new Error('This page has no saved conversation ID.');
    const origin = new URL(url).origin;
    const request = async (path, timeoutMs, headers = {}) => {
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal?.throwIfAborted();
        signal?.addEventListener('abort', abort, { once: true });
        const timer = setTimeout(abort, timeoutMs);
        try {
            const response = await fetchImpl(`${origin}${path}`, {
                headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
            });
            if (!response.ok) throw new Error(`ChatGPT could not read the saved conversation (HTTP ${response.status}).`);
            return await response.json();
        } catch (error) {
            signal?.throwIfAborted();
            if (controller.signal.aborted) throw new Error('Reading the saved conversation timed out.');
            throw error;
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
        }
    };
    // Token stays in memory and is sent only to the same ChatGPT origin. Never log it.
    const session = await request('/api/auth/session', timeout ?? 15_000);
    if (!session.accessToken) throw new Error('ChatGPT did not provide a signed-in session.');
    return request(`/backend-api/conversation/${encodeURIComponent(id)}`, timeout ?? 60_000, {
        Authorization: `Bearer ${session.accessToken}`,
    });
}
